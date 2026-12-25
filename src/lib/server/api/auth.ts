/**
 * API authentication for the native `/api/*` routes.
 *
 * Ported from the old Hono `middleware/auth.ts`. Instead of Hono middleware that
 * sets context vars, this is a plain resolver each `+server.ts` calls. It reads
 * the token from `X-API-Key` or `Authorization: Bearer`, and resolves auth in
 * the same precedence as before: admin key → API key (rw/ro) → session token.
 *
 * Returns an `ApiAuth` on success, or a `Response` (JSON error) the route should
 * return directly — mirroring the middleware's early-return behaviour so status
 * codes and messages are byte-identical to the old API.
 */
import { isPlainSessionId } from '#lib/server/auth.js';
import { eq } from 'drizzle-orm';
import { type RequestEvent } from '@sveltejs/kit';
import { ADMIN_API_KEY } from '$app/env/private';
import { db } from '#lib/server/db/index.js';
import {
	note as noteSchema,
	session,
	user as userSchema,
	type User
} from '#lib/server/db/schema.js';
import { UserService } from './services/user';
import { InvalidAPIKeyError } from './db';
import { TOKEN_PREFIX, isOrgPaid, isPaid, resolveToken } from '#lib/server/tokens.js';
import { canManageOrg, getOrgRole } from '#lib/server/org.js';
import { label, trackLater } from '#lib/server/track.js';

const userService = new UserService();

export type ApiAuth = {
	user: User | null; // null only for the admin key
	isAdmin: boolean;
	isReadOnly: boolean;
	/**
	 * True when the caller authenticated with an API key or a token in the
	 * X-API-Key/Bearer header (i.e. the nvim plugin or CLI), false for a
	 * browser cookie session. Routes use this to keep browser-only affordances —
	 * such as version-skipping autosave — off the programmatic sync path.
	 */
	usedApiKey: boolean;
	/**
	 * Set for a key limited to one company (an 'org' token): the organization id.
	 * Such a key acts as its user, but only on notes filed under that company.
	 * `requireApiAuth`/`optionalApiAuth` enforce it for every `/api/notes/[id]`
	 * route; the list and create routes narrow themselves (see `orgScope` there).
	 */
	orgScope?: string;
};

export function getToken(request: Request): string | undefined {
	const key = request.headers.get('x-api-key');
	if (key) return key;
	const authHeader = request.headers.get('authorization');
	if (authHeader && authHeader.startsWith('Bearer ')) return authHeader.substring(7);
	return undefined;
}

/**
 * Resolve a token to auth. Returns `ApiAuth` or a `Response` (error) to return.
 * `method` is used to reject non-GET requests made with a read-only key.
 */
export async function authenticate(
	token: string,
	method: string,
	opts: { allowOrgScope?: boolean } = {}
): Promise<ApiAuth | Response> {
	const adminAPIKey = ADMIN_API_KEY;
	if (adminAPIKey && token === adminAPIKey) {
		return { user: null, isAdmin: true, isReadOnly: false, usedApiKey: true };
	}

	// Tokens issued to the CLI and MCP connectors (src/lib/server/tokens.ts).
	// There is no free tier, so a lapsed subscription stops the tool rather than
	// silently falling back to the free note limit.
	if (token.startsWith(TOKEN_PREFIX)) {
		try {
			const found = await resolveToken(token);
			const user = found?.user;
			// A company-limited key is only good where the limit is enforced.
			if (found?.orgScope && !opts.allowOrgScope) {
				return Response.json(
					{ error: 'This key is limited to one company and cannot be used here.' },
					{ status: 403 }
				);
			}
			if (!user) {
				return Response.json(
					{ error: 'This token was revoked or is invalid. Run `mdpubs login` or reconnect.' },
					{ status: 401 }
				);
			}
			// An org key is paid for by the company; any other token by its user.
			if (found?.orgScope ? !(await isOrgPaid(found.orgScope)) : !isPaid(user)) {
				return Response.json(
					{
						error: found?.orgScope
							? 'This company has no active mdpubs subscription. An owner can renew it at https://mdpubs.com/account.'
							: 'Your mdpubs subscription is not active. Renew it at https://mdpubs.com/account.'
					},
					{ status: 402 }
				);
			}
			return {
				user,
				isAdmin: false,
				isReadOnly: false,
				usedApiKey: true,
				...(found?.orgScope ? { orgScope: found.orgScope } : {})
			};
		} catch (error) {
			console.error('Token authentication error:', error);
			return Response.json({ error: 'Authentication failed' }, { status: 500 });
		}
	}

	const isReadOnlyKey = token.startsWith('ro_');
	try {
		let user: User;
		if (isReadOnlyKey) {
			user = await userService.getUserByReadOnlyAPIKey(token);
			if (method !== 'GET') {
				return Response.json(
					{ error: 'Read-only API key can only be used for GET requests' },
					{ status: 403 }
				);
			}
		} else {
			user = await userService.getUserByAPIKey(token);
		}
		return { user, isAdmin: false, isReadOnly: isReadOnlyKey, usedApiKey: true };
	} catch (error) {
		if (!(error instanceof InvalidAPIKeyError)) {
			console.error('API key authentication error:', error);
			return Response.json({ error: 'Authentication failed' }, { status: 500 });
		}
		// Fall through: maybe it's a session token.
	}

	try {
		// Only a plain mdpubs.com session works as a Bearer token: never a
		// custom-domain session or a login handoff row (src/lib/server/auth.ts).
		const sessionResult = isPlainSessionId(token)
			? await db.select().from(session).where(eq(session.id, token)).limit(1)
			: [];
		if (sessionResult.length > 0) {
			const sess = sessionResult[0];
			if (sess.expiresAt < new Date()) {
				return Response.json({ error: 'Session expired' }, { status: 401 });
			}
			const userResult = await db
				.select()
				.from(userSchema)
				.where(eq(userSchema.id, sess.userId))
				.limit(1);
			if (userResult.length > 0) {
				// A session token passed in a header is still a browser-issued session, but it
				// arrived via the programmatic path; treat it as a key for safety.
				return { user: userResult[0], isAdmin: false, isReadOnly: false, usedApiKey: true };
			}
		}
	} catch (error) {
		console.error('Session authentication error:', error);
		return Response.json({ error: 'Authentication failed' }, { status: 500 });
	}

	return Response.json(
		{ error: isReadOnlyKey ? 'Invalid read-only API key' : 'Invalid API key or session token' },
		{ status: 401 }
	);
}

/**
 * Load the full User row for a cookie-authenticated session user. `locals.user`
 * is a narrowed projection; the API services need the full row.
 */
async function fullUserFromLocals(locals: RequestEvent['locals']): Promise<User | null> {
	if (!locals.user) return null;
	const [row] = await db
		.select()
		.from(userSchema)
		.where(eq(userSchema.id, locals.user.id))
		.limit(1);
	return row ?? null;
}

/**
 * Hold a company-limited key to its company, in one place for every route.
 * It may only call the notes API, and a route that names a note
 * (`/api/notes/[id]/...`) answers 404 unless that note is filed under the
 * key's company: the same answer a note that does not exist gets.
 */
async function withinScope(
	event: RequestEvent,
	auth: ApiAuth | Response
): Promise<ApiAuth | Response> {
	if (auth instanceof Response || !auth.orgScope) return auth;
	// The key is only as good as its holder's standing in the company today:
	// any member may use their own key on the company's notes.
	if (!auth.user || !(await getOrgRole(auth.orgScope, auth.user.id))) {
		return Response.json(
			{ error: 'This key no longer has access to its company.' },
			{ status: 403 }
		);
	}
	// Its own company's webhooks, for owners and admins only: the route checks
	// the company is this key's.
	if (event.route.id?.startsWith('/api/orgs/[slug]/webhooks')) {
		if (!(await canManageOrg(auth.orgScope, auth.user.id))) {
			return Response.json(
				{ error: 'Only an owner or admin can manage webhooks.' },
				{ status: 403 }
			);
		}
		return auth;
	}
	// Its own company's blocks and fonts, for any member: the route checks the
	// company is this key's.
	if (/^\/api\/orgs\/\[slug\]\/(blocks|fonts)/.test(event.route.id ?? '')) return auth;
	// The list of companies, which for this key is just its own.
	if (event.route.id === '/api/orgs') return auth;
	if (event.route.id?.startsWith('/api/webhooks')) {
		return Response.json(
			{
				error:
					"This key is limited to one company: manage that company's webhooks at /api/orgs/<company>/webhooks (CLI: --company <slug>)."
			},
			{ status: 403 }
		);
	}
	if (!event.route.id?.startsWith('/api/notes')) {
		return Response.json(
			{ error: 'This key is limited to one company and cannot be used here.' },
			{ status: 403 }
		);
	}
	const ref = event.params.id;
	if (ref) {
		const [row] = await db
			.select({ orgId: noteSchema.orgId })
			.from(noteSchema)
			.where(eq(noteSchema.publicId, ref))
			.limit(1);
		if (!row || row.orgId !== auth.orgScope) {
			return Response.json({ error: 'Note not found' }, { status: 404 });
		}
	}
	return auth;
}

/**
 * Required auth. Accepts (in precedence): X-API-Key / Bearer token, then the
 * session cookie already validated by hooks.server.ts (event.locals.user).
 * 401 if neither is present/valid. Returns ApiAuth or a Response to return.
 */
export async function requireApiAuth(event: RequestEvent): Promise<ApiAuth | Response> {
	const token = getToken(event.request);
	if (token) {
		return noteCliAgent(
			event,
			await withinScope(
				event,
				await authenticate(token, event.request.method, { allowOrgScope: true })
			)
		);
	}

	// Cookie-session fallback (same-origin browser requests, e.g. the dashboard).
	const user = await fullUserFromLocals(event.locals);
	if (user) return { user, isAdmin: false, isReadOnly: false, usedApiKey: false };

	return Response.json(
		{
			error:
				'API key or session token is required. Provide it via X-API-Key header or Authorization: Bearer <token>'
		},
		{ status: 401 }
	);
}

/**
 * Optional auth: no credential → anonymous ({user:null,...}). A PRESENT but
 * invalid token still errors (matches the old optionalAuthMiddleware). A valid
 * session cookie is honoured as the caller.
 */
export async function optionalApiAuth(event: RequestEvent): Promise<ApiAuth | Response> {
	const token = getToken(event.request);
	if (token) {
		return noteCliAgent(
			event,
			await withinScope(
				event,
				await authenticate(token, event.request.method, { allowOrgScope: true })
			)
		);
	}

	const user = await fullUserFromLocals(event.locals);
	if (user) return { user, isAdmin: false, isReadOnly: false, usedApiKey: false };

	return { user: null, isAdmin: false, isReadOnly: false, usedApiKey: false };
}

/**
 * The customer CLI (src/lib/install/mdpubs.sh) says which agent runs it and
 * which command, in X-Mdpubs-Agent and X-Mdpubs-Cmd. Count each call in Umami
 * so we can see Claude Code vs Codex vs Gemini use.
 */
function noteCliAgent(event: RequestEvent, auth: ApiAuth | Response): ApiAuth | Response {
	const agent = event.request.headers.get('x-mdpubs-agent');
	if (agent && !(auth instanceof Response)) {
		trackLater(
			'agent_cli',
			{
				agent: label(agent),
				cmd: label(event.request.headers.get('x-mdpubs-cmd'), event.request.method.toLowerCase()),
				user: auth.user?.id ?? ''
			},
			'/cli'
		);
	}
	return auth;
}

/** Type guard: did the resolver hand back an error Response? */
export function isAuthError(v: ApiAuth | Response): v is Response {
	return v instanceof Response;
}

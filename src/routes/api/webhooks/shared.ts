/**
 * Shared by /api/webhooks (yours) and /api/orgs/[slug]/webhooks (a company's):
 * who is asking, and the list / add / remove / ping handlers for one scope.
 */
import { type RequestEvent } from '@sveltejs/kit';
import { and, eq, isNull } from 'drizzle-orm';
import { requireApiAuth, isAuthError } from '#lib/server/api/auth.js';
import { db } from '#lib/server/db/index.js';
import { organization } from '#lib/server/db/schema.js';
import { canManageOrg } from '#lib/server/org.js';
import { WEBHOOK_EVENTS } from '#lib/helpers/webhook.js';
import {
	createHook,
	deleteHook,
	listHooks,
	pingHook,
	type HookScope
} from '#lib/server/webhooks.js';

const NO_STORE = { 'cache-control': 'private, no-store' };
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: NO_STORE });

type Caller = { userId: string; scope: HookScope };

/**
 * Personal hooks: your own full key or session. A key limited to one company
 * is refused here; it manages that company's hooks instead.
 */
export async function personal(event: RequestEvent): Promise<Caller | Response> {
	const auth = await requireApiAuth(event);
	if (isAuthError(auth)) return auth;
	if (!auth.user) return json({ error: 'Use your own API key for webhooks.' }, 403);
	if (auth.orgScope) {
		return json(
			{ error: 'This key belongs to one company: use /api/orgs/<company>/webhooks.' },
			403
		);
	}
	if (auth.isReadOnly && event.request.method !== 'GET') {
		return json({ error: 'This key is read-only.' }, 403);
	}
	return { userId: auth.user.id, scope: { userId: auth.user.id } };
}

/**
 * A company's hooks: an owner or admin of it (session or full key), or a key
 * limited to this company. The same people who may make such a key.
 */
export async function company(event: RequestEvent): Promise<Caller | Response> {
	const auth = await requireApiAuth(event);
	if (isAuthError(auth)) return auth;
	const notFound = json({ error: 'Company not found, or you do not manage it.' }, 404);
	if (!auth.user || auth.isReadOnly) return notFound;
	const [org] = await db
		.select({ id: organization.id })
		.from(organization)
		.where(
			and(
				eq(organization.slug, (event.params.slug || '').toLowerCase()),
				isNull(organization.deletedAt)
			)
		)
		.limit(1);
	if (!org) return notFound;
	if (auth.orgScope && auth.orgScope !== org.id) return notFound;
	if (!(await canManageOrg(org.id, auth.user.id))) return notFound;
	return { userId: auth.user.id, scope: { orgId: org.id } };
}

type Who = (event: RequestEvent) => Promise<Caller | Response>;

export const handlers = (who: Who) => ({
	async list(event: RequestEvent) {
		const c = await who(event);
		if (c instanceof Response) return c;
		return json({ webhooks: await listHooks(c.scope), events: WEBHOOK_EVENTS });
	},
	async add(event: RequestEvent) {
		const c = await who(event);
		if (c instanceof Response) return c;
		const input = (await event.request.json().catch(() => null)) as Record<string, unknown> | null;
		if (!input) return json({ error: 'Send the webhook as JSON.' }, 400);
		const made = await createHook(c.scope, c.userId, input);
		if ('error' in made) return json({ error: made.error }, made.status);
		return json(made, 201);
	},
	async remove(event: RequestEvent) {
		const c = await who(event);
		if (c instanceof Response) return c;
		if (!(await deleteHook(c.scope, event.params.hookId!))) {
			return json({ error: 'Webhook not found.' }, 404);
		}
		return json({ ok: true });
	},
	async ping(event: RequestEvent) {
		const c = await who(event);
		if (c instanceof Response) return c;
		const r = await pingHook(c.scope, event.params.hookId!);
		if (!r) return json({ error: 'Webhook not found.' }, 404);
		return json({ ok: !r.error, ...r });
	}
});

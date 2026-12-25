import { eq } from 'drizzle-orm';
import { sha256 } from '@oslojs/crypto/sha2';
import { encodeBase32LowerCaseNoPadding, encodeHexLowerCase } from '@oslojs/encoding';
import { db } from '#lib/server/db/index.js';
import * as table from '#lib/server/db/schema.js';
import type { Session } from '#lib/server/db/schema.js';
import { acceptPendingInvites } from '#lib/server/org.js';
import type { RequestEvent } from '@sveltejs/kit';
import { isCustomDomainHost } from '#lib/server/host.js';

const DAY_IN_MS = 1000 * 60 * 60 * 24;

export const sessionCookieName = 'auth-session';

function generateSessionToken(): string {
	const bytes = crypto.getRandomValues(new Uint8Array(20));
	const token = encodeBase32LowerCaseNoPadding(bytes);
	return token;
}

/**
 * Session ids say where they work. A plain 64-hex id works on mdpubs.com and as
 * a Bearer token. A session made on a company's custom domain is
 * `d_<host>_<hex>` and works only on that host: whoever runs the domain (or
 * buys it after it lapses) can read its cookies, so they must not open the
 * member's account anywhere else. Anything else, such as a login handoff code's
 * row (`h_…`, src/lib/server/handoff.ts), is never a session.
 */
const PLAIN_ID = /^[0-9a-f]{64}$/;
export function isPlainSessionId(id: string): boolean {
	return PLAIN_ID.test(id);
}
function sessionWorksOn(id: string, host: string | undefined): boolean {
	const h = (host ?? '').toLowerCase();
	if (h && isCustomDomainHost(h)) {
		const prefix = `d_${h}_`;
		return id.startsWith(prefix) && PLAIN_ID.test(id.slice(prefix.length));
	}
	return PLAIN_ID.test(id);
}

/** `host`: where the login happened; a custom domain gets a session bound to it. */
export async function createSession(userId: string, host?: string): Promise<Session> {
	const token = generateSessionToken();
	const hex = encodeHexLowerCase(sha256(new TextEncoder().encode(token)));
	const h = (host ?? '').toLowerCase();
	const sessionId = h && isCustomDomainHost(h) ? `d_${h}_${hex}` : hex;
	const expiresAt = new Date(Date.now() + DAY_IN_MS * 30);
	const session = {
		id: sessionId,
		userId,
		expiresAt
	};

	try {
		await db.insert(table.session).values(session);
	} catch (error) {
		console.error('Session creation error:', error);
		throw error;
	}

	// Claim any org invites addressed to this user's email. Done here because every
	// auth path (OAuth signup, OAuth login, OTP) funnels through createSession, so
	// one hook covers them all. Strictly best-effort: an invite that fails to apply
	// stays pending for the next login and must never break the login itself.
	try {
		await acceptPendingInvites(userId);
	} catch (error) {
		console.error('Accepting org invites failed (login unaffected):', error);
	}

	return session;
}

export async function invalidateSession(sessionId: string): Promise<void> {
	await db.delete(table.session).where(eq(table.session.id, sessionId));
}

export async function validateSession(sessionId: string, host?: string) {
	if (!sessionWorksOn(sessionId, host)) return { session: null, user: null };
	const [result] = await db
		.select({
			user: {
				id: table.user.id,
				email: table.user.email,
				plan: table.user.plan,
				username: table.user.username,
				defaultOrgId: table.user.defaultOrgId
			},
			session: table.session
		})
		.from(table.session)
		.innerJoin(table.user, eq(table.session.userId, table.user.id))
		.where(eq(table.session.id, sessionId));

	if (!result) {
		return { session: null, user: null };
	}
	const { session, user } = result;

	const sessionExpired = Date.now() >= session.expiresAt.getTime();
	if (sessionExpired) {
		await db.delete(table.session).where(eq(table.session.id, session.id));
		return { session: null, user: null };
	}

	const renewSession = Date.now() >= session.expiresAt.getTime() - DAY_IN_MS * 15;
	if (renewSession) {
		const newExpiresAt = new Date(Date.now() + DAY_IN_MS * 30);
		await db
			.update(table.session)
			.set({ expiresAt: newExpiresAt })
			.where(eq(table.session.id, session.id));
		session.expiresAt = newExpiresAt;
	}

	return { session, user };
}

export function setSessionTokenCookie(event: RequestEvent, token: string, expiresAt: Date): void {
	event.cookies.set(sessionCookieName, token, {
		httpOnly: true,
		path: '/',
		secure: import.meta.env.PROD,
		sameSite: 'lax',
		expires: expiresAt
	});
}

export function deleteSessionTokenCookie(event: RequestEvent): void {
	event.cookies.set(sessionCookieName, '', {
		httpOnly: true,
		path: '/',
		secure: import.meta.env.PROD,
		sameSite: 'lax',
		maxAge: 0
	});
}

export type SessionValidationResult = Awaited<ReturnType<typeof validateSession>>;

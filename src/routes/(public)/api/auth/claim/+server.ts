/**
 * GET /api/auth/claim?code=…&to=/<path> — on a custom domain. Swaps the
 * one-time code from /api/auth/handoff for this domain's own session cookie.
 */
import { redirect, type RequestEvent } from '@sveltejs/kit';
import { createSession, setSessionTokenCookie } from '#lib/server/auth.js';
import { claimHandoffCode, safePath } from '#lib/server/handoff.js';

export async function GET(event: RequestEvent) {
	const { url } = event;
	const to = safePath(url.searchParams.get('to'));
	const code = url.searchParams.get('code');

	const userId = code ? await claimHandoffCode(code, url.host) : null;
	if (!userId) redirect(302, `/login?local=1&redirectTo=${encodeURIComponent(to)}`);

	const session = await createSession(userId, url.host);
	setSessionTokenCookie(event, session.id, session.expiresAt);
	redirect(302, to);
}

/**
 * Login handoff from mdpubs.com to a company's custom domain.
 *
 * Google and GitHub only call back to mdpubs.com, so the login cookie lives
 * there and a custom domain (doc.carbongpt.ai) never sees it. To log in on a
 * custom domain, the browser goes to mdpubs.com/api/auth/handoff, which mints a
 * one-time code and sends it back to the custom domain's /api/auth/claim. The
 * claim swaps the code for that domain's own session cookie.
 *
 * The code is stored as a 60-second row in `sessions`, keyed by
 * `h_` + sha256(code + host): it only works on the host it was made for. The
 * `h_` keeps the row from ever passing as a session: cookies and Bearer tokens
 * hold a session row's id itself, and validateSession refuses ids like this.
 */
import { and, eq, gt, lt } from 'drizzle-orm';
import { sha256 } from '@oslojs/crypto/sha2';
import { encodeBase32LowerCaseNoPadding, encodeHexLowerCase } from '@oslojs/encoding';
import { PUBLIC_DOMAIN } from '$app/env/public';
import { db } from '#lib/server/db/index.js';
import * as table from '#lib/server/db/schema.js';
import { isLocalPath } from '#lib/helpers/local-path.js';

export { isLocalPath };

const CODE_TTL_MS = 60 * 1000;

function codeKey(code: string, host: string) {
	return (
		'h_' +
		encodeHexLowerCase(sha256(new TextEncoder().encode(`handoff:${code}:${host.toLowerCase()}`)))
	);
}

/** Only same-site absolute paths; anything else lands on the domain's home. */
export function safePath(path: string | null): string {
	return isLocalPath(path) ? path! : '/';
}

/** Where a custom domain sends a visitor to log in through mdpubs.com. */
export function handoffUrl(host: string, path: string): string {
	const base = PUBLIC_DOMAIN || 'mdpubs.com';
	const to = `https://${host}${safePath(path)}`;
	return `https://${base}/api/auth/handoff?to=${encodeURIComponent(to)}`;
}

export async function createHandoffCode(userId: string, host: string): Promise<string> {
	const code = encodeBase32LowerCaseNoPadding(crypto.getRandomValues(new Uint8Array(20)));
	await db.insert(table.session).values({
		id: codeKey(code, host),
		userId,
		expiresAt: new Date(Date.now() + CODE_TTL_MS)
	});
	return code;
}

/** The user the code was made for, once; null if unknown, used or expired. */
export async function claimHandoffCode(code: string, host: string): Promise<string | null> {
	const now = Date.now();
	const [row] = await db
		.delete(table.session)
		.where(
			and(
				eq(table.session.id, codeKey(code, host)),
				gt(table.session.expiresAt, new Date(now)),
				// Never a real 30-day session, only a handoff row.
				lt(table.session.expiresAt, new Date(now + CODE_TTL_MS * 2))
			)
		)
		.returning({ userId: table.session.userId });
	return row?.userId ?? null;
}

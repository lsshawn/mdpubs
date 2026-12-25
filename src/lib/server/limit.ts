/**
 * Limits by IP address, kept by Cloudflare's rate limiting bindings
 * (`ratelimits` in wrangler.jsonc), so there is no table to clean up.
 *
 * - LOGIN_LIMIT: asking for a login code, or trying one.
 * - COSTLY_LIMIT: what costs money per call (a PDF starts a browser, a
 *   spreadsheet import may ask an AI model).
 * - WRITE_LIMIT: rows or files that a visitor with no login can add.
 *
 * A missing or failing binding lets the request through: a broken counter must
 * not lock everyone out. Codes have their own per-account limit (otp.ts).
 */
import { env } from 'cloudflare:workers';
import type { RequestEvent } from '@sveltejs/kit';

export type LimitName = 'LOGIN_LIMIT' | 'COSTLY_LIMIT' | 'WRITE_LIMIT';

/** A 429 to return when this visitor is over the limit, else null. */
export async function limited(
	event: Pick<RequestEvent, 'request' | 'getClientAddress' | 'route'>,
	name: LimitName
): Promise<Response | null> {
	const binding = env[name];
	if (!binding) return null;
	try {
		// Cloudflare sets this header itself and overwrites one the client sends.
		const ip = event.request.headers.get('cf-connecting-ip') ?? event.getClientAddress();
		const { success } = await binding.limit({ key: `${event.route.id}:${ip}` });
		if (success) return null;
	} catch (e) {
		console.error('Rate limit check failed:', e instanceof Error ? e.message : 'unknown');
		return null;
	}
	const message = 'Too many tries. Wait a minute, then try again.';
	return Response.json(
		{ success: false, error: message, errorMessage: message },
		{ status: 429, headers: { 'retry-after': '60' } }
	);
}

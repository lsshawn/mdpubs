/**
 * Limits by visitor address. The counting is done by a Durable Object in the
 * mdpubs-live Worker (live/src/index.ts, Limiter), so every request for a key
 * shares one count and there is no table to clean up. Cloudflare's own rate
 * limiting binding was tried first and never refused anything in production.
 *
 * - LOGIN_LIMIT: asking for a login code, or trying one.
 * - COSTLY_LIMIT: what costs money per call (a PDF starts a browser, a
 *   spreadsheet import may ask an AI model).
 * - WRITE_LIMIT: rows or files that a visitor with no login can add.
 *
 * Each server process also counts in memory. That answers a flood without
 * another call, and still slows one down when the Durable Object can't be
 * reached (or in dev, where it isn't running): a broken counter must not lock
 * everyone out. Codes have their own per-account limit (otp.ts).
 */
import { env } from 'cloudflare:workers';
import type { RequestEvent } from '@sveltejs/kit';
import { Counter, networkOf } from '#lib/helpers/visitor.js';

const PERIOD_MS = 60_000;
const LIMITS = { LOGIN_LIMIT: 15, COSTLY_LIMIT: 15, WRITE_LIMIT: 60 };
export type LimitName = keyof typeof LIMITS;

const local = new Counter();

/** A 429 to return when this visitor is over the limit, else null. */
export async function limited(
	event: Pick<RequestEvent, 'request' | 'getClientAddress' | 'route'>,
	name: LimitName
): Promise<Response | null> {
	// Cloudflare sets this header itself and overwrites one the client sends.
	const ip = event.request.headers.get('cf-connecting-ip') ?? event.getClientAddress();
	const key = `${event.route.id}:${networkOf(ip)}`;
	const max = LIMITS[name];
	let wait = local.hit(key, max, PERIOD_MS);
	if (!wait && env.LIVE) {
		try {
			wait = await env.LIVE.hit(key, max, PERIOD_MS);
		} catch (e) {
			console.error('Rate limit check failed:', e instanceof Error ? e.message : 'unknown');
		}
	}
	if (!wait) return null;
	const message = 'Too many tries. Wait a minute, then try again.';
	return Response.json(
		{ success: false, error: message, errorMessage: message },
		{ status: 429, headers: { 'retry-after': String(wait) } }
	);
}

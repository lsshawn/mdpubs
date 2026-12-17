/**
 * Sends the comment emails that are due (src/lib/server/notify.ts).
 * Called by the cron in worker/index.js; in dev, by anyone on localhost.
 */
import { dev } from '$app/env';
import { flushNotifications, sendDigests } from '#lib/server/notify.js';
import type { RequestEvent } from '@sveltejs/kit';

export async function POST({ request }: RequestEvent): Promise<Response> {
	const want = (globalThis as { __mdpubsCronToken?: string }).__mdpubsCronToken;
	const got = request.headers.get('x-cron-token');
	if (!dev && (!want || got !== want)) return new Response('Not found', { status: 404 });
	return Response.json({ ...(await flushNotifications()), ...(await sendDigests()) });
}

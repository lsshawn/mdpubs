/**
 * Receives a reply to a comment email (src/lib/server/inbound.ts). Called by the
 * email() handler in the built Worker with the raw message as the body; in dev,
 * by anyone on localhost.
 */
import { dev } from '$app/env';
import { handleInbound } from '#lib/server/inbound.js';
import type { RequestEvent } from '@sveltejs/kit';

export async function POST({ request }: RequestEvent): Promise<Response> {
	const want = (globalThis as { __mdpubsCronToken?: string }).__mdpubsCronToken;
	if (!dev && (!want || request.headers.get('x-cron-token') !== want)) {
		return new Response('Not found', { status: 404 });
	}
	const to = request.headers.get('x-mail-to') ?? '';
	try {
		const result = await handleInbound(await request.arrayBuffer(), to);
		return Response.json(result, { status: result.ok || !result.reject ? 200 : 422 });
	} catch (error) {
		console.error('Inbound mail failed:', error);
		return Response.json({ ok: false, reason: 'error' }, { status: 500 });
	}
}

/** POST { suggestion, action: 'accept' | 'dismiss' }: settle a suggested rewrite. */
import { error, json, type RequestHandler } from '@sveltejs/kit';
import { SuggestionError, resolveSuggestion } from '#lib/server/linked-sync.js';

export const POST: RequestHandler = async ({ locals, request }) => {
	if (!locals.user) throw error(401, 'Log in again.');
	const body = (await request.json().catch(() => null)) as {
		suggestion?: unknown;
		action?: unknown;
	} | null;
	const action =
		body?.action === 'accept' ? 'accept' : body?.action === 'dismiss' ? 'dismiss' : null;
	if (typeof body?.suggestion !== 'string' || !action)
		throw error(400, 'Say which suggestion, and accept or dismiss.');
	try {
		await resolveSuggestion(body.suggestion, action, locals.user);
	} catch (e) {
		if (e instanceof SuggestionError) throw error(e.status, e.message);
		throw e;
	}
	return json({ ok: true });
};

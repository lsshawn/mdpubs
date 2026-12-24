/** POST { pinned: boolean }: pin a note to the top of your own sidebar, or unpin it. */
import { error, json, type RequestHandler } from '@sveltejs/kit';
import { setPinned } from '#lib/server/activity.js';

export const POST: RequestHandler = async ({ params, locals, request }) => {
	if (!locals.user) throw error(401, 'Log in again.');
	const body = (await request.json().catch(() => null)) as { pinned?: unknown } | null;
	const ok = await setPinned(locals.user.id, params.id!, body?.pinned !== false);
	if (!ok) throw error(404, 'Note not found');
	return json({ pinned: body?.pinned !== false });
};

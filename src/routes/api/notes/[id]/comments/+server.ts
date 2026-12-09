/**
 * /api/notes/[id]/comments — list a note's margin comments (GET) and add one (POST).
 * Open to whoever can read the note; the note's frontmatter decides who may write
 * (see services/comments.ts).
 */
import { type RequestEvent } from '@sveltejs/kit';
import { optionalApiAuth, isAuthError } from '#lib/server/api/auth.js';
import { access, clientIp, fail } from './shared.js';
import { addComment, getCommentsState } from '#lib/server/api/services/comments.js';
import { notifyLive } from '#lib/server/live.js';
import { commentData, emitWebhook } from '#lib/server/webhooks.js';

export async function GET(event: RequestEvent): Promise<Response> {
	const auth = await optionalApiAuth(event);
	if (isAuthError(auth)) return auth;
	try {
		const { note, viewer } = await access(event, auth);
		const state = await getCommentsState(note, viewer);
		return Response.json(state, { headers: { 'cache-control': 'private, no-store' } });
	} catch (error) {
		return fail(error);
	}
}

export async function POST(event: RequestEvent): Promise<Response> {
	const auth = await optionalApiAuth(event);
	if (isAuthError(auth)) return auth;
	try {
		const { note, viewer } = await access(event, auth);
		const input = await event.request.json().catch(() => null);
		if (!input || typeof input !== 'object') {
			return Response.json({ error: 'Send the comment as JSON.' }, { status: 400 });
		}
		const comment = await addComment(note, viewer, input, clientIp(event.request));
		notifyLive(event.params.id!, note.content, { t: 'comments' });
		emitWebhook(
			note,
			comment.parentId ? 'comment.replied' : 'comment.created',
			commentData({ ...comment, viewerId: viewer.embed?.id ?? null }),
			event.url.origin
		);
		return Response.json(comment, { status: 201 });
	} catch (error) {
		return fail(error);
	}
}

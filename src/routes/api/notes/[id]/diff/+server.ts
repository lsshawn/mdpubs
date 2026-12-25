/**
 * /api/notes/[id]/diff — unified diff between two versions (?from & ?to), as
 * text/plain. Native port of the old Hono `/notes/:id/diff`.
 */
import { historyClosed, historyOpen } from '#lib/server/history.js';
import { seesInternal } from '#lib/server/org.js';
import { text, type RequestEvent } from '@sveltejs/kit';
import { optionalApiAuth, isAuthError } from '#lib/server/api/auth.js';
import { resolveNoteId } from '#lib/server/api/http.js';
import { NoteService } from '#lib/server/api/services/note.js';
import { NotFoundError, NoteNotOwnedError } from '#lib/server/api/db.js';
import { managesNote } from '#lib/server/guests.js';
import { textFor } from '#lib/helpers/signer-mask.js';

const noteService = new NoteService();

export async function GET(event: RequestEvent): Promise<Response> {
	const auth = await optionalApiAuth(event);
	if (isAuthError(auth)) return auth;
	const { isAdmin, user } = auth;

	try {
		const noteId = await resolveNoteId(event.params.id);
		if (noteId === null) return Response.json({ error: 'Note not found' }, { status: 404 });
		if (!(await historyOpen(event.request, event.url, event.params.id!, user?.id, isAdmin)))
			return historyClosed();

		const fromVersion = parseInt(event.url.searchParams.get('from') || '');
		const toVersion = parseInt(event.url.searchParams.get('to') || '');
		if (isNaN(fromVersion) || isNaN(toVersion)) {
			return Response.json({ error: 'Invalid "from" or "to" version parameter' }, { status: 400 });
		}

		// Taken between versions as this reader may see them: no internal sections
		// for outsiders, no guest or signer emails.
		const insider = isAdmin || (await seesInternal(event.params.id!, user?.id));
		const manages = isAdmin || (await managesNote(event.params.id!, user?.id));
		const diff = isAdmin
			? await noteService.getNoteDiffAdmin(noteId, fromVersion, toVersion)
			: await noteService.getNoteDiff(
					noteId,
					fromVersion,
					toVersion,
					user?.id,
					textFor({ manages, insider })
				);

		return text(diff);
	} catch (error) {
		if (error instanceof NotFoundError || error instanceof NoteNotOwnedError) {
			return Response.json(
				{ error: "Note/version not found, doesn't belong to you, or is not public." },
				{ status: 404 }
			);
		}
		console.error('Error getting note diff:', error);
		return Response.json({ error: 'Failed to retrieve note diff' }, { status: 500 });
	}
}

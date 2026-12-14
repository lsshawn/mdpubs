/**
 * /api/notes/[id]/versions — version history (optionally with diffs). Native port
 * of the old Hono `/notes/:id/versions`.
 */
import { type RequestEvent } from '@sveltejs/kit';
import { optionalApiAuth, isAuthError } from '#lib/server/api/auth.js';
import { resolveNoteId } from '#lib/server/api/http.js';
import { NoteService } from '#lib/server/api/services/note.js';
import { NotFoundError, NoteNotOwnedError } from '#lib/server/api/db.js';
import { embedTokenOf, readEmbedGrant } from '#lib/server/embed.js';
import { managesNote } from '#lib/server/guests.js';
import { maskGuests } from '#lib/helpers/guest-frontmatter.js';

const noteService = new NoteService();

export async function GET(event: RequestEvent): Promise<Response> {
	const auth = await optionalApiAuth(event);
	if (isAuthError(auth)) return auth;
	const { isAdmin } = auth;

	try {
		const noteId = await resolveNoteId(event.params.id);
		if (noteId === null) return Response.json({ error: 'Note not found' }, { status: 404 });
		// An embed token that allows history reads as the owner who signed it.
		const grant = await readEmbedGrant(embedTokenOf(event.request, event.url), event.params.id);
		const user = grant?.h ? { id: grant.o } : auth.user;

		const withDiffs = event.url.searchParams.get('diffs') === 'true';
		const limitParam = event.url.searchParams.get('limit');

		let limit: number | undefined;
		if (limitParam) {
			limit = parseInt(limitParam);
			if (isNaN(limit)) return Response.json({ error: 'Invalid limit parameter' }, { status: 400 });
		} else if (withDiffs) {
			limit = 10;
		}

		let versions;
		if (withDiffs) {
			versions = isAdmin
				? await noteService.getNoteVersionsWithDiffsAdmin(noteId, limit)
				: await noteService.getNoteVersionsWithDiffs(noteId, user?.id, limit);
		} else {
			versions = isAdmin
				? await noteService.getNoteVersionsAdmin(noteId)
				: await noteService.getNoteVersions(noteId, user?.id);
			if (limit) versions = versions.slice(0, limit);
		}

		const body = { versions, count: versions.length };
		const manages = isAdmin || (await managesNote(event.params.id!, auth.user?.id));
		return Response.json(manages ? body : maskGuests(body));
	} catch (error) {
		if (error instanceof NotFoundError || error instanceof NoteNotOwnedError) {
			return Response.json(
				{ error: "Note not found, doesn't belong to you, or is not public." },
				{ status: 404 }
			);
		}
		console.error('Error getting note versions:', error);
		return Response.json({ error: 'Failed to retrieve note versions' }, { status: 500 });
	}
}

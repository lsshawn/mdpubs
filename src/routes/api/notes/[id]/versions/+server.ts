/**
 * /api/notes/[id]/versions — version history (optionally with diffs). Native port
 * of the old Hono `/notes/:id/versions`.
 */
import { historyClosed, historyOpen } from '#lib/server/history.js';
import { seesInternal } from '#lib/server/org.js';
import { type RequestEvent } from '@sveltejs/kit';
import { optionalApiAuth, isAuthError } from '#lib/server/api/auth.js';
import { resolveNoteId } from '#lib/server/api/http.js';
import { NoteService } from '#lib/server/api/services/note.js';
import { NotFoundError, NoteNotOwnedError } from '#lib/server/api/db.js';
import { embedTokenOf, readEmbedGrant } from '#lib/server/embed.js';
import { managesNote } from '#lib/server/guests.js';
import { maskGuests } from '#lib/helpers/guest-frontmatter.js';
import { maskSigners, textFor } from '#lib/helpers/signer-mask.js';
import { getOrgRole } from '#lib/server/org.js';
import { db } from '#lib/server/db/index.js';
import { user as userTable } from '#lib/server/db/schema.js';
import { inArray } from 'drizzle-orm';

/**
 * Who saved each version. Only the note's author and members of its company
 * (signed in) see it, as `editorName`; everyone else gets neither a name nor
 * the account id.
 */
async function withEditors<T extends { userId?: string | null }>(
	noteId: number,
	versions: T[],
	viewerId: string | undefined,
	isAdmin: boolean
): Promise<(Omit<T, 'userId'> & { userId?: string; editorName?: string })[]> {
	const strip = () =>
		versions.map((v) => {
			const copy = { ...v };
			delete copy.userId;
			return copy as Omit<T, 'userId'>;
		});
	if (!viewerId && !isAdmin) return strip();
	const note = await noteService.getNoteByIdAdmin(noteId);
	const member =
		isAdmin ||
		note.userId === viewerId ||
		(!!note.orgId && !!viewerId && !!(await getOrgRole(note.orgId, viewerId)));
	if (!member) return strip();
	const ids = [...new Set(versions.map((v) => v.userId).filter((x): x is string => !!x))];
	const people = ids.length
		? await db
				.select({
					id: userTable.id,
					name: userTable.name,
					username: userTable.username,
					email: userTable.email
				})
				.from(userTable)
				.where(inArray(userTable.id, ids))
		: [];
	const nameOf = new Map(people.map((p) => [p.id, p.name || p.username || p.email.split('@')[0]]));
	return versions.map((v) => ({
		...v,
		userId: v.userId ?? undefined,
		editorName: v.userId ? nameOf.get(v.userId) : undefined
	}));
}

const noteService = new NoteService();

export async function GET(event: RequestEvent): Promise<Response> {
	const auth = await optionalApiAuth(event);
	if (isAuthError(auth)) return auth;
	const { isAdmin } = auth;

	try {
		const noteId = await resolveNoteId(event.params.id);
		if (noteId === null) return Response.json({ error: 'Note not found' }, { status: 404 });
		if (!(await historyOpen(event.request, event.url, event.params.id!, auth.user?.id, isAdmin)))
			return historyClosed();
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

		// Each version, and each diff, as this reader may see it (textFor).
		const insider = isAdmin || (await seesInternal(event.params.id!, auth.user?.id));
		const manages = isAdmin || (await managesNote(event.params.id!, auth.user?.id));
		const see = manages ? undefined : textFor({ manages, insider });
		let versions;
		if (withDiffs) {
			versions = isAdmin
				? await noteService.getNoteVersionsWithDiffsAdmin(noteId, limit)
				: await noteService.getNoteVersionsWithDiffs(noteId, user?.id, limit, see);
		} else {
			versions = isAdmin
				? await noteService.getNoteVersionsAdmin(noteId)
				: await noteService.getNoteVersions(noteId, user?.id);
			if (limit) versions = versions.slice(0, limit);
			if (see) versions = versions.map((v) => ({ ...v, content: see(v.content ?? '') }));
		}

		const named = await withEditors(noteId, versions, auth.user?.id, !!isAdmin);
		const body = { versions: named, count: named.length };
		if (manages) return Response.json(body);
		return Response.json(maskGuests(insider ? body : maskSigners(body)));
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

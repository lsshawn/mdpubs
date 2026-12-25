/**
 * A note's own page in the app: read it, and (the author only) edit it beside
 * a live preview. `?mode=edit` opens straight into the editor; the toggle in
 * the header switches without a navigation.
 *
 * Loads the note straight from the DB (not through /api) because the API's
 * read path applies public-link and signing rules; here the rule is simply
 * "who may read this note": its author, a member of its company, a guest it
 * was shared with, or anyone when it's public. Only the author may edit, which
 * matches updateNote (it rejects every save from anyone else).
 *
 * The rendered HTML comes with the page, through the same chain as the
 * published page and the editor preview, so view mode paints with no flash.
 *
 * `locked`: once a note carries a signature its body is frozen (see
 * NoteService.updateNote), so a save would 409. The editor renders read-only
 * up front rather than letting someone type into a doc that will reject them.
 */
import { maskGuests } from '#lib/helpers/guest-frontmatter.js';
import { managesNote } from '#lib/server/guests.js';
import { backlinks } from '#lib/server/activity.js';
import { openSuggestions } from '#lib/server/linked-sync.js';
import { error, redirect } from '@sveltejs/kit';
import { and, eq, isNull } from 'drizzle-orm';
import { db } from '#lib/server/db/index.js';
import { note as noteTable } from '#lib/server/db/schema.js';
import { database } from '#lib/server/api/db.js';
import { NoteService } from '#lib/server/api/services/note.js';
import { loadNoteBlocks } from '#lib/server/blocks.js';
import { canEditNote, canReadPrivateNote } from '#lib/server/org.js';
import { liveEnabled, liveJoin } from '#lib/server/live.js';
import { parseCustomComponentsInHtml } from '#lib/helpers/custom-components-parser.js';
import { config } from '#lib/config.js';
import { hideInternal } from '#lib/helpers/internal.js';
import type { PageServerLoad } from './$types';

const noteService = new NoteService();

export const load: PageServerLoad = async ({ params, locals }) => {
	if (!locals.user) {
		return redirect(302, '/login');
	}

	// `params.id` is the unguessable publicId; the enumerable integer id is never
	// a valid public address.
	const [row] = await db
		.select()
		.from(noteTable)
		.where(and(eq(noteTable.publicId, params.id), isNull(noteTable.deletedAt)))
		.limit(1);

	if (!row || (row.isPrivate && !(await canReadPrivateNote(row, locals.user.id)))) {
		throw error(404, 'Note not found');
	}

	const canEdit = row.userId === locals.user.id;
	// Internal sections are for the author and the note's company only.
	const insider = canEdit || (await canEditNote(row, locals.user.id));
	// Readers who aren't managers get guest emails hashed, as the API does.
	const manages = await managesNote(row.publicId, locals.user.id);
	const locked = await database.noteHasSignatures(row.id);

	let html = '';
	let css = '';
	let frontmatter: Record<string, unknown> = {};
	if (noteService.isMarkdownFile(row.fileExtension || undefined) || row.fileExtension === '') {
		try {
			const blocks = await loadNoteBlocks(row);
			const parsed = noteService.parseMarkdownContent(row.content || '', row.imageMap, {
				blocks,
				showMissing: canEdit,
				internal: insider ? 'show' : 'hide'
			});
			html = parseCustomComponentsInHtml(parsed.html, { apiUrl: config.apiUrl });
			css = parsed.css;
			frontmatter = manages ? parsed.frontmatter : maskGuests(parsed.frontmatter);
		} catch (e) {
			// A half-written frontmatter block: the editor's preview shows why.
			const msg = e instanceof Error ? e.message : 'Could not render this note.';
			html = `<p class="text-error">${msg.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</p>`;
		}
	}

	return {
		note: {
			publicId: row.publicId,
			title: row.title,
			content: manages
				? (row.content ?? '')
				: maskGuests(insider ? (row.content ?? '') : hideInternal(row.content ?? '')),
			fileExtension: row.fileExtension,
			version: row.version,
			isPrivate: row.isPrivate,
			tags: row.tags,
			updatedAt: row.updatedAt
		},
		html,
		css,
		frontmatter,
		canEdit,
		locked,
		linkedFrom: await backlinks(row.publicId, locals.user.id),
		suggestions: canEdit
			? (await openSuggestions([row.id])).map((x) => ({
					id: x.id,
					reason: x.reason,
					oldText: x.oldText,
					newText: x.newText,
					via: x.via
				}))
			: [],
		// Readers of the published note see "<you> is editing" while this is open.
		live:
			canEdit && liveEnabled(row.content)
				? liveJoin(row.publicId, { user: locals.user, canManage: true, mode: 'editing' })
				: null
	};
};

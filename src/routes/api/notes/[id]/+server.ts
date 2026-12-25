/**
 * /api/notes/[id] — get (GET), update (PUT), delete (DELETE).
 * [id] is the public nanoid. Native port of the old Hono `/notes/:id` routes,
 * preserving the ?version / ?parse=markdown / ?only=frontmatter behaviour.
 */
import { historyClosed, historyOpen } from '#lib/server/history.js';
import { type RequestEvent } from '@sveltejs/kit';
import { noteUrl } from '#lib/server/tokens.js';
import { z } from 'zod';
import { requireApiAuth, optionalApiAuth, isAuthError } from '#lib/server/api/auth.js';
import {
	parseNoteBody,
	resolveNoteId,
	UploadTooLargeError,
	BadRequestError
} from '#lib/server/api/http.js';
import {
	NoteService,
	InvalidFrontmatterError,
	InvalidAccountError
} from '#lib/server/api/services/note.js';
import { signService } from '#lib/server/api/services/sign.js';
import { NotFoundError, NoteNotOwnedError, NoteLockedError } from '#lib/server/api/db.js';
import { embedTokenOf, readEmbedGrant } from '#lib/server/embed.js';
import { env } from 'cloudflare:workers';
import { notifyLive } from '#lib/server/live.js';
import { emitWebhook } from '#lib/server/webhooks.js';
import { cachedNote, noteCacheKey, storeNote } from '#lib/server/api/note-cache.js';
import { managesNote } from '#lib/server/guests.js';
import { loadNoteBlocks } from '#lib/server/blocks.js';
import { maskGuests } from '#lib/helpers/guest-frontmatter.js';
import { maskSigners } from '#lib/helpers/signer-mask.js';
import { hideInternal } from '#lib/helpers/internal.js';
import { seesInternal } from '#lib/server/org.js';

const noteService = new NoteService();

const notFound = () => Response.json({ error: 'Note not found' }, { status: 404 });
const notFoundOrPrivate = () =>
	Response.json(
		{ error: "Note not found, doesn't belong to you, or is not public." },
		{ status: 404 }
	);

const updateNoteSchema = z.object({
	title: z.string().min(1, 'Title is required').optional(),
	content: z.string().optional(),
	file_extension: z.string().optional(),
	tags: z.array(z.string()).optional(),
	isPrivate: z.boolean().optional()
});

// GET /api/notes/[id]
export async function GET(event: RequestEvent): Promise<Response> {
	const auth = await optionalApiAuth(event);
	if (isAuthError(auth)) return auth;
	const { isAdmin, user } = auth;
	const url = event.url;

	try {
		const noteId = await resolveNoteId(event.params.id);
		if (noteId === null) return notFound();

		// Guest emails in `mdpubs-guests` are hashed for anyone who can't manage
		// the note (see guest-frontmatter.ts). Managers get the raw file, so a
		// pull-edit-push from nvim or Claude keeps the real addresses.
		// A company key acts as its holder: it manages what they manage, no more.
		const manages = isAdmin || (await managesNote(event.params.id!, user?.id));
		// Internal sections (src/lib/helpers/internal.ts) reach the author and the
		// note's company only. Everyone else gets the note without them, in the
		// markdown as well as the html.
		const insider = manages || (await seesInternal(event.params.id!, user?.id));
		// Signers' emails go to the people who can edit the note, not to its readers.
		const json = (data: unknown) => {
			if (manages) return Response.json(data);
			return Response.json(maskGuests(insider ? data : maskSigners(data)));
		};
		const internal = insider ? ('show' as const) : ('hide' as const);
		const view = <T extends { content?: string | null }>(n: T): T =>
			insider ? n : { ...n, content: hideInternal(n.content ?? null) };

		const parseMarkdown =
			url.searchParams.get('parse') === 'markdown' || url.searchParams.get('format') === 'markdown';
		const versionParam = url.searchParams.get('version');
		const only = url.searchParams.get('only');

		// `?raw=1`: the note's markdown exactly as stored, for `mdpubs pull`. The version
		// comes back in a header. Only the people who manage the note get it, because
		// the stored text holds the guests' emails.
		if (url.searchParams.get('raw') === '1') {
			if (!manages) {
				return Response.json({ error: 'Only the author can pull this document.' }, { status: 403 });
			}
			const n =
				isAdmin || auth.orgScope
					? await noteService.getNoteByIdAdmin(noteId)
					: await noteService.getNoteById(noteId, user?.id);
			return new Response(n.content ?? '', {
				headers: {
					'content-type': 'text/markdown; charset=utf-8',
					'x-note-version': String(n.version ?? 1),
					'cache-control': 'private, no-store'
				}
			});
		}

		if (versionParam) {
			const version = parseInt(versionParam);
			if (isNaN(version))
				return Response.json({ error: 'Invalid version parameter' }, { status: 400 });
			// An old version is history: the same rule as /versions.
			if (!(await historyOpen(event.request, event.url, event.params.id!, user?.id, isAdmin)))
				return historyClosed();

			const noteVersion = view(
				isAdmin
					? await noteService.getNoteVersionAdmin(noteId, version)
					: await noteService.getNoteVersion(noteId, version, user?.id)
			);

			if (
				(parseMarkdown || only === 'frontmatter') &&
				(noteVersion.fileExtension === '' ||
					noteService.isMarkdownFile(noteVersion.fileExtension || undefined))
			) {
				const mainNote = isAdmin
					? await noteService.getNoteByIdAdmin(noteId)
					: await noteService.getNoteById(noteId, user?.id);
				const blocks = await loadNoteBlocks({
					id: mainNote.id,
					orgId: mainNote.orgId,
					content: noteVersion.content
				});
				const { frontmatter, markdownBody, html, css } = noteService.parseMarkdownContent(
					noteVersion.content || '',
					mainNote.imageMap,
					{ blocks, showMissing: manages, internal }
				);
				if (only === 'frontmatter') return json(frontmatter);
				return json({ ...noteVersion, frontmatter, markdownBody, html, css });
			}
			return json(noteVersion);
		}

		// A public note as it is now: served from the edge cache when rendered before.
		// Only the outsiders' copy (guests masked, internal sections out) is cached:
		// the author and the company always read fresh.
		const cacheKey = insider ? null : await noteCacheKey(event.params.id!, url);
		if (cacheKey) {
			const hit = await cachedNote(cacheKey);
			if (hit) return hit;
		}
		const respond = (res: Response) => (cacheKey ? storeNote(cacheKey, res) : res);

		// Current version. Signable private notes are reachable via link (so signers
		// can view) — getNoteForSigning applies that rule, else the privacy gate.
		// An embed token reads as the owner who signed it: the same gate then
		// passes for that owner's notes and for no one else's.
		const grant = await readEmbedGrant(embedTokenOf(event.request, url), event.params.id);
		// A company-limited key has already been held to its company's notes (see
		// withinScope) and reads any of them, a colleague's private one included.
		const note = view(
			isAdmin || auth.orgScope
				? await noteService.getNoteByIdAdmin(noteId)
				: await signService.getNoteForSigning(noteId, grant?.o ?? user?.id)
		);

		if (
			(parseMarkdown || only === 'frontmatter') &&
			(note.fileExtension === '' || noteService.isMarkdownFile(note.fileExtension || undefined))
		) {
			const blocks = only === 'frontmatter' ? undefined : await loadNoteBlocks(note);
			const { frontmatter, markdownBody, html, toc, css } = noteService.parseMarkdownContent(
				note.content || '',
				note.imageMap,
				{ blocks, showMissing: manages, internal }
			);
			if (only === 'frontmatter') return respond(json(frontmatter));
			return respond(json({ ...note, frontmatter, markdownBody, toc, html, css }));
		}
		return respond(json(note));
	} catch (error) {
		if (error instanceof NotFoundError || error instanceof NoteNotOwnedError)
			return notFoundOrPrivate();
		console.error('Error getting note:', error);
		return Response.json({ error: 'Failed to retrieve note' }, { status: 500 });
	}
}

// PUT /api/notes/[id]
export async function PUT(event: RequestEvent): Promise<Response> {
	const auth = await requireApiAuth(event);
	if (isAuthError(auth)) return auth;
	const user = auth.user!;
	const bucket = env.BUCKET;

	try {
		const noteId = await resolveNoteId(event.params.id);
		if (noteId === null) return notFound();

		const { payload, files } = await parseNoteBody(event.request);
		const validation = updateNoteSchema.safeParse(payload);
		if (!validation.success) {
			return Response.json(
				{ error: 'Invalid input', issues: validation.error.issues },
				{ status: 400 }
			);
		}

		// A company-limited key may not move a note to another company.
		if (auth.orgScope && typeof validation.data.content === 'string') {
			const org = await noteService.orgForContent(validation.data.content, user.id, auth.orgScope);
			if (org !== auth.orgScope) {
				return Response.json(
					{ error: 'This key is limited to one company; the note names another.' },
					{ status: 403 }
				);
			}
		}

		// ?silent=true — autosave from the web editor: write the note but don't mint a
		// `note_versions` row (see UpdateNoteRequest.skipVersion). Restricted to
		// session auth: an API-key write is a deliberate sync from the nvim plugin or
		// CLI, and those ARE the revision history we want to keep.
		// `?base=N`: the version the caller last pulled. If the note has moved on, refuse
		// rather than overwrite what someone else saved (the CLI asks for a pull first).
		const base = event.url.searchParams.get('base');
		if (base !== null) {
			const current = await noteService.getNoteById(noteId, user.id);
			const have = current.version ?? 1;
			if (!/^\d+$/.test(base) || Number(base) !== have) {
				return Response.json(
					{
						error: `This document changed since you last pulled it (it is at version ${have}). Run \`mdpubs pull\` first.`,
						code: 'stale',
						currentVersion: have
					},
					{ status: 409 }
				);
			}
		}

		const silent = event.url.searchParams.get('silent') === 'true' && !auth.usedApiKey;

		const updatedNote = await noteService.updateNote(
			bucket,
			noteId,
			user.id,
			{ ...validation.data, files, skipVersion: silent },
			// A company key keeps a note in its company when the content names none.
			auth.orgScope ?? user.defaultOrgId
		);
		notifyLive(event.params.id!, updatedNote.content, {
			t: 'note',
			version: updatedNote.version ?? 0,
			by: user.username || 'The author',
			silent
		});
		// An autosave is a draft in progress, not a change anyone needs to hear about.
		if (!silent) {
			emitWebhook(
				updatedNote,
				'note.updated',
				{ by: user.username || user.email.split('@')[0] },
				event.url.origin
			);
		}
		return Response.json({
			...updatedNote,
			url: await noteUrl(updatedNote, event.url.origin)
		});
	} catch (error) {
		if (error instanceof NotFoundError || error instanceof NoteNotOwnedError) {
			return Response.json({ error: "Note not found or doesn't belong to you" }, { status: 404 });
		}
		if (error instanceof NoteLockedError)
			return Response.json({ error: error.message }, { status: 409 });
		if (error instanceof UploadTooLargeError)
			return Response.json({ error: error.message }, { status: 413 });
		if (error instanceof BadRequestError)
			return Response.json({ error: error.message }, { status: 400 });
		if (error instanceof InvalidFrontmatterError)
			return Response.json({ error: error.message }, { status: 400 });
		if (error instanceof InvalidAccountError)
			return Response.json({ error: error.message }, { status: 403 });
		const message = error instanceof Error ? error.message : '';
		if (message.includes('too large')) return Response.json({ error: message }, { status: 413 });
		console.error('Error updating note:', error);
		return Response.json({ error: 'Failed to update note' }, { status: 500 });
	}
}

// DELETE /api/notes/[id]
export async function DELETE(event: RequestEvent): Promise<Response> {
	const auth = await requireApiAuth(event);
	if (isAuthError(auth)) return auth;
	const user = auth.user!;
	const bucket = env.BUCKET;

	try {
		const noteId = await resolveNoteId(event.params.id);
		if (noteId === null) return notFound();

		// ?hard=true permanently deletes the note, its versions/signatures, and its
		// R2 image objects (irreversible). Without it, the note is soft-deleted.
		const hard = event.url.searchParams.get('hard') === 'true';
		if (hard) {
			await noteService.hardDeleteNote(bucket, noteId, user.id);
			return Response.json({ message: 'Note permanently deleted' });
		}

		await noteService.deleteNote(bucket, noteId, user.id);
		return Response.json({ message: 'Note deleted successfully' });
	} catch (error) {
		if (error instanceof NotFoundError || error instanceof NoteNotOwnedError) {
			return Response.json({ error: "Note not found or doesn't belong to you" }, { status: 404 });
		}
		console.error('Error deleting note:', error);
		return Response.json({ error: 'Failed to delete note' }, { status: 500 });
	}
}

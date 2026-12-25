/**
 * Note service — ported from mdpubs-api/src/services/note.ts.
 *
 * Changes from the original:
 *   - Storage: `r2Service.*` (S3 SDK + sharp) is replaced with the binding-based
 *     `#lib/server/storage`. Methods that touch storage take an `R2Bucket`
 *     explicitly (threaded from the route via `c.env.BUCKET`).
 *   - Images are NO LONGER presigned. `imageMap` stores PLAIN PUBLIC URLs.
 *     `convertNoteFilesToPresignedUrls` has been REMOVED and every read path
 *     returns `imageMap` as-is.
 *   - `uploadFile` no longer compresses (no sharp); adapted to the new signature.
 *   - Org resolution uses `#lib/server/org.js` (destination copy of the rule).
 *   - `db` access goes through `../db` (destination lazy proxy), not process.env.
 *
 * The signing lock (updateNote's body-hash check), stripLeadingFrontmatter, and
 * all content canonicalization are kept BYTE-FAITHFUL.
 */
import { hideInternal, showInternal } from '#lib/helpers/internal.js';
import {
	database,
	NotFoundError,
	NoteLimitReachedError,
	NoteNotOwnedError,
	NoteLockedError
} from '../db';
import type { Note, NoteVersion } from '#lib/server/db/schema.js';
import {
	uploadFile,
	deleteFiles,
	deleteFolder,
	normalizeImageMap,
	ownFiles,
	publicUrl
} from '#lib/server/storage.js';
import type { R2Bucket } from '@cloudflare/workers-types';
import { config } from '../config';
import { BadRequestError } from '../http';
import { canReadPrivateNote, getOrgRole, resolveNoteOrg } from '#lib/server/org.js';
import { settingsFromFrontmatter } from '#lib/helpers/frontmatter-settings.js';
import { renderNumberedCode } from '#lib/helpers/code-lines.js';
import { keepReferencedImages } from '#lib/helpers/image-refs.js';
import { isSheet, withComputedValues } from '#lib/sheet/markdown.js';
import matter from 'gray-matter';
import { marked } from 'marked';
import { sanitizeNoteHtml } from '#lib/server/sanitize.js';
import { cleanDocCss, styleBlockNames, textBlocks } from '#lib/server/doc-css.js';
import { planBlocks } from '#lib/helpers/block-markers.js';
import markedMath from '#lib/server/marked-math.js';
import markedFootnote from 'marked-footnote';
import GithubSlugger from 'github-slugger';
import * as diff from 'diff';
import { createHash } from 'node:crypto';

// LaTeX math support: $inline$ and $$block$$ are rendered to KaTeX HTML at
// publish time. throwOnError:false renders bad TeX in red instead of failing
// the whole note. Pages that display note HTML must load katex.min.css.
marked.use(markedMath({ throwOnError: false }));

// Footnotes: `text[^1]` + `[^1]: note`. Rendered as a <sup> link plus a
// <section data-footnotes> list at the end; the public page shows the note
// in a popover when the <sup> is clicked.
marked.use(markedFootnote());

/**
 * Maps a YouTube/Vimeo watch URL to its player-embed URL, or null when the href
 * isn't a recognised video host. Used by the image renderer so
 * `![Video](https://youtu.be/ID)` becomes a real embed instead of a broken
 * <img> (a watch URL has no file extension, so the <video> branch never fires).
 */
function toEmbedUrl(href: string): string | null {
	try {
		const u = new URL(href);
		const host = u.hostname.replace(/^www\./, '');
		if (host === 'youtu.be') {
			const id = u.pathname.slice(1).split('/')[0];
			if (/^[\w-]+$/.test(id)) return `https://www.youtube-nocookie.com/embed/${id}`;
		}
		if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'youtube-nocookie.com') {
			const v = u.searchParams.get('v');
			if (v && /^[\w-]+$/.test(v)) return `https://www.youtube-nocookie.com/embed/${v}`;
			const m = u.pathname.match(/^\/(?:embed|shorts|live|v)\/([\w-]+)/);
			if (m) return `https://www.youtube-nocookie.com/embed/${m[1]}`;
		}
		if (host === 'vimeo.com' || host === 'player.vimeo.com') {
			const parts = u.pathname.split('/').filter(Boolean);
			const id = parts[parts.length - 1];
			if (/^\d+$/.test(id)) return `https://player.vimeo.com/video/${id}`;
		}
	} catch {
		// Not an absolute URL — not an embeddable video.
	}
	return null;
}

/** Wraps an embed URL in a responsive 16:9 iframe. `text` becomes the title. */
function renderVideoEmbed(embedUrl: string, text?: string): string {
	const title = (text || 'Video').replace(/"/g, '&quot;');
	return (
		`<div class="mdpubs-embed my-6 aspect-video w-full overflow-hidden rounded-lg">` +
		`<iframe class="h-full w-full" src="${embedUrl}" title="${title}" loading="lazy" ` +
		`frameborder="0" referrerpolicy="strict-origin-when-cross-origin" ` +
		`allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" ` +
		`allowfullscreen></iframe></div>`
	);
}

export class InvalidFrontmatterError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'InvalidFrontmatterError';
	}
}

/**
 * Thrown when a note's `mdpubs-company` frontmatter names an org the syncing
 * user can't publish to (unknown slug, or not a member). Surfaced to the client
 * as a 403 so the mistake is visible rather than silently mis-filed.
 */
export class InvalidAccountError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'InvalidAccountError';
	}
}

export interface CreateNoteRequest {
	title: string;
	content?: string;
	file_extension?: string;
	tags?: string[];
	isPrivate?: boolean;
	files?: Record<string, { data: ArrayBuffer; type: string }>;
}

export interface UpdateNoteRequest {
	title?: string;
	content?: string;
	file_extension?: string;
	tags?: string[];
	isPrivate?: boolean;
	files?: Record<string, { data: ArrayBuffer; type: string }>;
	/**
	 * Skip the `note_versions` row for this update.
	 *
	 * The web editor autosaves on a debounce, which would otherwise mint a version
	 * every few seconds and bury the real, human-meaningful revisions (nvim syncs,
	 * explicit saves) under hundreds of keystroke snapshots. Silent updates still
	 * bump `notes.version` so the counter stays monotonic and concurrent writers
	 * can be detected — only the history row is skipped.
	 *
	 * Never set this for API-key writes: the nvim plugin's syncs ARE the history.
	 */
	skipVersion?: boolean;
}

export interface NoteVersionWithDiff extends NoteVersion {
	diff: string;
}

export interface TocItem {
	title: string;
	link: string;
	children: TocItem[];
}

export interface ParsedMarkdownResponse extends Note {
	frontmatter?: Record<string, unknown>;
	markdownBody?: string;
	html?: string;
	toc?: TocItem[];
}

export class NoteService {
	private db = database;

	private async uploadAndMapFiles(
		bucket: R2Bucket,
		noteId: number,
		userId: string,
		files: Record<string, { data: ArrayBuffer; type: string }>
	): Promise<Record<string, string>> {
		const imageMap: Record<string, string> = {}; // Keep name `imageMap` for frontmatter/DB

		for (const path in files) {
			if (Object.prototype.hasOwnProperty.call(files, path)) {
				const file = files[path];
				if (file) {
					try {
						// Duck-type check if file.data is a File/Blob-like object.
						const fileData =
							typeof (file.data as unknown as { arrayBuffer?: unknown })?.arrayBuffer === 'function'
								? await (file.data as unknown as Blob).arrayBuffer()
								: file.data;
						// Binding-based upload — no compression (originals stored as-is).
						const uploadResult = await uploadFile(
							bucket,
							userId,
							noteId,
							path,
							fileData,
							file.type
						);

						if (uploadResult.success) {
							imageMap[path] = uploadResult.url;
						} else {
							console.error(`[NoteService] Failed to upload file "${path}": ${uploadResult.error}`);
							throw new Error(`Failed to upload file "${path}": ${uploadResult.error}`);
						}
					} catch (error: unknown) {
						console.error(`[NoteService] Error uploading file "${path}":`, error);
						const message = error instanceof Error ? error.message : String(error);
						// Re-throw with more context
						if (message.includes('too large')) {
							throw new Error(
								`File "${path}" is too large.\nMaximum file size is ${config.limits.fileSize.mb}MB.`
							);
						}
						throw new Error(`Failed to upload file "${path}": ${message}`);
					}
				}
			}
		}
		return imageMap;
	}

	private injectImageMapIntoContent(
		content: string,
		imageMap: Record<string, string>
	): { content: string; imageMap: Record<string, string> } {
		// gray-matter will fail if the opening '---' is not on its own line.
		// We'll add a check to provide a clearer error message.
		if (
			content.startsWith('---') &&
			!content.startsWith('---\n') &&
			!content.startsWith('---\r\n')
		) {
			throw new InvalidFrontmatterError(
				"Invalid frontmatter format: The opening '---' must be on its own line, followed by a newline."
			);
		}

		const { content: body, data: frontmatter } = matter(content);

		if (Object.keys(imageMap).length === 0 && !frontmatter.imageMap) {
			return { content, imageMap: {} };
		}

		frontmatter.imageMap = { ...(frontmatter.imageMap || {}), ...imageMap };

		return {
			content: matter.stringify(body, frontmatter),
			imageMap: frontmatter.imageMap
		};
	}

	/**
	 * Read `title` from the content's frontmatter. Frontmatter is the author's
	 * explicit choice, so it wins over whatever title the client sent (which is
	 * typically derived from the filename). Returns null when absent, blank, or
	 * unparseable, in which case the caller keeps the request's title.
	 */
	private titleFromContent(content: string): string | null {
		try {
			const { data } = matter(content || '');
			const raw = data?.title;
			if (raw == null) return null;
			const title = String(raw).trim();
			return title === '' ? null : title;
		} catch {
			// Malformed frontmatter is reported elsewhere; fall back to the request.
			return null;
		}
	}

	/**
	 * Read `mdpubs-company` from the content's frontmatter and resolve it (with
	 * the user's default org) to an org id. Returns null for personal notes.
	 * Throws InvalidAccountError on an explicit but unauthorized/unknown account.
	 */
	/** The org a note with this content would be filed under (null: personal). */
	orgForContent(content: string, userId: string, defaultOrgId?: string | null) {
		return this.resolveOrgForContent(content, userId, defaultOrgId);
	}

	private async resolveOrgForContent(
		content: string,
		userId: string,
		defaultOrgId?: string | null
	): Promise<string | null> {
		let slug: string | null = null;
		try {
			const { data } = matter(content || '');
			const raw = data?.['mdpubs-company'];
			if (raw != null) slug = String(raw);
		} catch {
			// Malformed frontmatter is reported elsewhere; treat as no account here.
		}

		const result = await resolveNoteOrg(slug, userId, defaultOrgId);
		if (!result.ok) throw new InvalidAccountError(result.error);
		return result.orgId;
	}

	// Create a new note
	async createNote(
		bucket: R2Bucket,
		userId: string,
		userPlan: string,
		noteData: CreateNoteRequest,
		defaultOrgId?: string | null
	): Promise<Note> {
		// Check note limit for free users
		if (userPlan === 'free') {
			const noteCount = await this.db.countNotesByUserId(userId);
			if (noteCount >= config.limits.freeNotes) {
				const msg = `Note limit reached for free plan ${noteCount}/${config.limits.freeNotes}`;
				console.error(msg);
				throw new NoteLimitReachedError(msg);
			}
		}

		let content = noteData.content || '';
		{
			// A new note's linked values start out current.
			const { refreshLinked } = await import('#lib/server/linked-sync.js');
			content = (await refreshLinked(content, { userId, orgId: null })).content;
		}

		// Resolve which org this note belongs to (mdpubs-company frontmatter →
		// user default → personal), verifying membership. Throws on an explicit
		// but unauthorized/unknown account.
		const orgId = await this.resolveOrgForContent(content, userId, defaultOrgId);

		// `title:` frontmatter is the author's explicit choice and overrides the
		// title the client derived from the filename.
		const title = this.titleFromContent(content) ?? noteData.title;
		// `mdpubs-is-private` / `tags` frontmatter fill in what the request didn't send.
		const fm = settingsFromFrontmatter(content);

		// Create main note record first to get an ID
		const newNote = await this.db.createNote({
			userId,
			orgId,
			title,
			content: '', // Temp content, will be updated
			fileExtension: noteData.file_extension,
			version: 1,
			tags: noteData.tags ?? fm.tags ?? [],
			isPrivate: noteData.isPrivate ?? fm.isPrivate ?? false
		});

		let finalContent = content;
		let finalImageMap: Record<string, string> | undefined = undefined;

		if (noteData.files && Object.keys(noteData.files).length > 0) {
			const newImageMap = await this.uploadAndMapFiles(bucket, newNote.id, userId, noteData.files);
			const result = this.injectImageMapIntoContent(content, newImageMap);
			finalContent = result.content;
			finalImageMap = result.imageMap;
		}

		const now = new Date();
		// Update note with final content and image map
		await this.db.updateNote(newNote.id, {
			content: finalContent,
			imageMap: finalImageMap,
			updatedAt: now
		});
		newNote.content = finalContent;
		newNote.imageMap = finalImageMap || null;
		// `mdpubs-guests` frontmatter → note_guests. Lazy import: guest-sync pulls in mail.
		const { syncGuests } = await import('#lib/server/guest-sync.js');
		await syncGuests(newNote);
		const { syncProps } = await import('#lib/server/props-sync.js');
		await syncProps(newNote);
		const { syncLinks } = await import('#lib/server/links-sync.js');
		await syncLinks(newNote);

		// Create first version record
		await this.db.createNoteVersion({
			noteId: newNote.id,
			version: 1,
			title: noteData.title,
			content: finalContent,
			fileExtension: noteData.file_extension,
			userId,
			createdAt: now
		});

		return newNote;
	}

	// Get notes by user ID
	async getNotesByUserId(userId: string): Promise<Note[]> {
		return await this.db.getNotesByUserId(userId);
	}

	// Get all notes (admin only)
	async getAllNotes(): Promise<Note[]> {
		return await this.db.getAllNotes();
	}

	// Get note by ID with user ownership check
	async getNoteById(noteId: number, userId?: string): Promise<Note> {
		const note = await this.db.getNoteById(noteId);

		if (!note || note.deletedAt) {
			throw new NotFoundError('Note not found');
		}

		if (!note.isPrivate) {
			return note;
		}

		if (!(await canReadPrivateNote(note, userId))) {
			throw new NoteNotOwnedError('Note does not belong to you or is not public');
		}

		return note;
	}

	// Get note by ID (admin only)
	async getNoteByIdAdmin(noteId: number): Promise<Note> {
		const note = await this.db.getNoteById(noteId);

		if (!note || note.deletedAt) {
			throw new NotFoundError('Note not found');
		}

		return note;
	}

	// Get specific version of a note
	async getNoteVersion(noteId: number, version: number, userId?: string): Promise<NoteVersion> {
		// First check if the note is accessible to the user (or public)
		await this.getNoteById(noteId, userId);

		const noteVersion = await this.db.getNoteVersionByNoteIdAndVersion(noteId, version);

		if (!noteVersion) {
			throw new NotFoundError('Note version not found');
		}

		return noteVersion;
	}

	// Get specific version of a note (admin only)
	async getNoteVersionAdmin(noteId: number, version: number): Promise<NoteVersion> {
		const noteVersion = await this.db.getNoteVersionByNoteIdAndVersion(noteId, version);

		if (!noteVersion) {
			throw new NotFoundError('Note version not found');
		}

		return noteVersion;
	}

	// Get all versions of a note
	async getNoteVersions(noteId: number, userId?: string): Promise<NoteVersion[]> {
		// First check if the note is accessible to the user (or public)
		await this.getNoteById(noteId, userId);

		return await this.db.getNoteVersionsByNoteId(noteId);
	}

	// Get all versions of a note (admin only)
	async getNoteVersionsAdmin(noteId: number): Promise<NoteVersion[]> {
		return await this.db.getNoteVersionsByNoteId(noteId);
	}

	private formatPatch(patch: ReturnType<typeof diff.structuredPatch>): string {
		if (!patch.hunks || patch.hunks.length === 0) {
			return '';
		}
		// We only want the lines, not the hunk headers.
		return patch.hunks.map((hunk) => hunk.lines.join('\n')).join('\n');
	}

	private async _generateVersionsWithDiffs(
		noteId: number,
		versions: NoteVersion[],
		/** What this reader may see of each version (hideInternal for outsiders). */
		see: (content: string) => string = (c) => c
	): Promise<NoteVersionWithDiff[]> {
		if (versions.length === 0) {
			return [];
		}

		const versionsWithDiffs: NoteVersionWithDiff[] = [];

		for (let i = 0; i < versions.length; i++) {
			const currentVersion = versions[i];
			const previousVersion = versions[i + 1]; // versions are sorted desc

			const toContent = see(currentVersion.content || '');
			// For the oldest version in the (potentially sliced) list, we need to get its actual predecessor
			let fromContent = '';
			let fromVersionNumber = 0;
			if (previousVersion) {
				fromContent = see(previousVersion.content || '');
				fromVersionNumber = previousVersion.version;
			} else if (currentVersion.version > 1) {
				const predecessor = await this.db.getNoteVersionByNoteIdAndVersion(
					noteId,
					currentVersion.version - 1
				);
				if (predecessor) {
					fromContent = see(predecessor.content || '');
					fromVersionNumber = predecessor.version;
				}
			}

			const patch = diff.structuredPatch(
				`note-v${fromVersionNumber}`,
				`note-v${currentVersion.version}`,
				fromContent,
				toContent,
				`version ${fromVersionNumber}`,
				`version ${currentVersion.version}`
			);

			versionsWithDiffs.push({
				...currentVersion,
				content: toContent,
				diff: this.formatPatch(patch)
			});
		}

		return versionsWithDiffs;
	}

	// Get all versions of a note with diffs
	async getNoteVersionsWithDiffs(
		noteId: number,
		userId?: string,
		limit?: number,
		see?: (content: string) => string
	): Promise<NoteVersionWithDiff[]> {
		let versions = await this.getNoteVersions(noteId, userId); // This already does ownership check

		if (limit) {
			versions = versions.slice(0, limit);
		}

		return this._generateVersionsWithDiffs(noteId, versions, see);
	}

	// Get all versions of a note with diffs (admin only)
	async getNoteVersionsWithDiffsAdmin(
		noteId: number,
		limit?: number
	): Promise<NoteVersionWithDiff[]> {
		let versions = await this.getNoteVersionsAdmin(noteId);

		if (limit) {
			versions = versions.slice(0, limit);
		}

		return this._generateVersionsWithDiffs(noteId, versions);
	}

	// Get diff between two versions of a note
	async getNoteDiff(
		noteId: number,
		fromVersion: number,
		toVersion: number,
		userId?: string,
		see: (content: string) => string = (c) => c
	): Promise<string> {
		const fromNoteVersion = await this.getNoteVersion(noteId, fromVersion, userId);
		const toNoteVersion = await this.getNoteVersion(noteId, toVersion, userId);

		const fromContent = see(fromNoteVersion.content || '');
		const toContent = see(toNoteVersion.content || '');

		const patch = diff.structuredPatch(
			`note-v${fromVersion}`,
			`note-v${toVersion}`,
			fromContent,
			toContent,
			`version ${fromVersion}`,
			`version ${toVersion}`
		);
		return this.formatPatch(patch);
	}

	// Get diff between two versions of a note (admin only)
	async getNoteDiffAdmin(noteId: number, fromVersion: number, toVersion: number): Promise<string> {
		const fromNoteVersion = await this.getNoteVersionAdmin(noteId, fromVersion);
		const toNoteVersion = await this.getNoteVersionAdmin(noteId, toVersion);

		const fromContent = fromNoteVersion.content || '';
		const toContent = toNoteVersion.content || '';

		const patch = diff.structuredPatch(
			`note-v${fromVersion}`,
			`note-v${toVersion}`,
			fromContent,
			toContent,
			`version ${fromVersion}`,
			`version ${toVersion}`
		);
		return this.formatPatch(patch);
	}

	// Update note
	async updateNote(
		bucket: R2Bucket,
		noteId: number,
		userId: string,
		updateData: UpdateNoteRequest,
		defaultOrgId?: string | null,
		/**
		 * notifyGuests: false adds new guests without emailing them.
		 * recordAs: whose name the saved version carries, when that isn't
		 * `userId`. A sheet respondent fills cells through the author's rights
		 * (src/lib/server/sheet.ts checks they own those rows), and the history
		 * still says who typed the numbers.
		 */
		opts: { notifyGuests?: boolean; recordAs?: string; linkDepth?: number } = {}
	): Promise<Note> {
		// First check if the note exists and belongs to the user
		const existingNote = await this.db.getNoteById(noteId);

		if (!existingNote || existingNote.deletedAt) {
			throw new NotFoundError('Note not found');
		}

		// The author, or any member of the company the note is filed under, may
		// edit it. The note stays the author's; each saved version records who
		// made it (note_versions.user_id), so the history shows every change.
		const isAuthor = existingNote.userId === userId;
		if (!isAuthor && !(existingNote.orgId && (await getOrgRole(existingNote.orgId, userId)))) {
			throw new NoteNotOwnedError('Note does not belong to you');
		}
		const authorId = existingNote.userId;

		// Lock-on-first-signature: once any signature exists, the signed body is
		// frozen. Reject edits that would change the canonical body a signer signed.
		// A no-op re-publish (same body, e.g. nvim/CLI re-save) is allowed through.
		// Inlined (not via signService) to avoid a note<->sign import cycle.
		if (updateData.content !== undefined && (await this.db.noteHasSignatures(noteId))) {
			const oldBody = this.stripLeadingFrontmatter(existingNote.content || '');
			const newBody = this.stripLeadingFrontmatter(updateData.content);
			const hash = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');
			if (hash(oldBody) !== hash(newBody)) {
				throw new NoteLockedError(
					'This document has been signed and can no longer be edited. ' +
						'Duplicate it to make a new version.'
				);
			}
			// The body hash skips the frontmatter, where a markdown pub keeps its
			// signer list. Signatures bind to a slot by index and the list is re-read
			// from live content, so an edited list would move existing signatures onto
			// other names. Lazy import: sign.ts imports this module.
			const { signService } = await import('./sign');
			const signing = (c: string) =>
				JSON.stringify(
					signService.parseConfig({ content: c, fileExtension: existingNote.fileExtension })
				);
			if (signing(existingNote.content || '') !== signing(updateData.content)) {
				throw new NoteLockedError(
					'This document has been signed, so its signers, sign order and fields can no ' +
						'longer change. Clear the signatures first, or duplicate it to make a new version.'
				);
			}
		}

		const oldImageMap = existingNote.imageMap || {};
		let content =
			updateData.content !== undefined ? updateData.content : existingNote.content || '';
		// Linked values (src/lib/linked.ts) take their sources' current values.
		// Never on a signed note: what was signed stays as it was signed.
		let linked: import('#lib/server/linked-sync.js').Refresh | null = null;
		if (updateData.content !== undefined && !(await this.db.noteHasSignatures(noteId))) {
			const { refreshLinked } = await import('#lib/server/linked-sync.js');
			linked = await refreshLinked(content, { userId: authorId, orgId: existingNote.orgId });
			content = linked.content;
		}
		let finalContent = content;
		let finalImageMap: Record<string, string> | undefined;

		// Handle file uploads and/or content changes to determine the new imageMap
		if (updateData.files && Object.keys(updateData.files).length > 0) {
			const newUploadsMap = await this.uploadAndMapFiles(
				bucket,
				noteId,
				authorId,
				updateData.files
			);
			const result = this.injectImageMapIntoContent(content, newUploadsMap);
			finalContent = result.content;
			finalImageMap = result.imageMap;
		} else {
			// No new files. The imageMap is defined by the content's frontmatter.
			const { data: frontmatter } = matter(content);
			finalImageMap = frontmatter.imageMap;
		}

		// Keep images the content still uses, even if the frontmatter map doesn't list them
		// (web-editor pastes), and delete only the ones nothing references any more.
		const kept = keepReferencedImages(
			oldImageMap as Record<string, string>,
			finalImageMap as Record<string, string> | undefined,
			finalContent
		);
		finalImageMap = kept.imageMap;
		const urlsToDelete = ownFiles(kept.orphans, authorId, noteId);

		if (urlsToDelete.length > 0) {
			console.log(
				`[NoteService] Deleting ${urlsToDelete.length} unused R2 files for note ${noteId}.`
			);
			// Fire-and-forget; a failed file deletion shouldn't block a note update.
			deleteFiles(bucket, urlsToDelete).catch((error) => {
				console.error(
					`[NoteService] Error during background deletion of unused R2 files for note ${noteId}:`,
					error
				);
			});
		}

		const now = new Date();
		const newVersion = (existingNote.version || 1) + 1;

		// Update main note record
		const noteUpdateData: Record<string, unknown> = {
			updatedAt: now,
			version: newVersion
		};

		if (updateData.title !== undefined) noteUpdateData.title = updateData.title;
		// Re-read `title:` from the (possibly edited) frontmatter every update, so
		// renaming it in the file renames the note. Overrides the request's title
		// for the same reason as on create.
		const frontmatterTitle = this.titleFromContent(finalContent);
		if (frontmatterTitle !== null) noteUpdateData.title = frontmatterTitle;
		noteUpdateData.content = finalContent;
		noteUpdateData.imageMap = finalImageMap;
		if (updateData.file_extension !== undefined)
			noteUpdateData.fileExtension = updateData.file_extension;
		// The web editor sends only content, so read `mdpubs-is-private` and `tags`
		// from the edited frontmatter like the nvim plugin does. Only when content
		// was sent, and an explicit request value still wins.
		const fm = updateData.content !== undefined ? settingsFromFrontmatter(finalContent) : {};
		const tags = updateData.tags ?? fm.tags;
		const isPrivate = updateData.isPrivate ?? fm.isPrivate;
		if (tags !== undefined) noteUpdateData.tags = tags;
		if (isPrivate !== undefined) noteUpdateData.isPrivate = isPrivate;

		// Re-resolve the org from the (possibly edited) frontmatter every update so
		// changing `mdpubs-company` moves the note, and removing it demotes it.
		noteUpdateData.orgId = await this.resolveOrgForContent(finalContent, userId, defaultOrgId);
		// A colleague edits the note inside its company; only the author can move it.
		if (!isAuthor && noteUpdateData.orgId !== existingNote.orgId) {
			throw new BadRequestError(
				"Only the note's author can move it to another company or out of one."
			);
		}

		const updatedNote = await this.db.updateNote(noteId, noteUpdateData);
		if (updateData.content !== undefined) {
			const { syncGuests } = await import('#lib/server/guest-sync.js');
			await syncGuests(updatedNote, { notify: opts.notifyGuests });
			const { syncProps } = await import('#lib/server/props-sync.js');
			await syncProps(updatedNote);
			const { syncLinks } = await import('#lib/server/links-sync.js');
			await syncLinks(updatedNote);
		}

		// Create new version record. Skipped for autosave (see skipVersion) so the
		// history stays a list of meaningful revisions rather than keystroke snapshots.
		if (!updateData.skipVersion) {
			await this.db.createNoteVersion({
				noteId,
				version: newVersion,
				title: updatedNote.title,
				content: finalContent,
				fileExtension: updatedNote.fileExtension,
				userId: opts.recordAs ?? userId,
				createdAt: now
			});
		}

		if (updateData.content !== undefined) {
			const sync = await import('#lib/server/linked-sync.js');
			if (linked?.changes.length)
				await sync
					.suggestRewrites(
						{ id: noteId, orgId: updatedNote.orgId, content: finalContent },
						linked.changes
					)
					.catch((e) => console.error('[NoteService] linked suggestions failed', e));
			// Notes that quote this one take the new values.
			if (finalContent !== (existingNote.content || ''))
				await sync
					.propagate(updatedNote, opts.recordAs ?? userId, opts.linkDepth ?? 0)
					.catch((e) => console.error('[NoteService] linked update failed', e));
		}

		return updatedNote;
	}

	// Delete note (soft delete). This is a FULLY soft delete: the row is marked
	// with deletedAt and the note can be restored via restoreNote(). R2 image
	// objects are intentionally left in place so a restored note still renders —
	// deleting them here would break restore. (Kept in the signature for API
	// compatibility; not used now that files survive a soft delete.)
	async deleteNote(_bucket: R2Bucket, noteId: number, userId: string): Promise<void> {
		// First check if the note exists and belongs to the user
		const existingNote = await this.db.getNoteById(noteId);

		if (!existingNote || existingNote.deletedAt) {
			throw new NotFoundError('Note not found');
		}

		if (existingNote.userId !== userId) {
			throw new NoteNotOwnedError('Note does not belong to you');
		}

		await this.db.deleteNote(noteId);
	}

	/**
	 * Permanently delete a note: purge its R2 assets, then delete the note row and
	 * all rows referencing it (versions, signature requests/signatures/events).
	 *
	 * Unlike soft `deleteNote`, this is irreversible and works whether the note is
	 * currently active or already soft-deleted (so it can be called from either the
	 * notes list or a trash view). R2 objects live under
	 * `users/<userId>/notes/<noteId>/`, so deleting that prefix removes every image
	 * for the note without needing the imageMap.
	 */
	async hardDeleteNote(bucket: R2Bucket, noteId: number, userId: string): Promise<void> {
		const existingNote = await this.db.getNoteById(noteId);

		if (!existingNote) {
			throw new NotFoundError('Note not found');
		}

		if (existingNote.userId !== userId) {
			throw new NoteNotOwnedError('Note does not belong to you');
		}

		// Remove all R2 assets for this note. Best-effort: a storage failure should
		// not leave a half-deleted DB, so log and continue to the row deletion.
		const prefix = `users/${userId}/notes/${noteId}/`;
		try {
			const removed = await deleteFolder(bucket, prefix);
			if (removed > 0) {
				console.log(`[NoteService] Hard delete: removed ${removed} R2 object(s) under ${prefix}.`);
			}
		} catch (error) {
			console.error(
				`[NoteService] Hard delete: failed to purge R2 objects under ${prefix}:`,
				error
			);
		}

		await this.db.hardDeleteNote(noteId);
	}

	// Get deleted notes by user ID
	async getDeletedNotesByUserId(userId: string): Promise<Note[]> {
		return await this.db.getDeletedNotesByUserId(userId);
	}

	// Restore note
	async restoreNote(noteId: number, userId: string): Promise<void> {
		// First check if the note exists and belongs to the user
		const existingNote = await this.db.getNoteById(noteId);

		if (!existingNote) {
			throw new NotFoundError('Note not found');
		}

		if (existingNote.userId !== userId) {
			throw new NoteNotOwnedError('Note does not belong to you');
		}

		if (!existingNote.deletedAt) {
			throw new Error('Note is not deleted');
		}

		await this.db.restoreNote(noteId);
	}

	// Count active notes by user ID
	async countActiveNotesByUserId(userId: string): Promise<number> {
		return await this.db.countNotesByUserId(userId);
	}

	// Parse markdown content
	parseMarkdownContent(
		content: string,
		imageMap?: Record<string, string> | null,
		/** Company blocks by name (loadNoteBlocks); markers render empty without them. */
		options: {
			blocks?: Map<string, string>;
			showMissing?: boolean;
			/**
			 * Internal sections (src/lib/helpers/internal.ts): 'show' marks them for
			 * the note's company; anything else drops them, so a caller that forgets
			 * to choose never shows one to a guest.
			 */
			internal?: 'show' | 'hide';
		} = {}
	): {
		frontmatter: Record<string, unknown>;
		markdownBody: string;
		html: string;
		toc: TocItem[];
		/** The company stylesheet (`mdpubs-style`), cleaned and scoped; '' without one. */
		css: string;
	} {
		// A sheet note keeps `=SUM(...)` in its file; readers see the values.
		if (isSheet(content)) content = withComputedValues(content);
		const showsInternal = options.internal === 'show';
		if (!showsInternal) content = hideInternal(content);

		let toc: TocItem[] = [];
		let contentWithoutToc = content;
		const slugger = new GithubSlugger();

		const tocRegex =
			/<!--\s*(?:vim-markdown-)?toc.*?-->([\s\S]*?)<!--\s*(?:vim-markdown-)?toc\s*-->/;
		const tocMatch = content.match(tocRegex);

		if (tocMatch && tocMatch[1]) {
			const tocLines = tocMatch[1].split('\n');

			const items = tocLines
				.map((line) => {
					const match = line.match(/^(\s*)[-*]\s+\[(.*?)\]/);
					if (!match) return null;

					const level = match[1].length;
					const title = match[2];
					return {
						title,
						link: '#' + slugger.slug(title),
						level
					};
				})
				.filter((item): item is { title: string; link: string; level: number } => item !== null);

			const root: TocItem[] = [];
			const stack: TocItem[] = [];
			const levelStack: number[] = [];

			items.forEach((item) => {
				const tocItem: TocItem = {
					title: item.title,
					link: item.link,
					children: []
				};

				while (levelStack.length > 0 && item.level <= levelStack[levelStack.length - 1]) {
					stack.pop();
					levelStack.pop();
				}

				if (stack.length > 0) {
					stack[stack.length - 1].children.push(tocItem);
				} else {
					root.push(tocItem);
				}

				stack.push(tocItem);
				levelStack.push(item.level);
			});
			toc = root;

			slugger.reset();

			// Also remove the toc from the content
			contentWithoutToc = content.replace(tocRegex, '').trim();
		}
		const parsed = matter(contentWithoutToc);
		// Prioritize the passed imageMap over frontmatter imageMap. Normalise at read
		// time so rows holding a bare R2 key (written while PUBLIC_IMG_BASE was empty)
		// still render as absolute URLs instead of 404ing relative to the note.
		const mapForRendering = normalizeImageMap(imageMap || parsed.data.imageMap);

		let markdownToRender = showsInternal ? showInternal(parsed.content) : parsed.content;

		if (mapForRendering && Object.keys(mapForRendering).length > 0) {
			// Replace all markdown file syntax with the mapped URLs
			for (const [localPath, mappedUrl] of Object.entries(
				mapForRendering as Record<string, string>
			)) {
				// Escape special regex characters in the local path
				const escapedPath = localPath.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&');

				// Create regex to match markdown file syntax: ![alt](localPath "title") or [text](localPath "title")
				// This now handles paths that are optionally enclosed in <> and preserves the optional title.
				// It also matches if the path in markdown ends with the localPath from the imageMap.
				const fileRegex = new RegExp(
					`(!?\\[[^\\]]*\\]\\()\\s*<?[^\\s>)]*?${escapedPath}>?\\s*([^)]*)(\\))`,
					'g'
				);

				// Replace with mapped URL, preserving the title (group 2) and closing paren (group 3)
				markdownToRender = markdownToRender.replace(fileRegex, `$1${mappedUrl}$2$3`);
			}
		}

		const renderer = new marked.Renderer();
		const originalImageRenderer = renderer.image.bind(renderer);
		renderer.image = (href: unknown, title?: string | null, text?: string): string => {
			// The renderer might be called with the full token object as the first argument.
			const token = href as { href?: string; title?: string; text?: string } | null;
			const isToken = typeof href === 'object' && href !== null && !!token?.href;
			const realHref = isToken ? token!.href : (href as string);
			const realTitle = isToken ? token!.title : title;
			const realText = isToken ? token!.text : text;

			if (realHref) {
				// ![alt](youtube/vimeo url) — embed the player.
				const embedUrl = toEmbedUrl(realHref);
				if (embedUrl) return renderVideoEmbed(embedUrl, realText || realTitle || undefined);
				try {
					// Use URL parsing to robustly check the path extension, ignoring query strings.
					const url = new URL(realHref, 'http://dummy.base'); // A base is needed for relative URLs
					if (/\.(mp4|webm|ogv|ogg)$/i.test(url.pathname)) {
						return `<video controls src="${realHref}"${
							realTitle ? ` title="${realTitle}"` : ''
						}>${realText}</video>`;
					}
				} catch {
					// if href is not a valid URL/path, it will fail, and we'll fall through.
				}
			}
			// If not a video, fall back to original renderer with original arguments.
			return (originalImageRenderer as (...a: unknown[]) => string)(href, title, text);
		};

		const originalLinkRenderer = renderer.link.bind(renderer);
		renderer.link = (href: unknown, title?: string | null, text?: string): string => {
			// The renderer might be called with the full token object as the first argument.
			const token = href as { href?: string; title?: string; text?: string } | null;
			const isToken = typeof href === 'object' && href !== null && !!token?.href;
			const realHref = isToken ? token!.href : (href as string);
			const realTitle = isToken ? token!.title : title;
			const realText = isToken ? token!.text : text;

			if (realHref) {
				try {
					// Use URL parsing to robustly check the path extension, ignoring query strings.
					const url = new URL(realHref, 'http://dummy.base'); // A base is needed for relative URLs
					if (/\.(mp4|webm|ogv|ogg)$/i.test(url.pathname)) {
						return `<video controls src="${realHref}"${
							realTitle ? ` title="${realTitle}"` : ''
						}>${realText}</video>`;
					}
				} catch {
					// if href is not a valid URL/path, it will fail, and we'll fall through.
				}
			}
			// If not a video, fall back to original renderer with original arguments.
			return (originalLinkRenderer as (...a: unknown[]) => string)(href, title, text);
		};

		// ```ts showLineNumbers[=N] renders with line numbers; other blocks are unchanged.
		const originalCodeRenderer = renderer.code.bind(renderer);
		renderer.code = ((token: { text: string; lang?: string }) =>
			renderNumberedCode(token.text, token.lang) ??
			originalCodeRenderer(
				token as Parameters<typeof originalCodeRenderer>[0]
			)) as typeof renderer.code;

		renderer.heading = (text: unknown, level?: number): string => {
			// Workaround for environments where marked's renderer is called with the token object
			let realText = text as string;
			let realLevel = level as number;
			if (realLevel === undefined && typeof text === 'object' && text !== null) {
				const token = text as { depth: number; text: string };
				realLevel = token.depth;
				realText = token.text;
			}

			const slug = slugger.slug(realText || '');
			return `<h${realLevel} id="${slug}">${realText || ''}</h${realLevel}>`;
		};

		// breaks: true — single newlines render as <br> so contact/signature
		// blocks written on consecutive lines don't collapse onto one line.
		// Cleaned on every render, never on save (src/lib/server/sanitize.ts).
		const render = (md: string) =>
			sanitizeNoteHtml(marked(md, { renderer, gfm: true, breaks: true }) as string);
		// Company blocks (<!-- mdpubs-block: name -->): each renders through the
		// same pass, then lands where its marker was. See src/lib/server/blocks.ts.
		// A block's own internal sections follow the same rule as the note's.
		const blockMap = new Map(
			[...(textBlocks(options.blocks))].map(([name, md]) => [
				name,
				showsInternal ? showInternal(md) : hideInternal(md)
			])
		);
		const blocks = planBlocks(markdownToRender, blockMap, render, {
			showMissing: options.showMissing
		});
		const html = blocks.swap(render(blocks.markdown));
		const css = styleBlockNames(parsed.data)
			.map((name) => cleanDocCss(options.blocks?.get(name) ?? '', publicUrl('')).css)
			.filter(Boolean)
			.join('\n');

		return {
			frontmatter: parsed.data,
			markdownBody: parsed.content,
			html,
			toc,
			css
		};
	}

	// Check if file is markdown
	isMarkdownFile(fileExtension?: string): boolean {
		return fileExtension === 'md' || fileExtension === 'markdown';
	}

	// Check if file is raw HTML (rendered in a sandboxed iframe, not via marked)
	isHtmlFile(fileExtension?: string): boolean {
		return fileExtension === 'html' || fileExtension === 'htm';
	}

	/**
	 * Strip a leading YAML frontmatter block (--- ... ---) from raw content.
	 *
	 * The store injects an `imageMap` frontmatter block into note content. For
	 * markdown that is invisible (gray-matter strips it before rendering), but for
	 * an HTML pub we serve the content verbatim, so the block would show as literal
	 * text at the top of the page. The imageMap also lives in its own DB column, so
	 * stripping it here is safe: asset rewriting uses the column, not the block.
	 */
	stripLeadingFrontmatter(content: string): string {
		// Only strip when the very first line is a `---` fence.
		if (!/^---\r?\n/.test(content)) return content;
		const closing = content.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/);
		return closing ? content.slice(closing[0].length) : content;
	}

	/**
	 * Rewrite local asset references in raw HTML to the mapped public URLs.
	 *
	 * The imageMap is { localName: publicUrl }, the same structure produced for
	 * markdown. Here we rewrite src="localName" / href="localName" (single or double
	 * quoted) when the attribute value ends with a mapped local name. Remote URLs
	 * (http(s):, data:, //, #, mailto:) are left untouched.
	 */
	rewriteHtmlAssetUrls(html: string, imageMap?: Record<string, string> | null): string {
		if (!imageMap || Object.keys(imageMap).length === 0) return html;

		// Same read-time normalisation as the markdown path (see parseMarkdownContent).
		const normalized = normalizeImageMap(imageMap) as Record<string, string>;

		let out = html;
		for (const [localPath, mappedUrl] of Object.entries(normalized)) {
			const escapedPath = localPath.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&');
			// Match src= or href= whose quoted value ends with the local name and is
			// not an absolute/remote reference. Group 1 = attr + opening quote.
			const attrRegex = new RegExp(
				`((?:src|href)\\s*=\\s*["'])(?!https?:|data:|//|#|mailto:)[^"']*?${escapedPath}(["'])`,
				'gi'
			);
			out = out.replace(attrRegex, `$1${mappedUrl}$2`);
		}
		return out;
	}

	/**
	 * The ONLY script we ever allow into a raw HTML pub: a print trigger, served
	 * only when ?print=1 is requested. It is mdpubs-controlled and pinned by exact
	 * CSP hash, so user-supplied HTML still cannot execute any script. Print on
	 * load so fonts/layout are ready before the dialog opens.
	 */
	readonly PRINT_SCRIPT = `window.addEventListener('load',function(){window.print()})`;

	/** SHA-256 of PRINT_SCRIPT contents, base64, for CSP script-src 'sha256-...'. */
	private printScriptHash(): string {
		const hash = createHash('sha256').update(this.PRINT_SCRIPT).digest('base64');
		return `'sha256-${hash}'`;
	}

	/**
	 * Content Security Policy for raw HTML pubs served into a sandboxed iframe.
	 * No script execution; styles inline + Google Fonts; images over https/data;
	 * framing limited to the mdpubs origin. Keep this strict.
	 *
	 * `script-src 'none'` is explicit (not just inherited from default-src) so a
	 * future default-src change can't silently re-enable scripts in user HTML.
	 * When allowPrint is set, script-src additionally allows ONLY the exact
	 * hash-pinned print trigger.
	 */
	htmlPubCsp(frameAncestor: string, allowPrint = false): string {
		const scriptSrc = allowPrint ? `script-src ${this.printScriptHash()}` : `script-src 'none'`;
		return [
			// An opaque origin even when opened directly: the author's HTML can't
			// post a form, reach mdpubs cookies or rebase its links.
			allowPrint
				? `sandbox allow-scripts allow-modals allow-popups allow-popups-to-escape-sandbox`
				: `sandbox allow-popups allow-popups-to-escape-sandbox`,
			`form-action 'none'`,
			`base-uri 'none'`,
			`default-src 'none'`,
			scriptSrc,
			`img-src https: data:`,
			`style-src 'unsafe-inline' https://fonts.googleapis.com`,
			`font-src https://fonts.gstatic.com data:`,
			`frame-ancestors ${frameAncestor}`
		].join('; ');
	}

	/**
	 * Reports the document's height to the page around it, so a
	 * `<!-- mdpubs-embed -->` frame fits its content, and again whenever the page
	 * asks (it may load before the page starts listening). mdpubs-controlled.
	 */
	readonly EMBED_HEIGHT_SCRIPT =
		`(function(){function s(){parent.postMessage({mdpubsEmbedHeight:Math.ceil(document.documentElement.scrollHeight)},'*')}` +
		`if(window.ResizeObserver)new ResizeObserver(s).observe(document.documentElement);addEventListener('load',s);` +
		`addEventListener('message',function(e){if(e.source===parent&&e.data&&e.data.mdpubsEmbedPing)s()});s()})()`;

	/**
	 * CSP for an HTML pub shown inside a markdown pub (`?frame=embed`). Unlike the
	 * standalone view its own scripts run, so it can be interactive, but the
	 * `sandbox` directive puts it in an opaque origin even when the url is opened
	 * directly: no cookies, no storage, no access to mdpubs pages. default-src
	 * 'none' keeps it off the network (no fetch, no XHR, no websockets).
	 */
	htmlEmbedCsp(frameAncestor: string): string {
		return [
			`sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox`,
			`default-src 'none'`,
			`script-src 'unsafe-inline'`,
			`img-src https: data:`,
			`style-src 'unsafe-inline' https://fonts.googleapis.com`,
			`font-src https://fonts.gstatic.com data:`,
			`frame-ancestors ${frameAncestor}`
		].join('; ');
	}

	// Get parsed markdown note
	async getParsedMarkdownNote(
		noteId: number,
		userId?: string,
		version?: number
	): Promise<ParsedMarkdownResponse> {
		let note: Note;
		let noteContent: string | null;
		let noteImageMap: Record<string, string> | null | undefined;

		if (version) {
			const noteVersion = await this.getNoteVersion(noteId, version, userId);
			// A specific version doesn't have an imageMap, we have to get it from the main note
			const mainNote = await this.getNoteById(noteId, userId);
			noteImageMap = mainNote.imageMap;

			note = {
				id: noteVersion.noteId,
				publicId: mainNote.publicId,
				userId: noteVersion.userId,
				orgId: mainNote.orgId,
				title: noteVersion.title,
				content: noteVersion.content,
				fileExtension: noteVersion.fileExtension,
				version: noteVersion.version,
				createdAt: noteVersion.createdAt,
				updatedAt: noteVersion.createdAt,
				deletedAt: noteVersion.deletedAt,
				tags: [],
				isPrivate: mainNote.isPrivate,
				imageMap: noteImageMap ?? null
			};
			noteContent = noteVersion.content;
		} else {
			note = await this.getNoteById(noteId, userId);
			noteContent = note.content;
			noteImageMap = note.imageMap;
		}

		if (!this.isMarkdownFile(note.fileExtension || undefined)) {
			throw new Error('Note is not a markdown file');
		}

		const parsed = this.parseMarkdownContent(noteContent || '', noteImageMap);

		return {
			...note,
			frontmatter: parsed.frontmatter,
			markdownBody: parsed.markdownBody,
			html: parsed.html,
			toc: parsed.toc
		};
	}
}

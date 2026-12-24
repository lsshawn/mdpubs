import { error, fail, redirect } from '@sveltejs/kit';
import { isForm } from '#lib/form/schema.js';
import { env } from 'cloudflare:workers';
import { and, eq, isNull } from 'drizzle-orm';
import { config } from '#lib/config.js';
import { db } from '#lib/server/db/index.js';
import { note as noteTable, organization, user as userTable } from '#lib/server/db/schema.js';
import { isCustomDomainHost } from '#lib/server/host.js';
import { canManageNote, canReadPrivateNote, getOrgRole } from '#lib/server/org.js';
import { handoffUrl } from '#lib/server/handoff.js';
import { plainTitle, warmOgImage } from '#lib/server/og.js';
import { parseCustomComponentsInHtml } from '#lib/helpers/custom-components-parser.js';
import { embedAllows, readEmbedGrant } from '#lib/server/embed.js';
import { liveEnabled, liveJoin } from '#lib/server/live.js';
import { notifyLive } from '#lib/server/live.js';
import { NoteService } from '#lib/server/api/services/note.js';
import { NoteLockedError } from '#lib/server/api/db.js';
import { setFrontmatterKey } from '#lib/helpers/frontmatter-edit.js';
import { NOTE_SETTINGS, settingById, settingOn } from '#lib/helpers/note-settings.js';
import {
	addGuests,
	guestsForNote,
	guestsFromForm,
	knownGuests,
	removeGuests
} from '#lib/server/guests.js';
import type { Actions, PageServerLoad } from './$types';

/**
 * The public API returns 404 for missing, deleted, AND private notes alike (it
 * intentionally hides a private note's existence). When that 404 is actually a
 * private-but-not-deleted note, we want to show a "private note, log in" gate
 * rather than the generic "not found"/"something went wrong" page. We can tell
 * the cases apart because the UI shares the main DB: a direct lookup reveals
 * whether the id is a live private note. Throws 403 (PRIVATE_NOTE) if so.
 *
 * The note's owner is never gated: if they hit a non-OK from the API it's a real
 * error, not a "log in to view" situation (they're already logged in). We only
 * raise the gate for viewers who don't own the note.
 */
async function assertNotPrivate(id: string, currentUserId?: string): Promise<void> {
	// `id` is the unguessable publicId — the enumerable integer id is never a
	// valid public address.
	const [row] = await db
		.select({
			id: noteTable.id,
			isPrivate: noteTable.isPrivate,
			userId: noteTable.userId,
			orgId: noteTable.orgId
		})
		.from(noteTable)
		.where(and(eq(noteTable.publicId, id), isNull(noteTable.deletedAt)));

	if (row?.isPrivate && !(await canReadPrivateNote(row, currentUserId))) {
		throw error(403, 'PRIVATE_NOTE');
	}
}

/**
 * A note filed under a company with a live custom domain is read there, not on
 * mdpubs.com: send the visitor over. Members go through the login handoff so
 * they arrive signed in. A signed-in non-member stays here for a private note,
 * which they may read as a guest only where their session is. Embeds stay put.
 *
 * 302, never 301: a browser keeps a 301 for good, and the domain can lapse.
 */
async function customDomainRedirect(
	id: string,
	url: URL,
	userId: string | undefined
): Promise<string | null> {
	if (isCustomDomainHost(url.host) || url.searchParams.has('embed')) return null;
	const [row] = await db
		.select({
			isPrivate: noteTable.isPrivate,
			orgId: noteTable.orgId,
			domain: organization.customDomain,
			status: organization.domainStatus
		})
		.from(noteTable)
		.innerJoin(organization, eq(noteTable.orgId, organization.id))
		.where(and(eq(noteTable.publicId, id), isNull(noteTable.deletedAt)))
		.limit(1);
	if (!row?.domain || row.status !== 'active') return null;

	const path = `/${id}${url.search}`;
	if (!userId) return `https://${row.domain}${path}`;
	if (row.orgId && (await getOrgRole(row.orgId, userId))) return handoffUrl(row.domain, path);
	return row.isPrivate ? null : `https://${row.domain}${path}`;
}

export const load: PageServerLoad = async ({ params, fetch, url, locals, setHeaders }) => {
	const away = await customDomainRedirect(params.id, url, locals.user?.id);
	if (away) redirect(302, away, { external: true });

	// A form's page is the form itself: one question at a time, at /f/<id>.
	if (!url.searchParams.has('embed')) {
		const [f] = await db
			.select({ content: noteTable.content })
			.from(noteTable)
			.where(and(eq(noteTable.publicId, params.id), isNull(noteTable.deletedAt)));
		if (f && isForm(f.content)) redirect(302, `/f/${params.id}${url.search}`);
	}

	try {
		const showDiffs = url.searchParams.get('diffs') === 'true';

		// Forward the viewer's session to the API so a logged-in owner can load
		// their own private note (the API hides private notes from anonymous calls).
		// Shown inside another app (?embed=<token>, see src/lib/server/embed.ts):
		// the token goes along on every call, and opens this one note.
		const embedToken = url.searchParams.get('embed');
		const headers: Record<string, string> = {};
		if (locals.session) headers.Authorization = `Bearer ${locals.session.id}`;
		if (embedToken) headers['x-embed-token'] = embedToken;

		// Everything that doesn't need the note goes out at the same time as it.
		// Signing state (mdpubs-sign): a non-signable pub returns { enabled: false }.
		// Signing is a progressive enhancement; never fail the page over it.
		const signPromise = fetch(`${config.apiUrl}/notes/${params.id}/sign`, { headers })
			.then((r) => (r.ok ? r.json() : null))
			.then((s) => (s?.enabled ? s : null))
			.catch(() => null);
		const grantPromise = embedToken ? readEmbedGrant(embedToken, params.id) : null;

		const res = await fetch(`${config.apiUrl}/notes/${params.id}?parse=markdown`, { headers });

		if (!res.ok) {
			// The public API hides a private note's existence, but it may signal that
			// with any non-OK status (404, 401, 403, …). Whatever it returned, first
			// check the DB directly: a live private note becomes a 403 "log in" gate
			// (unless the viewer owns it).
			await assertNotPrivate(params.id, locals.user?.id);
			if (res.status === 404) {
				throw error(404, 'Note not found');
			}
			throw error(500, 'Failed to load note');
		}

		const note = await res.json();

		// Raw HTML pubs are rendered in a sandboxed iframe (served by the API's
		// /notes/:id/raw endpoint with a strict CSP), not via {@html}. Detect by
		// file extension; the API returns the raw note (no `html` field) for these.
		const ext = (note?.fileExtension || note?.file_extension || '').toLowerCase();
		const isHtml = ext === 'html' || ext === 'htm';

		// Process custom components in the markdown-rendered HTML (markdown pubs only)
		if (!isHtml && note?.html) {
			note.html = parseCustomComponentsInHtml(note.html, { apiUrl: config.apiUrl });
		}

		const versionsPromise = (async () => {
			if (!showDiffs || !note?.frontmatter?.mdpubs) return null;
			const versionsRes = await fetch(
				`${config.apiUrl}/notes/${note.frontmatter.mdpubs}/versions?diffs=true`,
				{ headers }
			);
			if (!versionsRes.ok) {
				// Don't throw an error, just log it and the page will show a message.
				console.error('Failed to load note versions');
				return null;
			}
			const versionsData = await versionsRes.json();
			// Sort versions descending to show latest first
			return versionsData.versions.sort(
				(a: { version: number }, b: { version: number }) => b.version - a.version
			);
		})();

		// Generate meta tags for social sharing. The note title/description carry the
		// per-note context (WhatsApp, iMessage, Slack, etc. show og:title as the
		// preview heading); the image is a card drawn with the note's title (see
		// /api/og). ?v= busts crawler caches when the note changes. A note can
		// override it via frontmatter (custom OG image, or its hero image).
		const title = note?.frontmatter?.title || note?.title || 'Note';
		const description = note?.frontmatter?.description || 'A published note from MdPubs';
		const cardUrl = `${url.origin}/api/og/${params.id}.png?v=${note?.version ?? 1}`;
		const ogImage =
			note?.frontmatter?.['mdpubs-og-image'] || note?.frontmatter?.['mdpubs-hero-image'] || cardUrl;
		// Crawlers have no session, and only a signed-out read decides what the
		// public card may show, so a private title never lands in the shared cache.
		if (ogImage === cardUrl && !locals.session) {
			warmOgImage(cardUrl, {
				fetch,
				origin: url.origin,
				title: plainTitle(title),
				customHost: isCustomDomainHost(url.host) ? url.host : null
			});
		}

		// Search engines and AI crawlers are both off unless the owner opts in
		// (mdpubs-allow-indexing / mdpubs-allow-ai frontmatter, or the gear menu).
		// AI training crawlers mostly obey robots.txt, not this header: see
		// src/routes/robots.txt/+server.ts for the per-note Allow lines.
		const fm = (note?.frontmatter ?? null) as Record<string, unknown> | null;
		const allowIndexing = settingOn(settingById('indexing'), fm);
		const allowAi = settingOn(settingById('ai'), fm);
		setHeaders({
			'X-Robots-Tag': [
				allowIndexing ? 'index, follow' : 'noindex, nofollow',
				...(allowAi ? [] : ['noai', 'noimageai'])
			].join(', ')
		});

		const grant = grantPromise ? embedAllows(await grantPromise, { userId: note?.userId }) : null;

		// Margin comments (mdpubs-comments). Markdown pubs only; like signing, the
		// page still renders if this fails.
		const commentsPromise =
			!isHtml && (note?.frontmatter?.['mdpubs-comments'] || grant?.c)
				? fetch(`${config.apiUrl}/notes/${params.id}/comments`, { headers })
						.then((r) => (r.ok ? r.json() : null))
						.then((c) => (c?.enabled ? c : null))
						.catch(() => null)
				: null;

		// The history button ("what changed?"). The note's owner always gets it;
		// everyone else only when the note says `mdpubs-history: public`, so old
		// wording (an earlier price, say) is not one click away by default.
		const canManagePromise =
			!!locals.user && !!note?.userId
				? canManageNote({ userId: note.userId, orgId: note.orgId ?? null }, locals.user.id)
				: false;

		const [versions, signState, comments, canManage] = await Promise.all([
			versionsPromise,
			signPromise,
			commentsPromise,
			canManagePromise
		]);
		let historyOpen = false;
		if (!isHtml) {
			const setting = note?.frontmatter?.['mdpubs-history'];
			historyOpen = setting === 'public' || setting === true || !!grant?.h || canManage;
		}

		// Who else is here, live comments and note updates (src/lib/server/live.ts).
		// Only when the note asks for it (`mdpubs-live: true`); never in the diff
		// view, which is a look at the past.
		const live =
			showDiffs || isHtml || !liveEnabled(note?.frontmatter ?? null)
				? null
				: liveJoin(params.id, {
						user: locals.user,
						guestName: grant?.m,
						canManage,
						mode: 'reading'
					});

		// The gear menu: whoever manages the note (its author, or an owner/admin
		// of its company), on the markdown view. Edit and delete stay author-only.
		const showGear = canManage && !isHtml && !showDiffs;
		const [guests, known] = showGear
			? await Promise.all([guestsForNote(note.id), knownGuests(locals.user!.id)])
			: [[], []];
		const owner = showGear
			? {
					isAuthor: note.userId === locals.user?.id,
					guests,
					known,
					settings: Object.fromEntries(
						NOTE_SETTINGS.map((s) => [
							s.id,
							s.id === 'private' ? !!note.isPrivate : settingOn(s, note?.frontmatter ?? null)
						])
					)
				}
			: null;

		return {
			note,
			isHtml,
			owner,
			comments,
			history: historyOpen,
			live,
			embed: grant && embedToken ? { token: embedToken } : null,
			rawUrl: isHtml
				? `${config.apiUrl}/notes/${params.id}/raw${grant && embedToken ? `?embed=${encodeURIComponent(embedToken)}` : ''}`
				: null,
			apiUrl: config.apiUrl,
			noteId: params.id,
			// Inside another app the page is that app's: no mdpubs footer or badge.
			isCustomDomain: isCustomDomainHost(url.host) || !!grant,
			signState,
			versions,
			meta: {
				title,
				description,
				ogImage,
				url: `https://mdpubs.com/${params.id}`,
				allowIndexing,
				allowAi
			}
		};
	} catch (e) {
		// Re-throw SvelteKit errors (incl. the 403 private-note gate) untouched.
		if (e && typeof e === 'object' && 'status' in e) {
			throw e;
		}
		throw error(500, 'Network error occurred');
	}
};

const noteService = new NoteService();

/** The note behind this page if the user manages it (author, or company owner/admin). */
async function managedNote(id: string, userId: string | undefined) {
	if (!userId) return null;
	const [row] = await db
		.select({
			id: noteTable.id,
			userId: noteTable.userId,
			orgId: noteTable.orgId,
			content: noteTable.content,
			authorDefaultOrg: userTable.defaultOrgId
		})
		.from(noteTable)
		.innerJoin(userTable, eq(userTable.id, noteTable.userId))
		.where(and(eq(noteTable.publicId, id), isNull(noteTable.deletedAt)));
	return row && (await canManageNote(row, userId)) ? row : null;
}

export const actions: Actions = {
	/** Switch one of the gear menu's settings by writing its frontmatter key. */
	setting: async ({ params, request, locals }) => {
		const form = await request.formData();
		const setting = NOTE_SETTINGS.find((s) => s.id === form.get('id'));
		if (!setting) return fail(400, { error: 'Unknown setting' });
		const on = form.get('on') === 'true';
		const note = await managedNote(params.id, locals.user?.id);
		if (!note) return fail(404, { error: 'Not your note' });

		const content = setFrontmatterKey(
			note.content ?? '',
			setting.key,
			on ? setting.on : setting.off
		);
		if (content === note.content) return { ok: true };
		try {
			// Saved as the author (updateNote is author-only); their default
			// company keeps an untagged note where it is.
			const updated = await noteService.updateNote(
				env.BUCKET,
				note.id,
				note.userId,
				{ content },
				note.authorDefaultOrg
			);
			notifyLive(params.id, updated.content, {
				t: 'note',
				version: updated.version ?? 0,
				by: locals.user!.username || 'The author',
				silent: false
			});
		} catch (e) {
			if (e instanceof NoteLockedError) return fail(409, { error: e.message });
			console.error('Note setting failed:', e);
			return fail(500, { error: 'Could not save the change' });
		}
		return { ok: true };
	},

	/** Share this note with guests by email: writes `mdpubs-guests` frontmatter. */
	addGuest: async ({ params, request, locals }) => {
		if (!(await managedNote(params.id, locals.user?.id)))
			return fail(404, { error: 'Not your note' });
		const form = await request.formData();
		const { guests, invalid } = guestsFromForm(form);
		if (invalid.length) return fail(400, { error: `Not an email: ${invalid.join(', ')}` });
		if (!guests.length) return fail(400, { error: 'Add an email' });
		const notify = form.get('notify') === '1';
		const { failed } = await addGuests(locals.user!.id, [params.id], guests, notify);
		if (failed.length) return fail(409, { error: failed[0].error });
		return { ok: true };
	},

	removeGuest: async ({ params, request, locals }) => {
		if (!(await managedNote(params.id, locals.user?.id)))
			return fail(404, { error: 'Not your note' });
		const email = String((await request.formData()).get('email') ?? '').toLowerCase();
		const { failed } = await removeGuests(locals.user!.id, [params.id], [email]);
		if (failed.length) return fail(409, { error: failed[0].error });
		return { ok: true };
	},

	/** Soft delete, like the notes list does: the row and its versions stay. */
	delete: async ({ params, locals }) => {
		const note = await managedNote(params.id, locals.user?.id);
		if (!note || note.userId !== locals.user!.id) return fail(404, { error: 'Not your note' });
		await noteService.deleteNote(env.BUCKET, note.id, locals.user!.id);
		redirect(303, '/notes');
	}
};

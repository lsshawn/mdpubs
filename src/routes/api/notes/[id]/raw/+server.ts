/**
 * /api/notes/[id]/raw — serve an HTML pub's body as text/html with a strict CSP,
 * for embedding in the sandboxed iframe on the public view, or (?frame=embed)
 * inside a markdown pub with its scripts sandboxed. HTML pubs only;
 * markdown 404s. Native port of the old Hono `/notes/:id/raw`.
 */
import { hideInternal } from '#lib/helpers/internal.js';
import { type RequestEvent } from '@sveltejs/kit';
import { optionalApiAuth, isAuthError } from '#lib/server/api/auth.js';
import { resolveNoteId } from '#lib/server/api/http.js';
import { config } from '#lib/server/api/config.js';
import { NoteService } from '#lib/server/api/services/note.js';
import { signService } from '#lib/server/api/services/sign.js';
import { NotFoundError, NoteNotOwnedError } from '#lib/server/api/db.js';
import { maskGuestText } from '#lib/helpers/guest-frontmatter.js';
import { maskSignerText } from '#lib/helpers/signer-mask.js';
import { embedTokenOf, readEmbedGrant } from '#lib/server/embed.js';

const noteService = new NoteService();

export async function GET(event: RequestEvent): Promise<Response> {
	const auth = await optionalApiAuth(event);
	if (isAuthError(auth)) return auth;

	try {
		const noteId = await resolveNoteId(event.params.id);
		if (noteId === null) return Response.json({ error: 'Note not found' }, { status: 404 });

		const grant = await readEmbedGrant(embedTokenOf(event.request, event.url), event.params.id);
		const note = auth.isAdmin
			? await noteService.getNoteByIdAdmin(noteId)
			: await signService.getNoteForSigning(noteId, grant?.o ?? auth.user?.id);

		if (!noteService.isHtmlFile(note.fileExtension || undefined)) {
			return Response.json({ error: 'Not an HTML pub' }, { status: 404 });
		}

		// HTML pubs can list guests in a <!-- mdpubs-guests: … --> comment.
		// Internal sections (<!-- mdpubs-internal --> ... <!-- /mdpubs-internal -->)
		// never reach this iframe, for anyone: an HTML pub has no "marked" view.
		// Signers are listed in comments too; their addresses never reach the page.
		const body = maskSignerText(
			maskGuestText(hideInternal(noteService.stripLeadingFrontmatter(note.content || '')))
		);
		let html = noteService.rewriteHtmlAssetUrls(body, note.imageMap);

		// Shown inside a markdown pub (<!-- mdpubs-embed: id -->): its scripts run,
		// sandboxed into an opaque origin by the CSP. Standalone, they never run.
		const asEmbed = event.url.searchParams.get('frame') === 'embed';
		const wantPrint = !asEmbed && event.url.searchParams.get('print') === '1';
		if (wantPrint) html += `<script>${noteService.PRINT_SCRIPT}</script>`;
		if (asEmbed) html += `<script>${noteService.EMBED_HEIGHT_SCRIPT}</script>`;

		return new Response(html, {
			headers: {
				'Content-Type': 'text/html; charset=utf-8',
				'Content-Security-Policy': asEmbed
					? noteService.htmlEmbedCsp(config.htmlPub.frameAncestor)
					: noteService.htmlPubCsp(config.htmlPub.frameAncestor, wantPrint),
				'X-Content-Type-Options': 'nosniff',
				'Referrer-Policy': 'no-referrer'
			}
		});
	} catch (error) {
		if (error instanceof NotFoundError || error instanceof NoteNotOwnedError) {
			return Response.json(
				{ error: "Note not found, doesn't belong to you, or is not public." },
				{ status: 404 }
			);
		}
		console.error('Error getting raw HTML pub:', error);
		return Response.json({ error: 'Failed to retrieve pub' }, { status: 500 });
	}
}

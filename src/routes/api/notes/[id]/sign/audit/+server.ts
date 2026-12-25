/**
 * /api/notes/[id]/sign/audit — the append-only signing event log. IP / location /
 * user-agent are owner-only; other viewers get them redacted. Native port of the
 * old Hono `/notes/:id/sign/audit`.
 */
import { type RequestEvent } from '@sveltejs/kit';
import { optionalApiAuth, isAuthError } from '#lib/server/api/auth.js';
import { resolveNoteId } from '#lib/server/api/http.js';
import { NoteService } from '#lib/server/api/services/note.js';
import { signService } from '#lib/server/api/services/sign.js';
import { database, NotFoundError, NoteNotOwnedError } from '#lib/server/api/db.js';
import { hideEmails } from '#lib/helpers/signer-mask.js';
import { actorEmails, describeSignEvents } from '#lib/server/api/services/sign-audit.js';

const noteService = new NoteService();

export async function GET(event: RequestEvent): Promise<Response> {
	const auth = await optionalApiAuth(event);
	if (isAuthError(auth)) return auth;
	const { isAdmin, user } = auth;

	try {
		const noteId = await resolveNoteId(event.params.id);
		if (noteId === null) return Response.json({ error: 'Note not found' }, { status: 404 });

		const note = isAdmin
			? await noteService.getNoteByIdAdmin(noteId)
			: await signService.getNoteForSigning(noteId, user?.id);

		const isOwner = isAdmin || (!!user && note.userId === user.id);
		const events = await database.getSignatureEvents(noteId);
		const signatures = await database.getSignaturesByNoteId(noteId);
		const actorNames = new Map<string, string>();
		for (const email of actorEmails(events)) {
			const u = await database.getUserByEmail(email);
			const name = u?.name?.trim() || u?.username;
			if (name) actorNames.set(email, name);
		}
		const described = describeSignEvents(events, signatures, actorNames, isOwner);
		// Addresses are the owner's to see, wherever they sit in the text.
		const shown = (s: string | null) => (s && !isOwner ? hideEmails(s) : s);
		const view = events.map((e, i) => ({
			action: e.action,
			// Plain-language "who did what" and the reason given, for the audit modal.
			summary: shown(described[i].summary),
			reason: shown(described[i].reason),
			signerEmail: isOwner ? e.signerEmail : null,
			contentHash: e.contentHash,
			detail: shown(e.detail),
			createdAt: e.createdAt,
			// Sensitive fields: owner-only.
			ipAddress: isOwner ? e.ipAddress : null,
			location: isOwner ? e.location : null,
			userAgent: isOwner ? e.userAgent : null
		}));
		return Response.json({ events: view, isOwner });
	} catch (error) {
		if (error instanceof NotFoundError || error instanceof NoteNotOwnedError) {
			return Response.json(
				{ error: "Note not found, doesn't belong to you, or is not public." },
				{ status: 404 }
			);
		}
		console.error('Error getting sign audit trail:', error);
		return Response.json({ error: 'Failed to get audit trail' }, { status: 500 });
	}
}

/**
 * Replies to comment emails. Cloudflare Email Routing hands mail for
 * REPLY_DOMAIN to the Worker's email() handler (added by scripts/add-cron.mjs),
 * which posts it here. The address (`r.<thread>.<sig>@REPLY_DOMAIN`) was made
 * for one recipient, so only they can reply with it: see notify.ts replyAddress.
 */
import { eq, sql } from 'drizzle-orm';
import PostalMime from 'postal-mime';
import { db } from '#lib/server/db/index.js';
import { note as noteTable, noteComment } from '#lib/server/db/schema.js';
import { addEmailReply } from '#lib/server/api/services/comments.js';
import { threadFromReplyAddress } from '#lib/server/notify.js';
import { cleanReply } from '#lib/helpers/email-reply.js';
import { notifyLive } from '#lib/server/live.js';
import { commentData, emitWebhook } from '#lib/server/webhooks.js';
import { siteOrigin } from '#lib/server/notify.js';

/** Plain text of a message: its text part, or its HTML with the tags taken off. */
function textOf(mail: { text?: string; html?: string }): string {
	if (mail.text?.trim()) return mail.text;
	return (mail.html ?? '')
		.replace(/<(br|\/p|\/div)\s*\/?>/gi, '\n')
		.replace(/<blockquote[\s\S]*?<\/blockquote>/gi, '')
		.replace(/<[^>]+>/g, '')
		.replace(/&nbsp;/g, ' ')
		.replace(/&amp;/g, '&')
		.replace(/&lt;/g, '<')
		.replace(/&gt;/g, '>');
}

export type InboundResult = { ok: true } | { ok: false; reason: string; reject?: boolean };

export async function handleInbound(raw: ArrayBuffer, to: string): Promise<InboundResult> {
	const mail = await PostalMime.parse(raw);
	const from = mail.from?.address?.toLowerCase();
	if (!from) return { ok: false, reason: 'no sender', reject: true };

	// Auto-replies and bounces must not become comments.
	const auto = mail.headers.find((h) => h.key === 'auto-submitted')?.value;
	if ((auto && auto !== 'no') || mail.headers.some((h) => h.key === 'x-autoreply')) {
		return { ok: false, reason: 'automatic reply' };
	}

	const wanted = threadFromReplyAddress(to, from);
	if (!wanted) return { ok: false, reason: 'unknown address', reject: true };

	const [root] = await db
		.select({ id: noteComment.id, noteId: noteComment.noteId })
		.from(noteComment)
		.where(sql`lower(${noteComment.id}) = ${wanted}`)
		.limit(1);
	if (!root) return { ok: false, reason: 'thread not found', reject: true };
	const threadId = root.id;
	const [note] = await db.select().from(noteTable).where(eq(noteTable.id, root.noteId)).limit(1);
	if (!note || note.deletedAt) return { ok: false, reason: 'document not found', reject: true };

	const body = cleanReply(textOf(mail));
	const result = await addEmailReply(
		note,
		threadId,
		{ email: from, name: mail.from?.name ?? '' },
		body
	);
	if ('dropped' in result) return { ok: false, reason: result.dropped };

	notifyLive(note.publicId, note.content, { t: 'comments' });
	emitWebhook(note, 'comment.replied', commentData(result.comment), siteOrigin());
	return { ok: true };
}

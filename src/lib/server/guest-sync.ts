/**
 * Rebuild a note's note_guests rows from its `mdpubs-guests` frontmatter.
 * Runs after every save in NoteService (create and update), so the API, nvim,
 * Claude and the web UI all change guests the same way: by editing the list.
 *
 * A `sha256:…` entry (from a masked copy) keeps the existing guest with that
 * hash. New guests get one invite email each, unless the caller says not to.
 */
import { and, eq, inArray } from 'drizzle-orm';
import { db } from '#lib/server/db/index.js';
import { noteGuest, user } from '#lib/server/db/schema.js';
import { sendMail } from '#lib/server/email.js';
import { later, siteOrigin } from '#lib/server/notify.js';
import { noteUrl } from '#lib/server/tokens.js';
import { guestsFromContent, hashEmail, isEmail } from '#lib/helpers/guest-frontmatter.js';

type SyncNote = {
	id: number;
	userId: string;
	publicId: string;
	title: string;
	orgId: string | null;
	content: string | null;
};

export async function syncGuests(n: SyncNote, opts: { notify?: boolean } = {}): Promise<void> {
	const entries = guestsFromContent(n.content) ?? [];
	const rows = await db
		.select({ id: noteGuest.id, email: noteGuest.email, name: noteGuest.name })
		.from(noteGuest)
		.where(eq(noteGuest.noteId, n.id));

	const [author] = await db
		.select({ email: user.email, name: user.name, username: user.username })
		.from(user)
		.where(eq(user.id, n.userId))
		.limit(1);
	const self = author?.email.toLowerCase();

	// email -> name. A hash entry keeps its row, name and all.
	const wanted = new Map<string, string | null>();
	for (const g of entries) if (isEmail(g.email) && g.email !== self) wanted.set(g.email, g.name);
	const hashes = new Set(entries.map((g) => g.email));
	for (const r of rows) if (hashes.has(hashEmail(r.email))) wanted.set(r.email, r.name);

	const have = new Map(rows.map((r) => [r.email, r]));
	const gone = rows.filter((r) => !wanted.has(r.email)).map((r) => r.id);
	const added = [...wanted.keys()].filter((e) => !have.has(e));
	const renamed = rows.filter((r) => wanted.has(r.email) && wanted.get(r.email) !== r.name);

	if (gone.length) {
		await db.delete(noteGuest).where(and(eq(noteGuest.noteId, n.id), inArray(noteGuest.id, gone)));
	}
	for (const r of renamed) {
		await db
			.update(noteGuest)
			.set({ name: wanted.get(r.email) ?? null })
			.where(eq(noteGuest.id, r.id));
	}
	if (!added.length) return;
	await db
		.insert(noteGuest)
		.values(
			added.map((email) => ({
				noteId: n.id,
				email,
				name: wanted.get(email) ?? null,
				invitedByUserId: n.userId
			}))
		)
		.onConflictDoNothing();
	if (opts.notify === false) return;

	const from = (author?.name || author?.username || author?.email || 'Someone').replace(
		/[\r\n]+/g,
		' '
	);
	for (const email of added)
		later(inviteEmail(email, wanted.get(email) ?? null, from, n), 'Guest invite email');
}

const esc = (s: string) =>
	s.replace(
		/[&<>"']/g,
		(ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!
	);

async function inviteEmail(to: string, name: string | null, from: string, n: SyncNote) {
	const title = (n.title || 'Untitled').replace(/[\r\n]+/g, ' ');
	const url = await noteUrl(n, siteOrigin());
	return sendMail({
		to,
		subject: `${from} shared “${title}” with you`,
		text: `${name ? `Hi ${name},\n\n` : ''}${from} gave you access to:\n\n${title}\n${url}\n\nLog in with ${to} to open it.`,
		html: [
			`<div style="font-family:system-ui,sans-serif;font-size:15px;line-height:1.5;color:#1f2328">`,
			name ? `<p>Hi ${esc(name)},</p>` : '',
			`<p>${esc(from)} gave you access to <a href="${esc(url)}">${esc(title)}</a>.</p>`,
			`<p style="color:#656d76;font-size:13px">Log in with ${esc(to)} to open it.</p></div>`
		].join('')
	});
}

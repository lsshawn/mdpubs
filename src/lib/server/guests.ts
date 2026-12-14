/**
 * Note guests: share one private note with someone by email, Notion-style.
 *
 * Rows live in note_guests, keyed by email so the guest needs no account yet.
 * canReadPrivateNote (org.ts) is the read check. Only a note's author can add
 * or remove its guests; every helper here takes the owner's id and ignores
 * notes that aren't theirs.
 */
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { db } from '#lib/server/db/index.js';
import { note, noteGuest, user } from '#lib/server/db/schema.js';
import { sendMail } from '#lib/server/email.js';
import { later, siteOrigin } from '#lib/server/notify.js';
import { noteUrl } from '#lib/server/tokens.js';

const EMAIL_RE = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;

/** Split a pasted list ("a@x.com, b@y.com\nc@z.com") into clean, unique emails. */
export function parseEmails(raw: string): { emails: string[]; invalid: string[] } {
	const parts = raw
		.split(/[\s,;]+/)
		.map((p) => p.trim().toLowerCase())
		.filter(Boolean);
	const emails = [...new Set(parts.filter((p) => EMAIL_RE.test(p)))];
	const invalid = parts.filter((p) => !EMAIL_RE.test(p));
	return { emails, invalid };
}

/** The owner's live notes among these public ids. */
async function ownedNotes(ownerId: string, publicIds: string[]) {
	if (!publicIds.length) return [];
	return db
		.select({ id: note.id, publicId: note.publicId, title: note.title, orgId: note.orgId })
		.from(note)
		.where(
			and(eq(note.userId, ownerId), inArray(note.publicId, publicIds), isNull(note.deletedAt))
		);
}

/** Every live note the owner wrote, newest first: the page picker's list. */
export async function pickableNotes(ownerId: string) {
	return db
		.select({ publicId: note.publicId, title: note.title, isPrivate: note.isPrivate })
		.from(note)
		.where(and(eq(note.userId, ownerId), isNull(note.deletedAt)))
		.orderBy(desc(note.updatedAt));
}

export type GuestRow = {
	email: string;
	/** Their mdpubs name, once they have an account. */
	name: string | null;
	hasAccount: boolean;
	notes: { publicId: string; title: string; isPrivate: boolean }[];
};

/** All guests across the owner's notes, one row per email with the notes they can open. */
export async function guestsForOwner(ownerId: string): Promise<GuestRow[]> {
	const rows = await db
		.select({
			email: noteGuest.email,
			name: user.name,
			username: user.username,
			userId: user.id,
			publicId: note.publicId,
			title: note.title,
			isPrivate: note.isPrivate
		})
		.from(noteGuest)
		.innerJoin(note, eq(note.id, noteGuest.noteId))
		.leftJoin(user, eq(sql`lower(${user.email})`, noteGuest.email))
		.where(and(eq(note.userId, ownerId), isNull(note.deletedAt)))
		.orderBy(noteGuest.email, note.title);

	const byEmail = new Map<string, GuestRow>();
	for (const r of rows) {
		let g = byEmail.get(r.email);
		if (!g) {
			g = {
				email: r.email,
				name: r.name || r.username || null,
				hasAccount: !!r.userId,
				notes: []
			};
			byEmail.set(r.email, g);
		}
		g.notes.push({ publicId: r.publicId, title: r.title, isPrivate: !!r.isPrivate });
	}
	return [...byEmail.values()];
}

/** Guests of one note, for its share dialog. */
export async function guestsForNote(noteId: number) {
	const rows = await db
		.select({ email: noteGuest.email, name: user.name, username: user.username })
		.from(noteGuest)
		.leftJoin(user, eq(sql`lower(${user.email})`, noteGuest.email))
		.where(eq(noteGuest.noteId, noteId))
		.orderBy(noteGuest.createdAt);
	return rows.map((r) => ({ email: r.email, name: r.name || r.username || null }));
}

/** Notes other people shared with this user as a guest. */
export async function sharedWithUser(email: string) {
	return db
		.select({
			publicId: note.publicId,
			title: note.title,
			ownerName: user.name,
			ownerUsername: user.username
		})
		.from(noteGuest)
		.innerJoin(note, eq(note.id, noteGuest.noteId))
		.innerJoin(user, eq(user.id, note.userId))
		.where(and(eq(noteGuest.email, email.toLowerCase()), isNull(note.deletedAt)))
		.orderBy(desc(noteGuest.createdAt));
}

/**
 * Give every email access to every note (the owner's only). Emails each guest
 * once, listing only the notes that are new to them. Returns how many
 * (guest, note) pairs were new.
 */
export async function addGuests(
	owner: { id: string; email: string; name: string | null; username: string | null },
	publicIds: string[],
	emails: string[]
): Promise<number> {
	const notes = await ownedNotes(owner.id, publicIds);
	const self = owner.email.toLowerCase();
	const guests = emails.filter((e) => e !== self);
	if (!notes.length || !guests.length) return 0;

	const inserted = await db
		.insert(noteGuest)
		.values(
			notes.flatMap((n) =>
				guests.map((email) => ({ noteId: n.id, email, invitedByUserId: owner.id }))
			)
		)
		.onConflictDoNothing()
		.returning({ noteId: noteGuest.noteId, email: noteGuest.email });

	const byId = new Map(notes.map((n) => [n.id, n]));
	const perGuest = new Map<string, typeof notes>();
	for (const r of inserted) {
		const n = byId.get(r.noteId);
		if (!n) continue;
		perGuest.set(r.email, [...(perGuest.get(r.email) ?? []), n]);
	}
	const from = (owner.name || owner.username || owner.email).replace(/[\r\n]+/g, ' ');
	for (const [email, list] of perGuest) {
		later(inviteEmail(email, from, list), 'Guest invite email');
	}
	return inserted.length;
}

/** Take these emails off these notes (the owner's only). */
export async function removeGuests(
	ownerId: string,
	publicIds: string[],
	emails: string[]
): Promise<void> {
	const notes = await ownedNotes(ownerId, publicIds);
	if (!notes.length || !emails.length) return;
	await db.delete(noteGuest).where(
		and(
			inArray(
				noteGuest.noteId,
				notes.map((n) => n.id)
			),
			inArray(noteGuest.email, emails)
		)
	);
}

/** Take these emails off every note the owner wrote. */
export async function removeGuestsEverywhere(ownerId: string, emails: string[]): Promise<void> {
	if (!emails.length) return;
	const mine = db.select({ id: note.id }).from(note).where(eq(note.userId, ownerId));
	await db
		.delete(noteGuest)
		.where(and(inArray(noteGuest.noteId, mine), inArray(noteGuest.email, emails)));
}

const esc = (s: string) =>
	s.replace(
		/[&<>"']/g,
		(ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!
	);

async function inviteEmail(
	to: string,
	from: string,
	notes: { publicId: string; title: string; orgId: string | null }[]
) {
	const site = siteOrigin();
	const links = await Promise.all(
		notes.map(async (n) => ({ title: n.title || 'Untitled', url: await noteUrl(n, site) }))
	);
	const subject =
		links.length === 1
			? `${from} shared “${links[0].title}” with you`
			: `${from} shared ${links.length} documents with you`;
	const text = [
		`${from} gave you access to:`,
		'',
		...links.map((l) => `${l.title}\n${l.url}\n`),
		`Log in with ${to} to open ${links.length === 1 ? 'it' : 'them'}.`
	].join('\n');
	const html = [
		`<div style="font-family:system-ui,sans-serif;font-size:15px;line-height:1.5;color:#1f2328">`,
		`<p>${esc(from)} gave you access to:</p><ul>`,
		...links.map((l) => `<li><a href="${esc(l.url)}">${esc(l.title)}</a></li>`),
		`</ul><p style="color:#656d76;font-size:13px">Log in with ${esc(to)} to open ${links.length === 1 ? 'it' : 'them'}.</p></div>`
	].join('');
	return sendMail({ to, subject, text, html });
}

/**
 * Note guests: share one private note with someone by email, Notion-style.
 *
 * Where the list lives: the note's `mdpubs-guests` frontmatter
 * (src/lib/helpers/guest-frontmatter.ts). note_guests is its index, rebuilt on
 * every save (guest-sync.ts), and is what canReadPrivateNote checks. So every
 * change here is a frontmatter edit saved through NoteService.
 *
 * Who may change a note's guests: the people who manage it (canManageNote),
 * i.e. its author or an owner/admin of its company.
 */
import { and, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { env } from 'cloudflare:workers';
import { db } from '#lib/server/db/index.js';
import { note, noteGuest, orgMember, user } from '#lib/server/db/schema.js';
import { NoteService } from '#lib/server/api/services/note.js';
import { canManageNote } from '#lib/server/org.js';
import {
	guestsFromContent,
	hashEmail,
	isEmail,
	setGuestsInContent
} from '#lib/helpers/guest-frontmatter.js';

const noteService = new NoteService();

/** Split a pasted list ("a@x.com, b@y.com\nc@z.com") into clean, unique emails. */
export function parseEmails(raw: string): { emails: string[]; invalid: string[] } {
	const parts = raw
		.split(/[\s,;]+/)
		.map((p) => p.trim().toLowerCase())
		.filter(Boolean);
	return {
		emails: [...new Set(parts.filter(isEmail))],
		invalid: parts.filter((p) => !isEmail(p))
	};
}

/** SQL filter: live notes this user manages (author, or owner/admin of the note's company). */
function managedBy(userId: string) {
	const adminOrgs = db
		.select({ id: orgMember.orgId })
		.from(orgMember)
		.where(and(eq(orgMember.userId, userId), inArray(orgMember.role, ['owner', 'admin'])));
	return and(isNull(note.deletedAt), or(eq(note.userId, userId), inArray(note.orgId, adminOrgs)));
}

/** Every note the user manages, newest first: the page picker's list. */
export async function pickableNotes(userId: string) {
	return db
		.select({ publicId: note.publicId, title: note.title, isPrivate: note.isPrivate })
		.from(note)
		.where(managedBy(userId))
		.orderBy(desc(note.updatedAt));
}

export type GuestRow = {
	email: string;
	/** Their mdpubs name, once they have an account. */
	name: string | null;
	hasAccount: boolean;
	notes: { publicId: string; title: string; isPrivate: boolean }[];
};

/** All guests across the notes the user manages, one row per email. */
export async function guestsForOwner(userId: string): Promise<GuestRow[]> {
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
		.where(managedBy(userId))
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

/** True if this user manages the note behind a public id. */
export async function managesNote(publicId: string, userId: string | undefined | null) {
	if (!userId) return false;
	const [n] = await db
		.select({ userId: note.userId, orgId: note.orgId })
		.from(note)
		.where(and(eq(note.publicId, publicId), isNull(note.deletedAt)))
		.limit(1);
	return !!n && (await canManageNote(n, userId));
}

/**
 * Change the guest list of each note (those the user manages), by rewriting
 * its `mdpubs-guests` frontmatter and saving as the author. The save syncs
 * note_guests and emails new guests. Returns notes that could not be saved
 * (signed-and-locked, say) with the reason.
 */
async function editGuests(
	userId: string,
	publicIds: string[],
	change: (current: string[]) => string[]
): Promise<{ failed: { title: string; error: string }[] }> {
	if (!publicIds.length) return { failed: [] };
	const notes = await db
		.select({
			id: note.id,
			title: note.title,
			content: note.content,
			authorDefaultOrg: user.defaultOrgId,
			userId: note.userId
		})
		.from(note)
		.innerJoin(user, eq(user.id, note.userId))
		.where(and(inArray(note.publicId, publicIds), managedBy(userId)));

	const failed: { title: string; error: string }[] = [];
	for (const n of notes) {
		const current = guestsFromContent(n.content) ?? [];
		const next = change(current);
		if (next.join() === current.join()) continue;
		try {
			// Saved as the author: updateNote is author-only, and the author's
			// default company keeps an untagged note where it is.
			await noteService.updateNote(
				env.BUCKET,
				n.id,
				n.userId,
				{ content: setGuestsInContent(n.content ?? '', next) },
				n.authorDefaultOrg
			);
		} catch (e) {
			failed.push({ title: n.title, error: e instanceof Error ? e.message : 'Save failed' });
		}
	}
	return { failed };
}

export function addGuests(userId: string, publicIds: string[], emails: string[]) {
	return editGuests(userId, publicIds, (cur) => [...new Set([...cur, ...emails])]);
}

export function removeGuests(userId: string, publicIds: string[], emails: string[]) {
	const drop = new Set([...emails, ...emails.map(hashEmail)]);
	return editGuests(userId, publicIds, (cur) => cur.filter((e) => !drop.has(e)));
}

/** Take these emails off every note the user manages that has them. */
export async function removeGuestsEverywhere(userId: string, emails: string[]) {
	if (!emails.length) return { failed: [] };
	const rows = await db
		.selectDistinct({ publicId: note.publicId })
		.from(noteGuest)
		.innerJoin(note, eq(note.id, noteGuest.noteId))
		.where(and(inArray(noteGuest.email, emails), managedBy(userId)));
	return removeGuests(
		userId,
		rows.map((r) => r.publicId),
		emails
	);
}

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
	mergeGuests,
	parseGuest,
	setGuestsInContent,
	splitGuestText,
	type Guest
} from '#lib/helpers/guest-frontmatter.js';

const noteService = new NoteService();

/**
 * Read guests from a form. `email` fields pair with `name` fields by position;
 * an email field may also hold a pasted list or `Name <email>` entries.
 * `emails` fields are bare addresses (guests already on a list).
 */
export function guestsFromForm(form: FormData): { guests: Guest[]; invalid: string[] } {
	const names = form.getAll('name').map(String);
	const guests: Guest[] = [];
	const invalid: string[] = [];
	const take = (raw: string, name?: string) => {
		const g = parseGuest(raw, name);
		if (g && !g.email.startsWith('sha256:')) guests.push(g);
		else invalid.push(raw);
	};
	form.getAll('email').forEach((v, i) => {
		const parts = splitGuestText(String(v));
		const name = names[i]?.trim() || undefined;
		if (parts.length === 1) take(parts[0], name);
		else parts.forEach((p) => take(p));
	});
	for (const v of form.getAll('emails')) splitGuestText(String(v)).forEach((p) => take(p));
	return { guests: mergeGuests(guests), invalid };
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
	/** The name the sharer gave, else their mdpubs name once they have an account. */
	name: string | null;
	hasAccount: boolean;
	notes: { publicId: string; title: string; isPrivate: boolean }[];
};

/** All guests across the notes the user manages, one row per email. */
export async function guestsForOwner(userId: string): Promise<GuestRow[]> {
	const rows = await db
		.select({
			email: noteGuest.email,
			guestName: noteGuest.name,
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
				name: r.guestName || r.name || r.username || null,
				hasAccount: !!r.userId,
				notes: []
			};
			byEmail.set(r.email, g);
		}
		if (!g.name && r.guestName) g.name = r.guestName;
		g.notes.push({ publicId: r.publicId, title: r.title, isPrivate: !!r.isPrivate });
	}
	return [...byEmail.values()];
}

/**
 * Everyone already a guest on a note this user manages (their own notes and
 * every note of a company they own or admin): the invite form's suggestions.
 */
export async function knownGuests(userId: string): Promise<Guest[]> {
	const rows = await db
		.selectDistinct({ email: noteGuest.email, guestName: noteGuest.name, name: user.name })
		.from(noteGuest)
		.innerJoin(note, eq(note.id, noteGuest.noteId))
		.leftJoin(user, eq(sql`lower(${user.email})`, noteGuest.email))
		.where(managedBy(userId))
		.orderBy(noteGuest.email);
	const out = new Map<string, Guest>();
	for (const r of rows) {
		const name = r.guestName || out.get(r.email)?.name || r.name || null;
		out.set(r.email, { email: r.email, name });
	}
	return [...out.values()];
}

/** Guests of one note, for its share dialog. */
export async function guestsForNote(noteId: number) {
	const rows = await db
		.select({
			email: noteGuest.email,
			guestName: noteGuest.name,
			name: user.name,
			username: user.username
		})
		.from(noteGuest)
		.leftJoin(user, eq(sql`lower(${user.email})`, noteGuest.email))
		.where(eq(noteGuest.noteId, noteId))
		.orderBy(noteGuest.createdAt);
	return rows.map((r) => ({ email: r.email, name: r.guestName || r.name || r.username || null }));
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
	change: (current: Guest[]) => Guest[],
	notify = true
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
		if (JSON.stringify(next) === JSON.stringify(current)) continue;
		try {
			// Saved as the author: updateNote is author-only, and the author's
			// default company keeps an untagged note where it is.
			await noteService.updateNote(
				env.BUCKET,
				n.id,
				n.userId,
				{ content: setGuestsInContent(n.content ?? '', next) },
				n.authorDefaultOrg,
				{ notifyGuests: notify }
			);
		} catch (e) {
			failed.push({ title: n.title, error: e instanceof Error ? e.message : 'Save failed' });
		}
	}
	return { failed };
}

/** Add guests (or rename ones already there). notify: false skips the invite email. */
export function addGuests(userId: string, publicIds: string[], guests: Guest[], notify = true) {
	return editGuests(userId, publicIds, (cur) => mergeGuests(cur, guests), notify);
}

export function removeGuests(userId: string, publicIds: string[], emails: string[]) {
	const drop = new Set([...emails, ...emails.map(hashEmail)]);
	return editGuests(userId, publicIds, (cur) => cur.filter((g) => !drop.has(g.email)));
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

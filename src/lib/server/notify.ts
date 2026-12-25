/**
 * Comment emails.
 *
 * Who: you follow a thread you write in or are @mentioned in; the note's owner
 * follows every thread on their notes. Guests follow only if they left an email.
 *
 * When:
 *   - an @mention goes out at once;
 *   - replies wait until the thread has been quiet for REPLY_QUIET_MS, then go
 *     out as one email;
 *   - an address gets at most HOUR_CAP emails an hour (mentions excepted) and
 *     DAY_CAP a day. What is held back goes out together once there is room.
 *
 * Each address picks a level (notify_prefs): all | daily | mentions | off.
 * "daily" holds replies until DIGEST_HOUR_UTC. Every email links to a page,
 * keyed by the address's token, to change that or mute one thread.
 *
 * queueCommentNotifications runs when a comment is posted. flushNotifications
 * runs from the cron (src/worker.ts → /api/internal/notify) and straight after
 * a mention.
 */
import { and, desc, eq, gt, inArray, isNull, like, lt, lte, or, sql } from 'drizzle-orm';
import { env, waitUntil } from 'cloudflare:workers';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { LIVE_SECRET } from '$app/env/private';
import { db } from '#lib/server/db/index.js';
import {
	commentFollow,
	note as noteTable,
	noteComment,
	noteGuest,
	notifyOutbox,
	notifyPref,
	organization,
	user as userTable,
	type Note,
	type NoteComment,
	type NotifyOutbox,
	type NotifyPref
} from '#lib/server/db/schema.js';
import { config } from '#lib/config.js';
import { sendMail } from '#lib/server/email.js';
import { canEditNote, canReadPrivateNote } from '#lib/server/org.js';
import { quotesInternal } from '#lib/helpers/internal.js';
import { noteUrl } from '#lib/server/tokens.js';
import { publicName, savedName } from '#lib/server/public-name.js';
import { findMentions, nameFromEmail, type Person } from '#lib/helpers/mentions.js';

export const LEVELS = ['all', 'daily', 'mentions', 'off'] as const;
export type NotifyLevel = (typeof LEVELS)[number];

export const LEVEL_LABELS: Record<NotifyLevel, string> = {
	all: 'Replies and mentions',
	daily: 'Mentions now, one daily summary of replies, edits and what needs you',
	mentions: 'Mentions only',
	off: 'No emails'
};

const REPLY_QUIET_MS = 10 * 60 * 1000;
const HOUR_CAP = 4;
const DAY_CAP = 30;
/** 10:00 UTC: end of the working day in Asia, morning in Europe. */
const DIGEST_HOUR_UTC = 10;
const MAX_ATTEMPTS = 3;
/** Held rows older than this are dropped, not sent late. */
const STALE_MS = 3 * 24 * 60 * 60 * 1000;

export function isLevel(v: unknown): v is NotifyLevel {
	return typeof v === 'string' && (LEVELS as readonly string[]).includes(v);
}

/** Where the settings pages live: always our own domain. */
export function siteOrigin(): string {
	const d = config.domain || 'mdpubs.com';
	return d.startsWith('localhost') || d.startsWith('127.') ? `http://${d}` : `https://${d}`;
}

/** Run after the response. Never throws. */
export function later(work: Promise<unknown>, what: string): void {
	const p = work.catch((error) => console.error(`${what} failed:`, error));
	try {
		waitUntil(p);
	} catch {
		// No request context (vite dev): the promise still runs on its own.
	}
}

// --- settings ---------------------------------------------------------------

export async function prefFor(email: string): Promise<NotifyPref> {
	const e = email.toLowerCase();
	await db.insert(notifyPref).values({ email: e }).onConflictDoNothing();
	const [row] = await db.select().from(notifyPref).where(eq(notifyPref.email, e)).limit(1);
	return row;
}

export async function prefByToken(token: string): Promise<NotifyPref | null> {
	if (!token || token.length > 64) return null;
	const [row] = await db.select().from(notifyPref).where(eq(notifyPref.token, token)).limit(1);
	return row ?? null;
}

export async function setLevel(email: string, level: NotifyLevel): Promise<void> {
	const e = email.toLowerCase();
	await db
		.insert(notifyPref)
		.values({ email: e, level })
		.onConflictDoUpdate({ target: notifyPref.email, set: { level, updatedAt: new Date() } });
	if (level === 'off') {
		await db
			.update(notifyOutbox)
			.set({ skipped: true, sentAt: new Date() })
			.where(and(eq(notifyOutbox.email, e), isNull(notifyOutbox.sentAt)));
	}
}

/** Stop (or restart) emails about one thread for one address. */
export async function muteThread(email: string, threadId: string, muted: boolean): Promise<void> {
	const e = email.toLowerCase();
	await db
		.update(commentFollow)
		.set({ mutedAt: muted ? new Date() : null })
		.where(and(eq(commentFollow.email, e), eq(commentFollow.threadId, threadId)));
	if (muted) {
		await db
			.update(notifyOutbox)
			.set({ skipped: true, sentAt: new Date() })
			.where(
				and(
					eq(notifyOutbox.email, e),
					eq(notifyOutbox.threadId, threadId),
					eq(notifyOutbox.kind, 'reply'),
					isNull(notifyOutbox.sentAt)
				)
			);
	}
}

/** The thread an address follows, with the note's title, for the settings page. */
export async function followedThread(email: string, threadId: string) {
	const [row] = await db
		.select({ mutedAt: commentFollow.mutedAt, title: noteTable.title })
		.from(commentFollow)
		.innerJoin(noteTable, eq(noteTable.id, commentFollow.noteId))
		.where(and(eq(commentFollow.email, email.toLowerCase()), eq(commentFollow.threadId, threadId)))
		.limit(1);
	return row ?? null;
}

// --- mentions ---------------------------------------------------------------

export type Mentionable = {
	name: string;
	email: string | null;
	/** The name was made from their address, because nobody gave one. */
	fromAddress?: boolean;
};

/**
 * People who can be @mentioned on a note: its owner, its guests and everyone
 * who has commented. Only those with an email can be told about it. When two share a
 * name, one with an email wins, then the later one.
 */
export async function mentionable(note: Note): Promise<Mentionable[]> {
	const byName = new Map<string, Mentionable>();
	const [owner] = await db
		.select({
			id: userTable.id,
			name: userTable.name,
			username: userTable.username,
			email: userTable.email
		})
		.from(userTable)
		.where(eq(userTable.id, note.userId))
		.limit(1);
	if (owner) {
		const name = publicName(owner);
		byName.set(name.toLowerCase(), { name, email: owner.email.toLowerCase() });
	}
	const rows = await db
		.select({
			name: noteComment.authorName,
			email: noteComment.authorEmail,
			account: {
				id: userTable.id,
				name: userTable.name,
				username: userTable.username,
				email: userTable.email
			}
		})
		.from(noteComment)
		.leftJoin(userTable, eq(userTable.id, noteComment.userId))
		.where(and(eq(noteComment.noteId, note.id), isNull(noteComment.deletedAt)))
		.orderBy(noteComment.createdAt);
	// Guests go in before commenters, so a guest who has commented keeps their own name.
	const guests = await db
		.select({ name: noteGuest.name, email: noteGuest.email })
		.from(noteGuest)
		.where(eq(noteGuest.noteId, note.id))
		.orderBy(noteGuest.createdAt);
	for (const g of guests) {
		// No name on file: show one made from the address, never the address itself.
		const base = (g.name || nameFromEmail(g.email)).slice(0, 60);
		let name = base;
		for (let n = 2; byName.has(name.toLowerCase()); n++) name = `${base} ${n}`;
		byName.set(name.toLowerCase(), { name, email: g.email, fromAddress: !g.name });
	}
	for (const r of rows) {
		const name = savedName(r.name, r.account);
		const key = name.toLowerCase();
		if (r.email) byName.set(key, { name, email: r.email.toLowerCase() });
		else if (!byName.has(key)) byName.set(key, { name, email: null });
	}
	return [...byName.values()];
}

// --- queueing ---------------------------------------------------------------

function nextDigest(now: Date): Date {
	const d = new Date(now);
	d.setUTCHours(DIGEST_HOUR_UTC, 0, 0, 0);
	if (d <= now) d.setUTCDate(d.getUTCDate() + 1);
	return d;
}

async function follow(noteId: number, threadId: string, email: string, refollow: boolean) {
	const q = db.insert(commentFollow).values({ noteId, threadId, email });
	await (refollow
		? q.onConflictDoUpdate({
				target: [commentFollow.threadId, commentFollow.email],
				set: { mutedAt: null }
			})
		: q.onConflictDoNothing());
}

/** Emails of everyone a comment body tags by `@Name`, minus the author. */
export function taggedEmails(
	body: string,
	people: Mentionable[],
	authorEmail: string | null
): string[] {
	const reachable = people.filter((p): p is Person => !!p.email);
	return [...new Set(findMentions(body, reachable).map((p) => p.email))].filter(
		(e) => e !== authorEmail
	);
}

/** Work out who hears about a new comment, and when. */
export async function queueCommentNotifications(note: Note, c: NoteComment): Promise<void> {
	const threadId = c.parentId ?? c.id;
	const author = c.authorEmail?.toLowerCase() ?? null;
	const now = new Date();

	const people = await mentionable(note);
	const [owner] = await db
		.select({ email: userTable.email })
		.from(userTable)
		.where(eq(userTable.id, note.userId))
		.limit(1);

	// Writing in a thread follows it again, even after muting it.
	if (author) await follow(note.id, threadId, author, true);
	if (owner) await follow(note.id, threadId, owner.email.toLowerCase(), false);

	const mentioned = taggedEmails(c.body, people, author);
	for (const e of mentioned) await follow(note.id, threadId, e, false);

	const followers = await db
		.select({ email: commentFollow.email })
		.from(commentFollow)
		.where(and(eq(commentFollow.threadId, threadId), isNull(commentFollow.mutedAt)));
	const repliesTo = followers
		.map((f) => f.email)
		.filter((e) => e !== author && !mentioned.includes(e));

	let everyone = [...mentioned, ...repliesTo];
	// A thread on an internal section's text only ever emails the company.
	const [root] = c.parentId
		? await db
				.select({ anchor: noteComment.anchor })
				.from(noteComment)
				.where(eq(noteComment.id, c.parentId))
				.limit(1)
		: [c];
	const rootAnchor = root?.anchor as { quote?: string; text?: string } | null;
	if (quotesInternal(note.content, rootAnchor?.quote || rootAnchor?.text)) {
		const users = everyone.length
			? await db
					.select({ id: userTable.id, email: userTable.email })
					.from(userTable)
					.where(inArray(userTable.email, everyone))
			: [];
		const inside = new Set<string>();
		for (const u of users) if (await canEditNote(note, u.id)) inside.add(u.email.toLowerCase());
		everyone = everyone.filter((e) => inside.has(e));
		for (let i = mentioned.length - 1; i >= 0; i--)
			if (!inside.has(mentioned[i])) mentioned.splice(i, 1);
		for (let i = repliesTo.length - 1; i >= 0; i--)
			if (!inside.has(repliesTo[i])) repliesTo.splice(i, 1);
	}
	if (!everyone.length) return;
	const prefs = await db.select().from(notifyPref).where(inArray(notifyPref.email, everyone));
	const levelOf = (e: string): NotifyLevel => {
		const l = prefs.find((p) => p.email === e)?.level;
		return isLevel(l) ? l : 'all';
	};

	const rows: (typeof notifyOutbox.$inferInsert)[] = [];
	const base = { noteId: note.id, threadId, commentId: c.id };
	for (const email of mentioned) {
		if (levelOf(email) !== 'off') rows.push({ ...base, email, kind: 'mention', sendAfter: now });
	}
	const quietUntil = new Date(now.getTime() + REPLY_QUIET_MS);
	for (const email of repliesTo) {
		const level = levelOf(email);
		if (level === 'off' || level === 'mentions') continue;
		const sendAfter = level === 'daily' ? nextDigest(now) : quietUntil;
		rows.push({ ...base, email, kind: 'reply', sendAfter });
		if (level === 'all') {
			// The thread is still busy: wait for it to go quiet again.
			await db
				.update(notifyOutbox)
				.set({ sendAfter: quietUntil })
				.where(
					and(
						eq(notifyOutbox.email, email),
						eq(notifyOutbox.threadId, threadId),
						eq(notifyOutbox.kind, 'reply'),
						isNull(notifyOutbox.sentAt)
					)
				);
		}
	}
	if (!rows.length) return;
	await db.insert(notifyOutbox).values(rows);
	// Make sure each recipient has a token for their links.
	for (const e of new Set(rows.map((r) => r.email))) {
		await db.insert(notifyPref).values({ email: e }).onConflictDoNothing();
	}
	if (rows.some((r) => r.kind === 'mention')) await flushNotifications();
}

// --- reply by email ---------------------------------------------------------

/**
 * Where a comment email's Reply goes: `r.<thread>.<sig>@<REPLY_DOMAIN>`. The
 * signature covers the thread and the recipient, so it only works as a reply
 * from that person's own address. Null until REPLY_DOMAIN is set.
 */
function replySig(threadId: string, email: string): string {
	return createHmac('sha256', LIVE_SECRET)
		.update(`reply:${threadId.toLowerCase()}:${email.toLowerCase()}`)
		.digest('hex')
		.slice(0, 16);
}

export function replyAddress(threadId: string, email: string): string | null {
	const domain = env.REPLY_DOMAIN;
	if (!domain || !LIVE_SECRET) return null;
	return `r.${threadId}.${replySig(threadId, email)}@${domain}`;
}

/**
 * The thread an inbound address names (lowercased, since mail systems may
 * lowercase the address), if `sender` is who it was made for. The signature is
 * lowercase hex and signs the lowercased id, so a lowercased address still checks.
 */
export function threadFromReplyAddress(address: string, sender: string): string | null {
	const m = /^r\.([A-Za-z0-9_-]{10,40})\.([A-Fa-f0-9]{16})@/i.exec(address.trim());
	if (!m || !LIVE_SECRET) return null;
	const want = Buffer.from(replySig(m[1], sender));
	const got = Buffer.from(m[2].toLowerCase());
	return want.length === got.length && timingSafeEqual(want, got) ? m[1].toLowerCase() : null;
}

// --- assigned threads -------------------------------------------------------

export type Assigned = {
	id: string;
	publicId: string;
	orgId: string | null;
	title: string;
	/** The text the thread is on, or the start of the comment. */
	about: string;
	by: string;
	createdAt: Date;
};

/**
 * Open threads that need this address: it is in the first comment's
 * `assignees`. Given `userId`, a private note must be one that user may read;
 * without it (the email digest) the address must be a guest or the owner.
 */
export async function assignedTo(email: string, userId?: string | null): Promise<Assigned[]> {
	const e = email.toLowerCase();
	const rows = await db
		.select({
			id: noteComment.id,
			assignees: noteComment.assignees,
			body: noteComment.body,
			anchor: noteComment.anchor,
			by: noteComment.authorName,
			createdAt: noteComment.createdAt,
			noteId: noteTable.id,
			publicId: noteTable.publicId,
			title: noteTable.title,
			isPrivate: noteTable.isPrivate,
			ownerId: noteTable.userId,
			orgId: noteTable.orgId
		})
		.from(noteComment)
		.innerJoin(noteTable, eq(noteTable.id, noteComment.noteId))
		.where(
			and(
				isNull(noteComment.parentId),
				isNull(noteComment.resolvedAt),
				isNull(noteComment.deletedAt),
				isNull(noteTable.deletedAt),
				like(noteComment.assignees, `%"${e}"%`)
			)
		)
		.orderBy(desc(noteComment.createdAt))
		.limit(50);
	const mine = rows.filter((r) => r.assignees?.includes(e));
	if (!mine.length) return [];

	const guestOf = new Set(
		(
			await db
				.select({ noteId: noteGuest.noteId })
				.from(noteGuest)
				.where(
					and(
						eq(noteGuest.email, e),
						inArray(
							noteGuest.noteId,
							mine.map((r) => r.noteId)
						)
					)
				)
		).map((g) => g.noteId)
	);
	const out: Assigned[] = [];
	for (const r of mine) {
		let ok = !r.isPrivate || guestOf.has(r.noteId);
		if (!ok && userId) {
			ok = await canReadPrivateNote({ id: r.noteId, userId: r.ownerId, orgId: r.orgId }, userId);
		}
		if (!ok) continue;
		const a = r.anchor as { quote?: string; text?: string } | null;
		out.push({
			id: r.id,
			publicId: r.publicId,
			orgId: r.orgId,
			title: r.title || 'Untitled',
			about: cut((a?.quote || a?.text || r.body).trim(), 120),
			by: r.by,
			createdAt: r.createdAt
		});
	}
	return out;
}

// --- sending ----------------------------------------------------------------

async function sentSince(email: string, since: Date): Promise<number> {
	const [{ n }] = await db
		.select({ n: sql<number>`count(distinct ${notifyOutbox.sentAt})` })
		.from(notifyOutbox)
		.where(
			and(
				eq(notifyOutbox.email, email),
				eq(notifyOutbox.skipped, false),
				gt(notifyOutbox.sentAt, since)
			)
		);
	return Number(n) || 0;
}

async function skip(ids: number[]): Promise<void> {
	if (ids.length) {
		await db
			.update(notifyOutbox)
			.set({ skipped: true, sentAt: new Date() })
			.where(inArray(notifyOutbox.id, ids));
	}
}

/** Send every email that is due. Safe to run twice at once: rows are claimed first. */
export async function flushNotifications(): Promise<{ sent: number }> {
	const now = new Date();
	const due = await db
		.select()
		.from(notifyOutbox)
		.where(and(isNull(notifyOutbox.sentAt), lte(notifyOutbox.sendAfter, now)))
		.orderBy(notifyOutbox.id)
		.limit(500);
	if (!due.length) return { sent: 0 };

	const stale = due.filter((r) => now.getTime() - r.createdAt.getTime() > STALE_MS);
	await skip(stale.map((r) => r.id));

	const byEmail = new Map<string, NotifyOutbox[]>();
	for (const r of due) {
		if (stale.includes(r)) continue;
		byEmail.set(r.email, [...(byEmail.get(r.email) ?? []), r]);
	}
	const prefs = byEmail.size
		? await db
				.select()
				.from(notifyPref)
				.where(inArray(notifyPref.email, [...byEmail.keys()]))
		: [];

	let sent = 0;
	for (const [email, all] of byEmail) {
		const pref = prefs.find((p) => p.email === email);
		const level: NotifyLevel = isLevel(pref?.level) ? pref.level : 'all';
		let rows = all;
		if (level === 'off') {
			await skip(rows.map((r) => r.id));
			continue;
		}
		if (level === 'mentions') {
			await skip(rows.filter((r) => r.kind === 'reply').map((r) => r.id));
			rows = rows.filter((r) => r.kind === 'mention');
		}
		if (!rows.length || !pref) continue;

		let today = await sentSince(email, new Date(now.getTime() - 24 * 3600 * 1000));
		let hour = await sentSince(email, new Date(now.getTime() - 3600 * 1000));

		const byNote = new Map<number, NotifyOutbox[]>();
		for (const r of rows) byNote.set(r.noteId, [...(byNote.get(r.noteId) ?? []), r]);
		for (const [noteId, ready] of byNote) {
			const hasMention = ready.some((r) => r.kind === 'mention');
			// Over the cap: leave the rows waiting; they go out together later.
			if (today >= DAY_CAP || (hour >= HOUR_CAP && !hasMention)) continue;
			// A mention goes now: take this note's waiting replies along, so
			// they don't come again as a second email a few minutes later.
			const group = hasMention
				? [
						...ready,
						...(await db
							.select()
							.from(notifyOutbox)
							.where(
								and(
									eq(notifyOutbox.email, email),
									eq(notifyOutbox.noteId, noteId),
									isNull(notifyOutbox.sentAt),
									gt(notifyOutbox.sendAfter, now)
								)
							))
					]
				: ready;

			const claimed = await db
				.update(notifyOutbox)
				.set({ sentAt: now })
				.where(
					and(
						inArray(
							notifyOutbox.id,
							group.map((r) => r.id)
						),
						isNull(notifyOutbox.sentAt)
					)
				)
				.returning({ id: notifyOutbox.id });
			const mine = group.filter((r) => claimed.some((c) => c.id === r.id));
			if (!mine.length) continue;

			try {
				const ok = await sendOne(email, pref.token, noteId, mine, level);
				if (ok) {
					sent++;
					today++;
					hour++;
				} else {
					await skip(mine.map((r) => r.id));
				}
			} catch (error) {
				console.error('Comment email failed:', error);
				for (const r of mine) {
					const attempts = r.attempts + 1;
					await db
						.update(notifyOutbox)
						.set(
							attempts >= MAX_ATTEMPTS
								? { attempts, skipped: true }
								: { attempts, sentAt: null, sendAfter: new Date(now.getTime() + REPLY_QUIET_MS) }
						)
						.where(eq(notifyOutbox.id, r.id));
				}
			}
		}
	}

	// Keep a month of history for the caps and for debugging.
	await db
		.delete(notifyOutbox)
		.where(lte(notifyOutbox.createdAt, new Date(now.getTime() - 30 * 24 * 3600 * 1000)));
	return { sent };
}

// --- daily summary ----------------------------------------------------------

/**
 * Once a day, at DIGEST_HOUR_UTC, an address on the "daily" level gets one email
 * across every document: notes shared with it that were edited, new top-level
 * comments there (threads it already follows reach it as replies, so they are
 * left out) and the threads assigned to it that are still open. Nothing to say,
 * nothing sent. Runs from the same cron as flushNotifications.
 */
export async function sendDigests(): Promise<{ digests: number }> {
	const now = new Date();
	const today = new Date(now);
	today.setUTCHours(DIGEST_HOUR_UTC, 0, 0, 0);
	if (now < today) return { digests: 0 };

	const due = await db
		.select()
		.from(notifyPref)
		.where(
			and(
				eq(notifyPref.level, 'daily'),
				or(isNull(notifyPref.lastDigestAt), lt(notifyPref.lastDigestAt, today))
			)
		)
		.limit(200);

	let digests = 0;
	for (const pref of due) {
		// Claim it first, so two cron runs at once send one email.
		const claimed = await db
			.update(notifyPref)
			.set({ lastDigestAt: now })
			.where(
				and(
					eq(notifyPref.email, pref.email),
					or(isNull(notifyPref.lastDigestAt), lt(notifyPref.lastDigestAt, today))
				)
			)
			.returning({ email: notifyPref.email });
		if (!claimed.length) continue;
		const floor = new Date(now.getTime() - 3 * 24 * 3600 * 1000);
		const since = pref.lastDigestAt && pref.lastDigestAt > floor ? pref.lastDigestAt : floor;
		try {
			if (await digestFor(pref, since)) digests++;
		} catch (error) {
			console.error('Daily summary failed:', error);
		}
	}
	return { digests };
}

async function digestFor(pref: NotifyPref, since: Date): Promise<boolean> {
	const e = pref.email;
	const shared = await db
		.select({
			id: noteTable.id,
			publicId: noteTable.publicId,
			orgId: noteTable.orgId,
			title: noteTable.title,
			updatedAt: noteTable.updatedAt
		})
		.from(noteGuest)
		.innerJoin(noteTable, eq(noteTable.id, noteGuest.noteId))
		.where(and(eq(noteGuest.email, e), isNull(noteTable.deletedAt)))
		.limit(200);

	const edited = shared.filter((n) => n.updatedAt && n.updatedAt > since).slice(0, 10);

	const commented: { n: (typeof shared)[number]; count: number; first: string }[] = [];
	if (shared.length) {
		const ids = shared.map((n) => n.id);
		const followed = new Set(
			(
				await db
					.select({ threadId: commentFollow.threadId })
					.from(commentFollow)
					.where(and(eq(commentFollow.email, e), inArray(commentFollow.noteId, ids)))
			).map((f) => f.threadId)
		);
		const fresh = await db
			.select()
			.from(noteComment)
			.where(
				and(
					inArray(noteComment.noteId, ids),
					gt(noteComment.createdAt, since),
					isNull(noteComment.deletedAt),
					or(isNull(noteComment.authorEmail), sql`lower(${noteComment.authorEmail}) != ${e}`)
				)
			)
			.orderBy(noteComment.createdAt)
			.limit(300);
		for (const n of shared) {
			const mine = fresh.filter((c) => c.noteId === n.id && !followed.has(c.parentId ?? c.id));
			if (mine.length) commented.push({ n, count: mine.length, first: mine[0].body });
		}
	}

	const needs = (await assignedTo(e)).slice(0, 10);
	if (!edited.length && !commented.length && !needs.length) return false;

	const site = siteOrigin();
	const manage = `${site}/notifications/${pref.token}`;
	const unsubscribe = `${site}/api/notifications/unsubscribe?t=${encodeURIComponent(pref.token)}`;
	const bits = [
		needs.length ? `${needs.length} ${needs.length === 1 ? 'thing needs' : 'things need'} you` : '',
		commented.length
			? `${commented.reduce((a, c) => a + c.count, 0)} new ${commented.reduce((a, c) => a + c.count, 0) === 1 ? 'comment' : 'comments'}`
			: '',
		edited.length ? `${edited.length} ${edited.length === 1 ? 'edit' : 'edits'}` : ''
	].filter(Boolean);
	const subject = `Your daily summary: ${bits.join(', ')}`;

	const text: string[] = [subject, ''];
	const html: string[] = [
		`<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;max-width:560px;color:#1f2328;font-size:15px;line-height:1.5">`
	];
	const section = (title: string) => {
		text.push(title.toUpperCase());
		html.push(`<p style="margin:20px 0 8px;font-weight:600">${esc(title)}</p>`);
	};
	const item = (label: string, detail: string, link: string) => {
		text.push(`- ${label}${detail ? `: ${detail}` : ''}`, `  ${link}`);
		html.push(
			`<p style="margin:0 0 10px"><a href="${esc(link)}" style="color:#1f2328;font-weight:500">${esc(label)}</a>`,
			detail ? `<br><span style="color:#656d76;font-size:14px">${esc(detail)}</span>` : '',
			`</p>`
		);
	};

	if (needs.length) {
		section('Needs you');
		for (const t of needs) {
			const link = `${await noteUrl(t, site)}#comment-${t.id}`;
			item(t.title, `${t.by}: ${t.about}`, link);
		}
		text.push('');
	}
	if (commented.length) {
		section('New comments');
		for (const c of commented) {
			item(
				c.n.title || 'Untitled',
				`${c.count} new, starting “${cut(c.first, 100)}”`,
				await noteUrl(c.n, site)
			);
		}
		text.push('');
	}
	if (edited.length) {
		section('Edited');
		for (const n of edited) item(n.title || 'Untitled', '', await noteUrl(n, site));
		text.push('');
	}
	text.push(`Email settings: ${manage}`);
	html.push(
		`<p style="margin:24px 0 0;padding-top:12px;border-top:1px solid #d0d7de;color:#656d76;font-size:12px">`,
		`You get this because documents were shared with you or you were tagged.<br>`,
		`<a href="${esc(manage)}" style="color:#656d76">Email settings</a> · `,
		`<a href="${esc(manage)}?off=1" style="color:#656d76">Unsubscribe</a></p></div>`
	);

	return sendMail({
		to: e,
		subject,
		text: text.join('\n'),
		html: html.join(''),
		headers: {
			'List-Unsubscribe': `<${unsubscribe}>`,
			'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click'
		}
	});
}

// --- the email --------------------------------------------------------------

const esc = (s: string) =>
	s.replace(
		/[&<>"']/g,
		(ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!
	);
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
/** A display name can't break out of the From header. */
const headerSafe = (s: string) =>
	s
		.replace(/[\r\n"<>\\]/g, ' ')
		.trim()
		.slice(0, 60);

/** One email to one address about one note. False when there is nothing left to say. */
async function sendOne(
	email: string,
	token: string,
	noteId: number,
	rows: NotifyOutbox[],
	level: NotifyLevel
): Promise<boolean> {
	const [n] = await db.select().from(noteTable).where(eq(noteTable.id, noteId)).limit(1);
	if (!n || n.deletedAt) return false;

	const threadIds = [...new Set(rows.map((r) => r.threadId))];
	const comments = await db
		.select()
		.from(noteComment)
		.where(
			and(
				inArray(noteComment.id, [...new Set([...rows.map((r) => r.commentId), ...threadIds])]),
				isNull(noteComment.deletedAt)
			)
		);
	const byId = new Map(comments.map((c) => [c.id, c]));
	const wanted = new Set(rows.map((r) => r.commentId));

	const threads = threadIds
		.map((tid) => {
			const root = byId.get(tid);
			const items = comments
				.filter((c) => wanted.has(c.id) && (c.parentId ?? c.id) === tid)
				.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
			return { tid, root, items };
		})
		.filter((t) => t.root && t.items.length);
	if (!threads.length) return false;

	let brand = 'MdPubs';
	if (n.orgId) {
		const [org] = await db
			.select({
				name: organization.name,
				domain: organization.customDomain,
				status: organization.domainStatus
			})
			.from(organization)
			.where(eq(organization.id, n.orgId))
			.limit(1);
		if (org?.domain && org.status === 'active' && headerSafe(org.name)) {
			brand = `${headerSafe(org.name)} via MdPubs`;
		}
	}

	const site = siteOrigin();
	const url = await noteUrl(n, site);
	const manage = `${site}/notifications/${token}`;
	const unsubscribe = `${site}/api/notifications/unsubscribe?t=${encodeURIComponent(token)}`;
	const title = cut(n.title || 'Untitled', 80);

	const all = threads.flatMap((t) => t.items);
	const mention = rows.find((r) => r.kind === 'mention');
	const mentionBy = mention ? byId.get(mention.commentId)?.authorName : null;
	const subject = mentionBy
		? `${mentionBy} mentioned you on “${title}”`
		: all.length === 1
			? `${all[0].authorName} ${all[0].parentId ? 'replied' : 'commented'} on “${title}”`
			: `${all.length} new comments on “${title}”`;

	const text: string[] = [subject, ''];
	const html: string[] = [
		`<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;max-width:560px;color:#1f2328;font-size:15px;line-height:1.5">`,
		`<p style="margin:0 0 20px;font-size:16px">${esc(subject)}</p>`
	];
	for (const t of threads) {
		const link = `${url}#comment-${t.items[t.items.length - 1].id}`;
		const anchor = t.root!.anchor as { quote?: string; text?: string } | null;
		const about = cut((anchor?.quote || anchor?.text || '').trim(), 160);
		if (about) {
			text.push(`On the text: "${about}"`, '');
			html.push(
				`<p style="margin:0 0 6px;color:#656d76;font-size:12px">On the text</p>`,
				`<p style="margin:0 0 14px;padding-left:10px;border-left:3px solid #d0d7de;color:#656d76;font-size:14px">${esc(about)}</p>`
			);
		}
		// The original comment always shows, so a reply is read against what it answers.
		const root = t.root!;
		if (!t.items.some((c) => c.id === root.id)) {
			const body = cut(root.body, 500);
			text.push(`ORIGINAL COMMENT by ${root.authorName}:`, `  ${body.replace(/\n/g, '\n  ')}`, '');
			html.push(
				`<div style="margin:0 0 14px;padding:10px 12px;border-radius:8px;background:#f6f8fa;border:1px solid #d0d7de">`,
				`<div style="margin:0 0 4px;color:#656d76;font-size:12px;text-transform:uppercase;letter-spacing:.04em">Original comment</div>`,
				`<strong>${esc(root.authorName)}</strong><br>${esc(body).replace(/\n/g, '<br>')}</div>`
			);
		}
		for (const c of t.items) {
			const body = cut(c.body, 800);
			const isReply = !!c.parentId;
			text.push(
				`${isReply ? 'NEW REPLY' : 'NEW COMMENT'} from ${c.authorName}:`,
				`  ${body.replace(/\n/g, '\n  ')}`,
				''
			);
			html.push(
				`<div style="margin:0 0 14px;${isReply ? 'margin-left:20px;' : ''}padding:10px 12px;border-radius:8px;background:#fff;border:1px solid #b6d4fe;border-left:4px solid #0969da">`,
				`<div style="margin:0 0 4px;color:#0969da;font-size:12px;text-transform:uppercase;letter-spacing:.04em">${isReply ? 'New reply' : 'New comment'}</div>`,
				`<strong>${esc(c.authorName)}</strong><br>${esc(body).replace(/\n/g, '<br>')}</div>`
			);
		}
		text.push(`Reply: ${link}`, '');
		html.push(
			`<p style="margin:0 0 24px"><a href="${esc(link)}" style="display:inline-block;padding:6px 14px;border-radius:999px;background:#1f2328;color:#fff;text-decoration:none;font-size:14px">Reply</a></p>`
		);
	}
	const muteLink =
		threads.length === 1 ? `${manage}?thread=${encodeURIComponent(threads[0].tid)}` : null;
	text.push(
		threads.length === 1 && replyAddress(threads[0].tid, email)
			? 'Reply to this email to add your reply to the thread.'
			: '',
		'You get this because you commented on, were mentioned in, or own this document.',
		muteLink ? `Stop emails for this thread: ${muteLink}` : '',
		level === 'all' ? `Too many emails? Get one summary a day instead: ${manage}` : '',
		`Email settings: ${manage}`
	);
	html.push(
		`<p style="margin:24px 0 0;padding-top:12px;border-top:1px solid #d0d7de;color:#656d76;font-size:12px">`,
		threads.length === 1 && replyAddress(threads[0].tid, email)
			? `Reply to this email to add your reply to the thread.<br>`
			: '',
		`You get this because you commented on, were mentioned in, or own this document.<br>`,
		level === 'all'
			? `Too many emails? <a href="${esc(manage)}" style="color:#656d76">Get one summary a day instead</a>.<br>`
			: '',
		muteLink
			? `<a href="${esc(muteLink)}" style="color:#656d76">Stop emails for this thread</a> · `
			: '',
		`<a href="${esc(manage)}" style="color:#656d76">Email settings</a> · `,
		`<a href="${esc(manage)}?off=1" style="color:#656d76">Unsubscribe</a></p></div>`
	);

	return sendMail({
		to: email,
		subject,
		fromName: brand,
		replyTo: threads.length === 1 ? (replyAddress(threads[0].tid, email) ?? undefined) : undefined,
		text: text.filter((l) => l !== null).join('\n'),
		html: html.join(''),
		headers: {
			'List-Unsubscribe': `<${unsubscribe}>`,
			'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click'
		}
	});
}

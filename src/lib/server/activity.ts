/**
 * What a person needs to catch up without opening the app: their tasks, what
 * changed lately, what links to a note, and their pinned and recent notes.
 * MCP (my_tasks, recent_changes) and the sidebar read the same functions.
 *
 * Scope: a person sees their own notes and every note of the companies they
 * belong to (company members can read its private notes).
 */
import { and, desc, eq, gte, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import { db } from '#lib/server/db/index.js';
import {
	note as noteTable,
	noteComment,
	noteLink,
	notePin,
	noteProp,
	noteSuggestion,
	noteVersion,
	orgMember,
	user as userTable
} from '#lib/server/db/schema.js';
import { assignedTo } from '#lib/server/notify.js';
import { isView } from '#lib/records.js';

type Who = { id: string; email: string; username?: string | null };

async function myOrgIds(userId: string): Promise<string[]> {
	const rows = await db
		.select({ orgId: orgMember.orgId })
		.from(orgMember)
		.where(eq(orgMember.userId, userId));
	return rows.map((r) => r.orgId);
}

/** Notes this person may read: their own, and their companies'. Narrowed to one company when given. */
export async function readableWhere(userId: string, orgId?: string | null): Promise<SQL> {
	const orgs = await myOrgIds(userId);
	if (orgId) return orgs.includes(orgId) ? eq(noteTable.orgId, orgId) : sql`0`;
	return or(eq(noteTable.userId, userId), orgs.length ? inArray(noteTable.orgId, orgs) : sql`0`)!;
}

// ------------------------------------------------------------------ tasks

const DONE = /^(done|closed|complete|completed|shipped|cancel+ed|won't do|wontfix|archived)$/i;
const ASSIGN_KEYS = ['assignee', 'assignees', 'assigned', 'owner', 'owners'];

export type Task =
	| {
			kind: 'card';
			id: string;
			title: string;
			status: string;
			due: string;
			fields: Record<string, string[]>;
			updatedAt: string;
	  }
	| {
			kind: 'comment';
			id: string;
			noteId: string;
			title: string;
			about: string;
			by: string;
			createdAt: string;
	  };

/**
 * Open work for this person: cards (notes) whose assignee field names them by
 * email or username, not in a done status, and comment threads assigned to them.
 */
export async function myTasks(
	who: Who,
	opts: { includeDone?: boolean; orgId?: string | null } = {}
) {
	const names = [
		who.email.toLowerCase(),
		who.username?.toLowerCase(),
		who.email.split('@')[0].toLowerCase()
	].filter((n): n is string => !!n);
	const hits = await db
		.select({ id: noteTable.id })
		.from(noteProp)
		.innerJoin(noteTable, eq(noteTable.id, noteProp.noteId))
		.where(
			and(
				isNull(noteTable.deletedAt),
				inArray(noteProp.key, ASSIGN_KEYS),
				inArray(noteProp.norm, [...new Set(names)]),
				await readableWhere(who.id, opts.orgId)
			)
		)
		.limit(500);
	const ids = [...new Set(hits.map((h) => h.id))];
	const cards: Task[] = [];
	if (ids.length) {
		const notes = await db
			.select({
				id: noteTable.id,
				publicId: noteTable.publicId,
				title: noteTable.title,
				updatedAt: noteTable.updatedAt
			})
			.from(noteTable)
			.where(inArray(noteTable.id, ids));
		const props = await db.select().from(noteProp).where(inArray(noteProp.noteId, ids));
		for (const n of notes) {
			const fields: Record<string, string[]> = {};
			for (const p of props) if (p.noteId === n.id) (fields[p.key] ??= []).push(p.value);
			const status = fields.status?.[0] ?? '';
			if (!opts.includeDone && DONE.test(status.trim())) continue;
			cards.push({
				kind: 'card',
				id: n.publicId,
				title: n.title,
				status,
				due: fields.due?.[0] ?? fields.deadline?.[0] ?? '',
				fields,
				updatedAt: (n.updatedAt ?? new Date(0)).toISOString()
			});
		}
		// Soonest due first, then most recently touched.
		cards.sort((a, b) =>
			a.kind === 'card' && b.kind === 'card'
				? (a.due || '9999').localeCompare(b.due || '9999') || b.updatedAt.localeCompare(a.updatedAt)
				: 0
		);
	}
	const comments: Task[] = (await assignedTo(who.email, who.id))
		.filter((c) => !opts.orgId || c.orgId === opts.orgId)
		.map((c) => ({
			kind: 'comment',
			id: c.id,
			noteId: c.publicId,
			title: c.title,
			about: c.about,
			by: c.by,
			createdAt: c.createdAt.toISOString()
		}));
	return { cards, comments };
}

// ------------------------------------------------------------------ inbox

export type InboxSuggestion = {
	id: string;
	noteId: string;
	title: string;
	reason: string;
	oldText: string;
	newText: string;
	createdAt: string;
};

/** Open suggested updates (linked values) on notes this person wrote. */
export async function mySuggestions(userId: string): Promise<InboxSuggestion[]> {
	const rows = await db
		.select({
			id: noteSuggestion.id,
			noteId: noteTable.publicId,
			title: noteTable.title,
			reason: noteSuggestion.reason,
			oldText: noteSuggestion.oldText,
			newText: noteSuggestion.newText,
			createdAt: noteSuggestion.createdAt
		})
		.from(noteSuggestion)
		.innerJoin(noteTable, eq(noteTable.id, noteSuggestion.noteId))
		.where(
			and(
				eq(noteSuggestion.status, 'open'),
				eq(noteTable.userId, userId),
				isNull(noteTable.deletedAt)
			)
		)
		.orderBy(desc(noteSuggestion.createdAt))
		.limit(100);
	return rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() }));
}

/**
 * Everything waiting for this person, in one place: suggested updates on
 * their notes, comment threads assigned to them, and open cards assigned to
 * them. The sidebar shows the count; the Inbox page shows the items.
 */
export async function inbox(who: Who) {
	const [{ cards, comments }, suggestions] = await Promise.all([
		myTasks(who),
		mySuggestions(who.id)
	]);
	return { suggestions, comments, cards };
}

export async function inboxCount(who: Who): Promise<number> {
	const i = await inbox(who);
	return i.suggestions.length + i.comments.length + i.cards.length;
}

// ------------------------------------------------------------------ changes

/** Lines added and removed between two texts, as sets: enough to say what changed. */
export function lineChanges(before: string, after: string) {
	const a = before
		.split('\n')
		.map((l) => l.trim())
		.filter(Boolean);
	const b = after
		.split('\n')
		.map((l) => l.trim())
		.filter(Boolean);
	const inA = new Set(a);
	const inB = new Set(b);
	return { added: b.filter((l) => !inA.has(l)), removed: a.filter((l) => !inB.has(l)) };
}

export type NoteChange = {
	id: string;
	title: string;
	created: boolean;
	saves: number;
	by: string[];
	lastAt: string;
	added: string[];
	removed: string[];
	addedCount: number;
	removedCount: number;
};

export type CommentChange = {
	noteId: string;
	title: string;
	by: string;
	body: string;
	reply: boolean;
	resolved: boolean;
	at: string;
};

/**
 * Everything that changed since `since`, for a standup: each note saved (who,
 * how often, which lines came and went) and each new comment.
 */
export async function recentChanges(
	who: Who,
	since: Date,
	opts: { orgId?: string | null; limit?: number } = {}
): Promise<{ notes: NoteChange[]; comments: CommentChange[] }> {
	const scope = await readableWhere(who.id, opts.orgId);
	const versions = await db
		.select({
			noteId: noteVersion.noteId,
			version: noteVersion.version,
			content: noteVersion.content,
			createdAt: noteVersion.createdAt,
			by: userTable.username,
			byEmail: userTable.email,
			publicId: noteTable.publicId,
			title: noteTable.title,
			current: noteTable.content
		})
		.from(noteVersion)
		.innerJoin(noteTable, eq(noteTable.id, noteVersion.noteId))
		.leftJoin(userTable, eq(userTable.id, noteVersion.userId))
		.where(and(isNull(noteTable.deletedAt), gte(noteVersion.createdAt, since), scope))
		.orderBy(desc(noteVersion.createdAt))
		.limit(2000);
	const byNote: Record<number, typeof versions> = {};
	for (const v of versions) (byNote[v.noteId] ??= []).push(v);
	const notes: NoteChange[] = [];
	for (const [noteId, vs] of Object.entries(byNote)) {
		const first = vs.reduce((m, v) => (v.version < m.version ? v : m));
		// What it looked like before this window: the version just before the first one in it.
		const [prior] =
			first.version > 1
				? await db
						.select({ content: noteVersion.content })
						.from(noteVersion)
						.where(
							and(
								eq(noteVersion.noteId, Number(noteId)),
								eq(noteVersion.version, first.version - 1)
							)
						)
						.limit(1)
				: [];
		const { added, removed } = lineChanges(
			prior?.content ?? '',
			vs[0].current ?? vs[0].content ?? ''
		);
		notes.push({
			id: vs[0].publicId,
			title: vs[0].title,
			created: first.version === 1,
			saves: vs.length,
			by: [...new Set(vs.map((v) => v.by || v.byEmail?.split('@')[0] || 'someone'))],
			lastAt: (vs[0].createdAt ?? new Date(0)).toISOString(),
			added: added.slice(0, 12),
			removed: removed.slice(0, 12),
			addedCount: added.length,
			removedCount: removed.length
		});
	}
	notes.sort((a, b) => b.lastAt.localeCompare(a.lastAt));

	const cs = await db
		.select({
			publicId: noteTable.publicId,
			title: noteTable.title,
			by: noteComment.authorName,
			body: noteComment.body,
			parentId: noteComment.parentId,
			resolvedAt: noteComment.resolvedAt,
			createdAt: noteComment.createdAt
		})
		.from(noteComment)
		.innerJoin(noteTable, eq(noteTable.id, noteComment.noteId))
		.where(
			and(
				isNull(noteComment.deletedAt),
				isNull(noteTable.deletedAt),
				gte(noteComment.createdAt, since),
				scope
			)
		)
		.orderBy(desc(noteComment.createdAt))
		.limit(200);
	return {
		notes: notes.slice(0, opts.limit ?? 100),
		comments: cs.map((c) => ({
			noteId: c.publicId,
			title: c.title,
			by: c.by,
			body: c.body.slice(0, 500),
			reply: !!c.parentId,
			resolved: !!c.resolvedAt,
			at: (c.createdAt ?? new Date(0)).toISOString()
		}))
	};
}

// ------------------------------------------------------------------ links, pins, recent

/** Notes that link here, that this person can read. */
export async function backlinks(publicId: string, userId: string) {
	return db
		.selectDistinct({ id: noteTable.publicId, title: noteTable.title })
		.from(noteLink)
		.innerJoin(noteTable, eq(noteTable.id, noteLink.fromNoteId))
		.where(
			and(
				eq(noteLink.toPublicId, publicId),
				isNull(noteTable.deletedAt),
				await readableWhere(userId)
			)
		)
		.orderBy(noteTable.title)
		.limit(100);
}

export type SideNote = { id: string; title: string; orgId: string | null; kind: 'board' | 'note' };

/**
 * The top of a note, enough for its frontmatter. The sidebar loads on every
 * page, so it never pulls whole notes. A note is a board only when its
 * frontmatter says so (isView); a page that merely shows `mdpubs-view:` in
 * its text, like the boards update, is a note.
 */
const head = sql<string | null>`substr(${noteTable.content}, 1, 4000)`;
const kindOf = (content: string | null) => (isView(content) ? 'board' : 'note') as SideNote['kind'];

/** Boards and tables this person can read, by title. */
export async function sidebarBoards(userId: string) {
	const rows = await db
		.select({
			id: noteTable.publicId,
			title: noteTable.title,
			orgId: noteTable.orgId,
			content: head
		})
		.from(noteTable)
		.where(
			and(
				isNull(noteTable.deletedAt),
				sql`${noteTable.content} like '%mdpubs-view:%'`,
				await readableWhere(userId)
			)
		)
		.orderBy(noteTable.title)
		.limit(100);
	return rows
		.filter((r) => isView(r.content))
		.slice(0, 30)
		.map((r) => ({ id: r.id, title: r.title, orgId: r.orgId }));
}

export async function pinnedNotes(userId: string): Promise<SideNote[]> {
	const rows = await db
		.select({
			id: noteTable.publicId,
			title: noteTable.title,
			orgId: noteTable.orgId,
			content: head
		})
		.from(notePin)
		.innerJoin(noteTable, eq(noteTable.id, notePin.noteId))
		.where(and(eq(notePin.userId, userId), isNull(noteTable.deletedAt)))
		.orderBy(notePin.createdAt)
		.limit(30);
	return rows.map(({ content, ...r }) => ({ ...r, kind: kindOf(content) }));
}

export async function setPinned(userId: string, publicId: string, pinned: boolean) {
	const [n] = await db
		.select({ id: noteTable.id, userId: noteTable.userId, orgId: noteTable.orgId })
		.from(noteTable)
		.where(
			and(
				eq(noteTable.publicId, publicId),
				isNull(noteTable.deletedAt),
				await readableWhere(userId)
			)
		)
		.limit(1);
	if (!n) return false;
	if (pinned) await db.insert(notePin).values({ userId, noteId: n.id }).onConflictDoNothing();
	else await db.delete(notePin).where(and(eq(notePin.userId, userId), eq(notePin.noteId, n.id)));
	return true;
}

/** The last notes this person saved, newest first. */
export async function recentlyEdited(userId: string, limit = 5): Promise<SideNote[]> {
	const rows = await db
		.select({
			id: noteTable.publicId,
			title: noteTable.title,
			orgId: noteTable.orgId,
			content: head,
			at: sql<number>`max(${noteVersion.createdAt})`
		})
		.from(noteVersion)
		.innerJoin(noteTable, eq(noteTable.id, noteVersion.noteId))
		.where(and(eq(noteVersion.userId, userId), isNull(noteTable.deletedAt)))
		.groupBy(noteTable.id)
		.orderBy(desc(sql`max(${noteVersion.createdAt})`))
		.limit(limit);
	return rows.map((r) => ({
		id: r.id,
		title: r.title,
		orgId: r.orgId,
		kind: kindOf(r.content)
	}));
}

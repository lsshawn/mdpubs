/**
 * Margin comments on a published markdown note.
 *
 * A note opts in through frontmatter:
 *
 *   mdpubs-comments: true      signed-in MdPubs users can comment
 *   mdpubs-comments: public    anyone can comment; guests give a name
 *   mdpubs-comments-email: optional | required | off   (guests only, default optional)
 *
 * Who can read a note can read its comments. The note's author, and an owner or
 * admin of its org, can resolve and delete any comment and see guest emails.
 */
import matter from 'gray-matter';
import { and, asc, desc, eq, gt, isNull, or, sql } from 'drizzle-orm';
import { db } from '#lib/server/db/index.js';
import {
	noteComment,
	noteCommentEdit,
	user as userTable,
	type Note,
	type NoteComment,
	type User
} from '#lib/server/db/schema.js';
import { canReadPrivateNote, canEditNote, canManageNote } from '#lib/server/org.js';
import { hasInternal, quotesInternal } from '#lib/helpers/internal.js';
import { sha256Hex } from '#lib/server/tokens.js';
import { cleanAnchor, type CommentAnchor } from '#lib/helpers/comment-anchor.js';
import { nameFromEmail, swapEmailTags } from '#lib/helpers/mentions.js';
import { publicName, savedName } from '#lib/server/public-name.js';
import { addGuests } from '#lib/server/guests.js';
import {
	later,
	mentionable,
	type Mentionable,
	queueCommentNotifications,
	taggedEmails
} from '#lib/server/notify.js';

export type CommentsConfig = {
	enabled: boolean;
	/** People without an MdPubs login may comment. */
	guests: boolean;
	email: 'optional' | 'required' | 'off';
};

export type CommentDto = {
	id: string;
	parentId: string | null;
	anchor: CommentAnchor | null;
	body: string;
	authorName: string;
	/** Same for every comment by one person on this note. Opaque; used to give each person a colour. */
	authorId: string;
	authorPicture: string | null;
	/** Written by the note's author. */
	byOwner: boolean;
	/** Only sent to people who can moderate. */
	authorEmail?: string | null;
	/** Who the embedding app said wrote it (its embed viewer.id). Only sent to people who can moderate. */
	viewerId?: string | null;
	/** The note's version when it was written; null for comments older than this field. */
	noteVersion: number | null;
	/** The viewer wrote it, so may delete it. */
	mine: boolean;
	resolvedAt: number | null;
	/** When its wording was last changed by its writer; null if never. */
	editedAt: number | null;
	/** Who a thread needs, by name. Set on the first comment from who it tags. */
	assignees?: string[];
	createdAt: number;
};

export type CommentsState = CommentsConfig & {
	canComment: boolean;
	canModerate: boolean;
	/** The signed-in viewer, when there is one. */
	viewer: { name: string; picture: string | null } | null;
	comments: CommentDto[];
	/** Who can be @mentioned: the owner, the guests and every commenter. `emailed`: they'll get an email. */
	people: { name: string; emailed: boolean }[];
};

export class CommentError extends Error {
	status: number;
	constructor(message: string, status = 400) {
		super(message);
		this.name = 'CommentError';
		this.status = status;
	}
}

const OFF: CommentsConfig = { enabled: false, guests: false, email: 'optional' };
const BODY_MAX = 4000;
const NAME_MAX = 60;
const PER_NOTE_MAX = 2000;
/** One address: at most this many comments on a note per window. */
const RATE_MAX = 12;
const RATE_WINDOW_MS = 5 * 60 * 1000;
/** New addresses one comment may tag. Each gets an email, so this keeps it from being a mailer. */
const NEW_TAGS_MAX = 20;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function parseCommentsConfig(note: Pick<Note, 'content' | 'fileExtension'>): CommentsConfig {
	const ext = (note.fileExtension || '').toLowerCase();
	if (ext === 'html' || ext === 'htm') return OFF;
	let data: Record<string, unknown>;
	try {
		data = matter(note.content || '').data;
	} catch {
		return OFF;
	}
	const raw = data['mdpubs-comments'];
	const mode = typeof raw === 'string' ? raw.trim().toLowerCase() : raw;
	const guests = mode === 'public' || mode === 'anyone';
	if (!guests && mode !== true && mode !== 'true' && mode !== 'users') return OFF;

	const rawEmail = data['mdpubs-comments-email'];
	const e = typeof rawEmail === 'string' ? rawEmail.trim().toLowerCase() : rawEmail;
	const email =
		e === 'required' || e === true ? 'required' : e === 'off' || e === false ? 'off' : 'optional';
	return { enabled: true, guests, email };
}

function displayName(u: Pick<User, 'id' | 'name' | 'username'>): string {
	return publicName(u).slice(0, NAME_MAX);
}

function millis(d: Date | null): number | null {
	return d ? d.getTime() : null;
}

export type Viewer = {
	user: User | null;
	key?: string | null;
	/** Reading inside another app's embed: the name it vouches for, and whether comments are on regardless. */
	embed?: { name: string; comments: boolean; id?: string };
	/**
	 * Called with an API key or from MCP, not a browser. The note's owner then
	 * reaches its comments even when its frontmatter leaves them off (comments
	 * made through another app's embed, say), so a script can read and answer them.
	 */
	viaKey?: boolean;
};

/** The note's own comment settings, or comments switched on by the app embedding it. */
function configFor(note: Note, viewer: Viewer): CommentsConfig {
	const config = parseCommentsConfig(note);
	if (config.enabled || !viewer.embed?.comments) return config;
	const ext = (note.fileExtension || '').toLowerCase();
	if (ext === 'html' || ext === 'htm') return config;
	return { enabled: true, guests: false, email: 'off' };
}

async function moderates(note: Note, viewer: Viewer): Promise<boolean> {
	return !!viewer.user && (await canManageNote(note, viewer.user.id));
}

/** configFor, plus the owner's key reaching comments the frontmatter leaves off. */
async function effectiveConfig(note: Note, viewer: Viewer): Promise<CommentsConfig> {
	const config = configFor(note, viewer);
	if (config.enabled || !viewer.viaKey || !(await moderates(note, viewer))) return config;
	const ext = (note.fileExtension || '').toLowerCase();
	if (ext === 'html' || ext === 'htm') return config;
	return { enabled: true, guests: false, email: 'off' };
}

export async function getCommentsState(note: Note, viewer: Viewer): Promise<CommentsState> {
	const config = await effectiveConfig(note, viewer);
	if (!config.enabled) {
		return {
			...config,
			canComment: false,
			canModerate: false,
			viewer: null,
			comments: [],
			people: []
		};
	}
	const canModerate = await moderates(note, viewer);
	const keyHash = viewer.key ? sha256Hex(viewer.key) : null;

	const rows = await db
		.select({
			c: noteComment,
			picture: userTable.picture,
			account: {
				id: userTable.id,
				name: userTable.name,
				username: userTable.username,
				email: userTable.email
			}
		})
		.from(noteComment)
		.leftJoin(userTable, eq(noteComment.userId, userTable.id))
		.where(and(eq(noteComment.noteId, note.id), isNull(noteComment.deletedAt)))
		// created_at is in whole seconds; rowid keeps same-second comments in the order they were posted.
		.orderBy(asc(noteComment.createdAt), sql`${noteComment}.rowid`);

	const edits = await db
		.select({
			commentId: noteCommentEdit.commentId,
			at: sql<number>`max(${noteCommentEdit.createdAt})`
		})
		.from(noteCommentEdit)
		.where(eq(noteCommentEdit.noteId, note.id))
		.groupBy(noteCommentEdit.commentId);
	const editedAt = new Map(edits.map((e) => [e.commentId, new Date(e.at * 1000)]));

	const everyone = await mentionable(note);
	// A thread on text in an internal section is the company's own talk: readers
	// who can't see that section don't get the thread or its replies.
	const insider = !!viewer.user && (await canEditNote(note, viewer.user.id));
	const shared = insider || (await canReadPrivateNote(note, viewer.user?.id));
	const anchorText = (a: unknown) => {
		const x = a as { quote?: string; text?: string } | null;
		return x?.quote || x?.text || null;
	};
	const hidden = (r: (typeof rows)[number]) =>
		!insider && quotesInternal(note.content, anchorText(r.c.anchor));
	// The words around a selection can come from a section next to it.
	const trimContext = !insider && hasInternal(note.content);
	// A reply whose thread was deleted goes with it.
	const roots = new Set(rows.filter((r) => !r.c.parentId && !hidden(r)).map((r) => r.c.id));
	const comments = rows
		.filter((r) => (r.c.parentId ? roots.has(r.c.parentId) : roots.has(r.c.id)))
		.map((r) =>
			toDto(
				{ ...r.c, authorName: savedName(r.c.authorName, r.account) },
				r.picture,
				note,
				viewer.user,
				keyHash,
				canModerate,
				editedAt.get(r.c.id) ?? null,
				assigneeNames(r.c, everyone)
			)
		)
		.map((d) =>
			trimContext && d.anchor
				? {
						...d,
						anchor: { ...d.anchor, prefix: '', suffix: '', before: undefined, after: undefined }
					}
				: d
		);

	return {
		...config,
		canComment: config.guests || !!viewer.user || !!viewer.embed,
		canModerate,
		viewer: viewer.user
			? { name: displayName(viewer.user), picture: viewer.user.picture ?? null }
			: viewer.embed
				? { name: viewer.embed.name, picture: null }
				: null,
		comments,
		// Names only: nobody is shown another person's address. A guest nobody named
		// goes by a name made from their address, so strangers don't get that either,
		// unless a comment they can read already says it.
		people: everyone
			.filter(
				(p) =>
					!p.fromAddress ||
					shared ||
					comments.some((c) => c.body.toLowerCase().includes(`@${p.name.toLowerCase()}`))
			)
			.map((p) => ({ name: p.name, emailed: !!p.email }))
	};
}

/** The names of who a thread needs. */
function assigneeNames(c: NoteComment, everyone: Mentionable[]): string[] {
	if (c.parentId || !c.assignees?.length) return [];
	return c.assignees
		.map((e) => everyone.find((p) => p.email === e))
		.filter((p): p is Mentionable => !!p)
		.map((p) => p.name);
}

function toDto(
	c: NoteComment,
	picture: string | null,
	note: Note,
	user: User | null,
	keyHash: string | null,
	canModerate: boolean,
	editedAt: Date | null = null,
	assignees: string[] = []
): CommentDto {
	const dto: CommentDto = {
		id: c.id,
		parentId: c.parentId,
		anchor: c.anchor as CommentAnchor | null,
		body: c.body,
		authorName: c.authorName,
		authorId: sha256Hex(`${note.id}:${c.userId ?? c.authorKeyHash ?? c.authorName}`).slice(0, 12),
		authorPicture: picture,
		byOwner: !!c.userId && c.userId === note.userId,
		mine:
			(!!user && c.userId === user.id) || (!c.userId && !!keyHash && c.authorKeyHash === keyHash),
		noteVersion: c.noteVersion ?? null,
		resolvedAt: millis(c.resolvedAt),
		editedAt: millis(editedAt),
		createdAt: c.createdAt.getTime()
	};
	if (!c.parentId) dto.assignees = assignees;
	if (canModerate) {
		dto.authorEmail = c.authorEmail;
		dto.viewerId = c.viewerId ?? null;
	}
	return dto;
}

export type NewCommentInput = {
	body?: unknown;
	anchor?: unknown;
	parentId?: unknown;
	name?: unknown;
	email?: unknown;
	key?: unknown;
	/** Honeypot: a field people never see. Bots fill it in. */
	website?: unknown;
};

export async function addComment(
	note: Note,
	viewer: Viewer,
	input: NewCommentInput,
	ipAddress: string | null
): Promise<CommentDto> {
	const config = await effectiveConfig(note, viewer);
	if (!config.enabled) throw new CommentError('Comments are off for this document.', 403);
	if (!viewer.user && !viewer.embed && !config.guests) {
		throw new CommentError('Log in to comment on this document.', 401);
	}
	if (typeof input.website === 'string' && input.website) {
		throw new CommentError('Could not post the comment.');
	}

	let body = typeof input.body === 'string' ? input.body.trim() : '';
	if (!body) throw new CommentError('Write a comment first.');
	if (body.length > BODY_MAX) {
		throw new CommentError(`Keep the comment under ${BODY_MAX} characters.`);
	}

	let authorName: string;
	let authorEmail: string | null = null;
	let authorKeyHash: string | null = null;
	if (viewer.user) {
		authorName = displayName(viewer.user);
		authorEmail = viewer.user.email;
	} else if (viewer.embed) {
		// The embedding app says who this is: no name to type, nothing to forge.
		authorName = viewer.embed.name.slice(0, NAME_MAX);
		authorKeyHash = viewer.key ? sha256Hex(viewer.key) : null;
	} else {
		authorName = typeof input.name === 'string' ? input.name.replace(/\s+/g, ' ').trim() : '';
		if (!authorName) throw new CommentError('Add your name.');
		if (authorName.length > NAME_MAX) throw new CommentError('That name is too long.');
		const email = typeof input.email === 'string' ? input.email.trim().toLowerCase() : '';
		if (config.email === 'required' && !email) throw new CommentError('Add your email.');
		if (email && config.email !== 'off') {
			if (email.length > 200 || !EMAIL_RE.test(email)) {
				throw new CommentError('That email does not look right.');
			}
			authorEmail = email;
		}
		if (typeof input.key === 'string' && input.key.length >= 16 && input.key.length <= 200) {
			authorKeyHash = sha256Hex(input.key);
		}
	}

	let parentId: string | null = null;
	let anchor: CommentAnchor | null = null;
	if (typeof input.parentId === 'string' && input.parentId) {
		const [parent] = await db
			.select()
			.from(noteComment)
			.where(
				and(
					eq(noteComment.id, input.parentId),
					eq(noteComment.noteId, note.id),
					isNull(noteComment.deletedAt)
				)
			)
			.limit(1);
		if (!parent) throw new CommentError('That comment was removed.', 404);
		// Threads are one level deep: a reply to a reply joins the same thread.
		parentId = parent.parentId ?? parent.id;
	} else {
		anchor = cleanAnchor(input.anchor);
		if (!anchor) throw new CommentError('Pick a line or select some text to comment on.');
	}

	const [{ total }] = await db
		.select({ total: sql<number>`count(*)` })
		.from(noteComment)
		.where(eq(noteComment.noteId, note.id));
	if (total >= PER_NOTE_MAX) throw new CommentError('This document has too many comments.', 429);

	if (ipAddress) {
		const since = new Date(Date.now() - RATE_WINDOW_MS);
		// A team reading through an embed often shares one address: count each person.
		const who = viewer.user
			? or(eq(noteComment.userId, viewer.user.id), eq(noteComment.ipAddress, ipAddress))
			: viewer.embed && authorKeyHash
				? eq(noteComment.authorKeyHash, authorKeyHash)
				: eq(noteComment.ipAddress, ipAddress);
		const [{ recent }] = await db
			.select({ recent: sql<number>`count(*)` })
			.from(noteComment)
			.where(and(eq(noteComment.noteId, note.id), gt(noteComment.createdAt, since), who));
		if (recent >= RATE_MAX) {
			throw new CommentError('You are commenting very fast. Try again in a few minutes.', 429);
		}
	}

	// A comment never keeps an address: on a public document anyone can read it.
	// `@a@b.com` is saved as `@A`, and a manager's new address becomes a guest
	// under that name, so the mention and the email still find them.
	const canManage = await moderates(note, viewer);
	if (body.includes('@')) {
		const people = await mentionable(note);
		const byEmail = new Map(people.filter((p) => p.email).map((p) => [p.email!, p.name]));
		const taken = new Set(people.map((p) => p.name.toLowerCase()));
		const fresh: { email: string; name: string }[] = [];
		body = swapEmailTags(body, (email) => {
			const known = byEmail.get(email);
			if (known) return known;
			if (fresh.length >= NEW_TAGS_MAX) {
				throw new CommentError(`Tag up to ${NEW_TAGS_MAX} new people in one comment.`);
			}
			let name = nameFromEmail(email);
			for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${nameFromEmail(email)} ${n}`;
			taken.add(name.toLowerCase());
			byEmail.set(email, name);
			fresh.push({ email, name });
			return name;
		});
		if (fresh.length && !canManage && !(await canReadPrivateNote(note, viewer.user?.id))) {
			// Tagging a new address gives it lasting access, so it takes someone the note
			// was shared with. Being able to open a public page, or having an account, isn't that.
			throw new CommentError('Only people this document is shared with can tag a new email.', 403);
		}
		if (fresh.length) {
			// Added as the note's author, whoever is commenting: a guest can bring someone in.
			// No invite email: the mention email they get is the invite.
			const res = await addGuests(note.userId, [note.publicId], fresh, false);
			if (res.failed.length) {
				throw new CommentError(`Could not add them as guests: ${res.failed[0].error}`);
			}
		}
	}

	// The first comment of a thread assigns whoever it tags. Replies never change that.
	let assignees: string[] | null = null;
	if (!parentId) {
		const tagged = taggedEmails(body, await mentionable(note), authorEmail);
		if (tagged.length) assignees = tagged;
	}

	const [row] = await db
		.insert(noteComment)
		.values({
			noteId: note.id,
			parentId,
			assignees,
			anchor,
			body,
			userId: viewer.user?.id ?? null,
			authorName,
			authorEmail,
			authorKeyHash,
			ipAddress,
			viewerId: viewer.embed?.id ?? null,
			noteVersion: note.version ?? 1
		})
		.returning();
	later(queueCommentNotifications(note, row), 'Comment notifications');

	const canModerate = canManage;
	return toDto(
		row,
		viewer.user?.picture ?? null,
		note,
		viewer.user,
		authorKeyHash,
		canModerate,
		null,
		assigneeNames(row, await mentionable(note))
	);
}

async function getComment(note: Note, commentId: string): Promise<NoteComment> {
	const [row] = await db
		.select()
		.from(noteComment)
		.where(
			and(
				eq(noteComment.id, commentId),
				eq(noteComment.noteId, note.id),
				isNull(noteComment.deletedAt)
			)
		)
		.limit(1);
	if (!row) throw new CommentError('Comment not found.', 404);
	return row;
}

/**
 * Resolve / reopen a thread, or move its anchor. Moderators only.
 *
 * The anchor update is how a comment keeps up with a document that is edited
 * again and again: when the author's browser finds a comment by a near match,
 * it sends back a fresh description of where the comment is now.
 */
export async function updateComment(
	note: Note,
	viewer: Viewer,
	commentId: string,
	input: { resolved?: unknown; anchor?: unknown; assignees?: unknown }
): Promise<{ row: NoteComment; resolved?: boolean }> {
	if (!(await moderates(note, viewer))) {
		throw new CommentError('Only the document owner can do that.', 403);
	}
	const row = await getComment(note, commentId);
	if (row.parentId) throw new CommentError('Resolve the first comment of the thread.');

	const set: Partial<typeof noteComment.$inferInsert> = {};
	if (typeof input.resolved === 'boolean') {
		set.resolvedAt = input.resolved ? new Date() : null;
		set.resolvedByUserId = input.resolved ? viewer.user!.id : null;
	}
	if (input.anchor !== undefined) {
		const anchor = cleanAnchor(input.anchor);
		if (!anchor) throw new CommentError('Bad anchor.');
		set.anchor = anchor;
	}
	if (input.assignees !== undefined) {
		// A list of names from the @mention list. Only people with an email can be assigned.
		if (!Array.isArray(input.assignees)) throw new CommentError('Bad assignees.');
		const wanted = new Set(
			input.assignees.filter((n): n is string => typeof n === 'string').map((n) => n.toLowerCase())
		);
		const emails = (await mentionable(note))
			.filter((p) => p.email && wanted.has(p.name.toLowerCase()))
			.map((p) => p.email as string);
		set.assignees = emails.length ? emails.slice(0, 10) : null;
	}
	if (!Object.keys(set).length) return { row };
	await db.update(noteComment).set(set).where(eq(noteComment.id, row.id));
	// `resolved` only when it changed, so re-sending the same state fires no event.
	const was = !!row.resolvedAt;
	const now = typeof input.resolved === 'boolean' ? input.resolved : was;
	return { row: { ...row, ...set }, resolved: now !== was ? now : undefined };
}

/** Delete a comment: its writer, or a moderator. Deleting the first comment removes the thread. */
export async function deleteComment(
	note: Note,
	viewer: Viewer,
	commentId: string
): Promise<NoteComment> {
	const row = await getComment(note, commentId);
	const keyHash = viewer.key ? sha256Hex(viewer.key) : null;
	const mine =
		(!!viewer.user && row.userId === viewer.user.id) ||
		(!row.userId && !!keyHash && row.authorKeyHash === keyHash);
	if (!mine && !(await moderates(note, viewer))) {
		throw new CommentError('You can only delete your own comments.', 403);
	}
	await db.update(noteComment).set({ deletedAt: new Date() }).where(eq(noteComment.id, row.id));
	return row;
}

function isMine(row: NoteComment, viewer: Viewer): boolean {
	const keyHash = viewer.key ? sha256Hex(viewer.key) : null;
	return (
		(!!viewer.user && row.userId === viewer.user.id) ||
		(!row.userId && !!keyHash && row.authorKeyHash === keyHash)
	);
}

/**
 * Change a comment's wording. Only its writer may: the owner can resolve or
 * delete someone's comment but never put words in their mouth. The wording
 * before and after goes into note_comment_edits.
 */
export async function editComment(
	note: Note,
	viewer: Viewer,
	commentId: string,
	input: unknown,
	ipAddress: string | null
): Promise<{ body: string; editedAt: number | null; row: NoteComment }> {
	const row = await getComment(note, commentId);
	if (!isMine(row, viewer)) throw new CommentError('You can only edit your own comments.', 403);
	const body = typeof input === 'string' ? input.trim() : '';
	if (!body) throw new CommentError('Write a comment first.');
	if (body.length > BODY_MAX) {
		throw new CommentError(`Keep the comment under ${BODY_MAX} characters.`);
	}
	if (body === row.body) return { body, editedAt: null, row };

	const at = new Date();
	// The audit row first: an edit must never land without its record.
	await db.insert(noteCommentEdit).values({
		commentId: row.id,
		noteId: note.id,
		bodyBefore: row.body,
		bodyAfter: body,
		editedByUserId: viewer.user?.id ?? null,
		ipAddress,
		createdAt: at
	});
	await db.update(noteComment).set({ body }).where(eq(noteComment.id, row.id));
	return { body, editedAt: Math.floor(at.getTime() / 1000) * 1000, row: { ...row, body } };
}

export type CommentEditDto = { before: string; after: string; at: number };

/** Every earlier wording of a comment, newest first. For its writer and for moderators. */
export async function getCommentEdits(
	note: Note,
	viewer: Viewer,
	commentId: string
): Promise<CommentEditDto[]> {
	const row = await getComment(note, commentId);
	if (!isMine(row, viewer) && !(await moderates(note, viewer))) {
		throw new CommentError('Only the writer and the document owner can see earlier wording.', 403);
	}
	const rows = await db
		.select()
		.from(noteCommentEdit)
		.where(eq(noteCommentEdit.commentId, row.id))
		.orderBy(desc(noteCommentEdit.createdAt), desc(noteCommentEdit.id));
	return rows.map((r) => ({ before: r.bodyBefore, after: r.bodyAfter, at: r.createdAt.getTime() }));
}

/**
 * A reply that came in by email (src/lib/server/inbound.ts). The address it was
 * sent to proves it is the person it was made for, so no login is needed. It is
 * posted as that person's account if their email has one, else as a guest named
 * from the From line. Returns null when it should be dropped, with the reason.
 */
export async function addEmailReply(
	note: Note,
	threadId: string,
	sender: { email: string; name: string },
	body: string
): Promise<{ comment: CommentDto } | { dropped: string }> {
	if (!parseCommentsConfig(note).enabled) return { dropped: 'comments are off' };
	body = body.trim().slice(0, BODY_MAX);
	if (!body) return { dropped: 'empty reply' };

	const [root] = await db
		.select()
		.from(noteComment)
		.where(
			and(
				eq(noteComment.id, threadId),
				eq(noteComment.noteId, note.id),
				isNull(noteComment.parentId),
				isNull(noteComment.deletedAt)
			)
		)
		.limit(1);
	if (!root) return { dropped: 'that thread was removed' };
	if (root.resolvedAt) return { dropped: 'that thread is resolved' };

	const email = sender.email.toLowerCase();
	const since = new Date(Date.now() - 60 * 60 * 1000);
	const [{ recent }] = await db
		.select({ recent: sql<number>`count(*)` })
		.from(noteComment)
		.where(
			and(
				eq(noteComment.noteId, note.id),
				gt(noteComment.createdAt, since),
				sql`lower(${noteComment.authorEmail}) = ${email}`
			)
		);
	if (Number(recent) >= 10) return { dropped: 'too many replies this hour' };

	const [account] = await db
		.select()
		.from(userTable)
		.where(sql`lower(${userTable.email}) = ${email}`)
		.limit(1);
	const authorName = (
		account ? displayName(account) : sender.name.replace(/\s+/g, ' ').trim() || nameFromEmail(email)
	).slice(0, NAME_MAX);

	const [row] = await db
		.insert(noteComment)
		.values({
			noteId: note.id,
			parentId: root.id,
			body,
			userId: account?.id ?? null,
			authorName,
			authorEmail: email,
			noteVersion: note.version ?? 1,
			// An email has no browser to hold a delete key: only a manager can remove it.
			authorKeyHash: null,
			ipAddress: null
		})
		.returning();
	later(queueCommentNotifications(note, row), 'Comment notifications');
	return {
		comment: toDto(row, account?.picture ?? null, note, null, null, false, null, [])
	};
}

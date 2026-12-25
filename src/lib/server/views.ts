/**
 * Board and table views (src/lib/records.ts): which notes a view lists, and
 * changing one field of one card.
 *
 * A company view lists that company's notes; a personal one lists its
 * author's personal notes. Only people who can edit the view note open it,
 * which for a company view is every member, the same people who can edit the
 * cards. A field change is a normal note save: a new version, the webhook,
 * live update, and the next Neovim sync picks it up.
 */
import { publicName } from '#lib/server/public-name.js';
import { and, desc, eq, inArray, isNull, ne, sql, type SQL } from 'drizzle-orm';
import { env } from 'cloudflare:workers';
import { db } from '#lib/server/db/index.js';
import { note as noteTable, noteProp, organization } from '#lib/server/db/schema.js';
import { canEditNote } from '#lib/server/org.js';
import { NoteService } from '#lib/server/api/services/note.js';
import { notifyLive } from '#lib/server/live.js';
import { setProp, type ViewConfig } from '#lib/records.js';

export type Card = {
	publicId: string;
	title: string;
	updatedAt: string;
	props: Record<string, string[]>;
};

type ViewNote = { id: number; userId: string; orgId: string | null };

export async function viewCards(view: ViewNote, cfg: ViewConfig): Promise<Card[]> {
	const where: SQL[] = [isNull(noteTable.deletedAt), ne(noteTable.id, view.id)];
	if (view.orgId) where.push(eq(noteTable.orgId, view.orgId));
	else where.push(eq(noteTable.userId, view.userId), isNull(noteTable.orgId));
	for (const f of cfg.from) {
		if ('tag' in f)
			where.push(
				sql`exists (select 1 from json_each(${noteTable.tags}) where lower(json_each.value) = ${f.tag})`
			);
		else
			where.push(
				sql`exists (select 1 from note_props p where p.note_id = ${noteTable.id} and p.key = ${f.key} and p.norm = ${f.value.toLowerCase()})`
			);
	}
	const notes = await db
		.select({
			id: noteTable.id,
			publicId: noteTable.publicId,
			title: noteTable.title,
			updatedAt: noteTable.updatedAt
		})
		.from(noteTable)
		.where(and(...where))
		.orderBy(desc(noteTable.updatedAt))
		.limit(500);
	if (!notes.length) return [];
	const props = await db
		.select({ noteId: noteProp.noteId, key: noteProp.key, value: noteProp.value })
		.from(noteProp)
		.where(
			inArray(
				noteProp.noteId,
				notes.map((n) => n.id)
			)
		);
	const byNote: Record<number, Record<string, string[]>> = {};
	for (const p of props) ((byNote[p.noteId] ??= {})[p.key] ??= []).push(p.value);
	return notes.map((n) => ({
		publicId: n.publicId,
		title: n.title,
		updatedAt: (n.updatedAt ?? new Date(0)).toISOString(),
		props: byNote[n.id] ?? {}
	}));
}

export class ViewError extends Error {
	status: number;
	constructor(message: string, status = 400) {
		super(message);
		this.status = status;
	}
}

async function loadNote(publicId: string) {
	const [row] = await db
		.select()
		.from(noteTable)
		.where(and(eq(noteTable.publicId, publicId), isNull(noteTable.deletedAt)))
		.limit(1);
	return row ?? null;
}

/** Set one frontmatter field on a note anyone who can edit it may change. */
export async function setNoteField(
	cardId: string,
	key: string,
	value: string | string[],
	user: { id: string; username?: string | null; email: string },
	scope?: (card: NonNullable<Awaited<ReturnType<typeof loadNote>>>) => boolean
) {
	const k = key.trim().toLowerCase();
	if (!/^[a-z0-9_][\w.-]*$/.test(k) || k.startsWith('mdpubs-') || k === 'title')
		throw new ViewError(`"${key}" can't be set here.`);
	const card = await loadNote(cardId);
	if (!card || (scope && !scope(card)) || !(await canEditNote(card, user.id)))
		throw new ViewError('No note with that id that you can edit here.', 404);
	const content = setProp(card.content ?? '', k, value);
	if (content === card.content) return card;
	const saved = await new NoteService().updateNote(env.BUCKET, card.id, user.id, { content });
	notifyLive(card.publicId, saved.content, {
		t: 'note',
		version: saved.version ?? 0,
		by: publicName(user),
		silent: false
	});
	return saved;
}

/** Set one field on a card of this view. */
export const setCardField = (
	view: ViewNote,
	cardId: string,
	key: string,
	value: string | string[],
	user: { id: string; username?: string | null; email: string }
) =>
	setNoteField(
		cardId,
		key,
		value,
		user,
		(card) =>
			card.id !== view.id &&
			(view.orgId ? card.orgId === view.orgId : card.userId === view.userId && !card.orgId)
	);

/** A new card in this view: tagged and filled in so the view's query finds it. */
export async function addCard(
	view: ViewNote,
	cfg: ViewConfig,
	title: string,
	fields: Record<string, string>,
	user: { id: string; plan?: string | null; defaultOrgId?: string | null },
	opts: { body?: string } = {}
) {
	const name = title.trim().replace(/\n/g, ' ').slice(0, 200);
	if (!name) throw new ViewError('Give the card a title.');
	const [org] = view.orgId
		? await db
				.select({ slug: organization.slug })
				.from(organization)
				.where(eq(organization.id, view.orgId))
				.limit(1)
		: [];
	let content = `---\ntitle: ${JSON.stringify(name)}\n---\n\n`;
	const tags = cfg.from.flatMap((f) => ('tag' in f ? [f.tag] : []));
	if (tags.length) content = setProp(content, 'tags', tags);
	for (const f of cfg.from) if (!('tag' in f)) content = setProp(content, f.key, f.value);
	for (const [k, v] of Object.entries(fields)) if (v) content = setProp(content, k, v);
	if (org) content = setProp(content, 'mdpubs-company', org.slug);
	if (opts.body) content += `${opts.body.trim()}\n`;
	return new NoteService().createNote(
		env.BUCKET,
		user.id,
		user.plan || 'free',
		{ title: name, content, file_extension: 'md', tags },
		user.defaultOrgId ?? undefined
	);
}

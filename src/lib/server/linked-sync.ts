/**
 * Linked values on save (see src/lib/linked.ts for the markdown).
 *
 * - refreshLinked: before a note is saved, its linked values are filled from
 *   their sources, so a note never stores a value it could have known.
 * - suggestRewrites: after it is saved, a changed value under a rewrite prompt
 *   gets a suggested rewrite of the paragraph around it, for the author to
 *   accept. The value itself has already changed; the prose waits for a person.
 * - propagate: after a source is saved, every note that links to it is
 *   refreshed the same way, a few hops deep.
 *
 * A note only takes values from sources its author can read.
 */
import { randomBytes } from 'node:crypto';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { env } from 'cloudflare:workers';
import { db } from '#lib/server/db/index.js';
import { note as noteTable, noteLink, noteSuggestion } from '#lib/server/db/schema.js';
import { canEditNote, canReadPrivateNote } from '#lib/server/org.js';
import { hideInternal } from '#lib/helpers/internal.js';
import { getBlock } from '#lib/server/org-blocks.js';
import { linkHosts } from '#lib/server/links-sync.js';
import {
	applyChanges,
	findRefs,
	notePrompt,
	paragraphAfter,
	paragraphAt,
	plainRewrite,
	resolve,
	type Change
} from '#lib/linked.js';

const REWRITE_MODEL = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
/** How many notes deep a change travels (A feeds B feeds C). */
export const MAX_LINK_DEPTH = 3;

type Owner = { userId: string; orgId: string | null };
export type Refresh = {
	content: string;
	changes: (Change & { index: number; sourceTitle: string })[];
};

export async function refreshLinked(content: string, owner: Owner): Promise<Refresh> {
	const refs = findRefs(content, linkHosts());
	if (!refs.length) return { content, changes: [] };
	const ids = [...new Set(refs.map((r) => r.id))];
	const rows = await db
		.select()
		.from(noteTable)
		.where(and(inArray(noteTable.publicId, ids), isNull(noteTable.deletedAt)));
	const sources = new Map<string, { content: string; title: string }>();
	for (const s of rows)
		if (!s.isPrivate || (await canReadPrivateNote(s, owner.userId)))
			sources.set(s.publicId, {
				// A source's internal sections are copied only into notes whose author
				// may see them (the source's author or company), never quoted out.
				content: (await canEditNote(s, owner.userId))
					? (s.content ?? '')
					: hideInternal(s.content ?? ''),
				title: s.title
			});
	const changes: Refresh['changes'] = [];
	refs.forEach((ref, index) => {
		const src = sources.get(ref.id);
		if (!src) return;
		const to = resolve(ref, src.content);
		if (to === null || to === ref.text) return;
		changes.push({ ref, from: ref.text, to, index, sourceTitle: src.title });
	});
	return { content: changes.length ? applyChanges(content, changes) : content, changes };
}

/** A prompt is a company block's name, or the instructions themselves. */
async function promptText(name: string, orgId: string | null): Promise<string> {
	if (orgId) {
		const block = await getBlock(orgId, name);
		if (block) return block.content;
	}
	return /\s/.test(name) ? name : '';
}

function replyText(out: unknown): string {
	if (typeof out === 'string') return out;
	const r = (out as { response?: unknown })?.response;
	return typeof r === 'string' ? r : '';
}

async function aiRewrite(paragraph: string, what: string[], instructions: string) {
	if (!env.AI) return null;
	try {
		const out = await env.AI.run(REWRITE_MODEL, {
			messages: [
				{
					role: 'system',
					content:
						'You update one paragraph of a document after data it quotes has changed. ' +
						'Keep every markdown link exactly as written, including its URL and text. ' +
						'Change only what the new data makes wrong or what the instructions ask for. ' +
						'Keep the language and tone. Reply with the paragraph only, no quotes or notes.'
				},
				{
					role: 'user',
					content:
						(instructions ? `Instructions from the author:\n${instructions}\n\n` : '') +
						`What changed:\n${what.map((w) => `- ${w}`).join('\n')}\n\nParagraph:\n${paragraph}`
				}
			],
			max_tokens: 1024,
			temperature: 0.2
		});
		const text = replyText(out).trim().replace(/^"|"$/g, '');
		return text || null;
	} catch (e) {
		console.error('[linked] AI rewrite failed', e);
		return null;
	}
}

const oneLine = (s: string) => {
	const t = s.trim().replace(/\s+/g, ' ');
	return t.length > 60 ? `${t.slice(0, 57)}...` : t;
};

export async function suggestRewrites(
	n: { id: number; orgId: string | null; content: string },
	changes: Refresh['changes']
) {
	const defaultPrompt = notePrompt(n.content);
	const refs = findRefs(n.content, linkHosts());
	// One suggestion per paragraph, however many of its values changed.
	const byParagraph = new Map<
		string,
		{ text: string; prompt: string; source: string; what: string[]; swaps: [string, string][] }
	>();
	for (const c of changes) {
		const prompt = c.ref.prompt ?? defaultPrompt;
		const ref = refs[c.index];
		if (!prompt || !ref) continue;
		const p =
			ref.kind === 'inline'
				? paragraphAt(n.content, ref.start)
				: paragraphAfter(n.content, ref.end);
		if (!p) continue;
		const what =
			ref.kind === 'inline'
				? `${c.ref.frag} in "${c.sourceTitle}" went from ${oneLine(c.from)} to ${oneLine(c.to)}.`
				: `The ${c.ref.frag} data from "${c.sourceTitle}" changed. It now reads:\n${c.to.trim()}`;
		const entry = byParagraph.get(p.text) ?? {
			text: p.text,
			prompt,
			source: c.ref.id,
			what: [],
			swaps: []
		};
		entry.what.push(what);
		if (ref.kind === 'inline') entry.swaps.push([c.from, c.to]);
		byParagraph.set(p.text, entry);
	}

	for (const e of byParagraph.values()) {
		// A suggestion still waiting on this source is replaced. Its value changes
		// chain on, so prose that still says 238 goes straight to 260.
		const waiting = await db
			.select()
			.from(noteSuggestion)
			.where(
				and(
					eq(noteSuggestion.noteId, n.id),
					eq(noteSuggestion.sourcePublicId, e.source),
					eq(noteSuggestion.status, 'open')
				)
			);
		const direct = e.swaps.length;
		for (const w of waiting)
			for (const [a, b] of w.swaps ?? []) {
				const next = e.swaps.find(([from]) => from.trim() === b.trim());
				if (next && a.trim() !== next[1].trim()) e.swaps.push([a, next[1]]);
			}
		if (waiting.length)
			await db
				.update(noteSuggestion)
				.set({ status: 'superseded', resolvedAt: new Date() })
				.where(
					inArray(
						noteSuggestion.id,
						waiting.map((w) => w.id)
					)
				);

		let via = 'ai';
		const what = [
			...e.what,
			...e.swaps
				.slice(direct)
				.map(
					([from, to]) =>
						`The text may still say ${oneLine(from)} from before; it is now ${oneLine(to)}.`
				)
		];
		let next = await aiRewrite(e.text, what, await promptText(e.prompt, n.orgId));
		if (!next) {
			via = 'swap';
			next = e.text;
			for (const [from, to] of e.swaps) next = plainRewrite(next, from, to) ?? next;
		}
		if (!next || next.trim() === e.text.trim()) continue;
		await db.insert(noteSuggestion).values({
			id: `sug_${randomBytes(9).toString('base64url')}`,
			noteId: n.id,
			sourcePublicId: e.source,
			oldText: e.text,
			newText: next,
			reason: e.what.map((w) => w.split('\n')[0]).join(' '),
			via,
			swaps: e.swaps,
			createdAt: new Date()
		});
	}
}

/** Refresh every note that links to `source`. Called after `source` is saved. */
export async function propagate(source: { publicId: string }, actorId: string, depth = 0) {
	if (depth >= MAX_LINK_DEPTH) return;
	const deps = await db
		.selectDistinct({
			id: noteTable.id,
			userId: noteTable.userId,
			orgId: noteTable.orgId,
			content: noteTable.content
		})
		.from(noteLink)
		.innerJoin(noteTable, eq(noteTable.id, noteLink.fromNoteId))
		.where(and(eq(noteLink.toPublicId, source.publicId), isNull(noteTable.deletedAt)));
	if (!deps.length) return;
	const { NoteService } = await import('#lib/server/api/services/note.js');
	const service = new NoteService();
	for (const d of deps) {
		const content = d.content ?? '';
		const r = await refreshLinked(content, d);
		if (!r.changes.length) continue;
		try {
			// updateNote refreshes the values itself and makes the suggestions.
			await service.updateNote(env.BUCKET, d.id, d.userId, { content }, undefined, {
				recordAs: actorId,
				notifyGuests: false,
				linkDepth: depth + 1
			});
		} catch (e) {
			// A signed note can't change; it keeps the value it was signed with.
			console.error(`[linked] could not refresh note ${d.id}`, e instanceof Error ? e.message : e);
		}
	}
}

export type Suggestion = typeof noteSuggestion.$inferSelect;

export async function openSuggestions(noteIds: number[]): Promise<Suggestion[]> {
	if (!noteIds.length) return [];
	return db
		.select()
		.from(noteSuggestion)
		.where(and(inArray(noteSuggestion.noteId, noteIds), eq(noteSuggestion.status, 'open')))
		.orderBy(noteSuggestion.createdAt);
}

export class SuggestionError extends Error {
	constructor(
		message: string,
		public status = 400
	) {
		super(message);
	}
}

/**
 * Accept puts the suggested paragraph in place of the old one, if the old one
 * is still in the note word for word. Dismiss just closes it.
 */
export async function resolveSuggestion(
	suggestionId: string,
	action: 'accept' | 'dismiss',
	user: { id: string }
) {
	const [s] = await db.select().from(noteSuggestion).where(eq(noteSuggestion.id, suggestionId));
	if (!s || s.status !== 'open') throw new SuggestionError('That suggestion is gone.', 404);
	const { NoteService } = await import('#lib/server/api/services/note.js');
	const { canEditNote } = await import('#lib/server/org.js');
	const [n] = await db.select().from(noteTable).where(eq(noteTable.id, s.noteId));
	if (!n || n.deletedAt || !(await canEditNote(n, user.id)))
		throw new SuggestionError('That suggestion is gone.', 404);
	if (action === 'accept') {
		const content = n.content ?? '';
		const at = content.indexOf(s.oldText);
		if (at < 0 || content.indexOf(s.oldText, at + 1) >= 0)
			throw new SuggestionError(
				'That paragraph has changed since, so the suggestion no longer fits. Dismiss it.',
				409
			);
		const next = content.slice(0, at) + s.newText + content.slice(at + s.oldText.length);
		await new NoteService().updateNote(env.BUCKET, n.id, user.id, { content: next });
	}
	await db
		.update(noteSuggestion)
		.set({
			status: action === 'accept' ? 'accepted' : 'dismissed',
			resolvedAt: new Date(),
			resolvedBy: user.id
		})
		.where(eq(noteSuggestion.id, s.id));
	return { noteId: n.publicId, title: n.title };
}

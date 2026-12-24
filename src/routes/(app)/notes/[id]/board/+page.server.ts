/**
 * A view note (src/lib/records.ts) as a board or a table of the notes it lists.
 *
 * `?view=board|table|calendar|hill` overrides the note's own `mdpubs-view`, so a copied URL
 * opens the same layout. Only people who can edit the view note open it.
 */
import { error, fail, redirect } from '@sveltejs/kit';
import { and, eq, isNull } from 'drizzle-orm';
import { db } from '#lib/server/db/index.js';
import { note as noteTable } from '#lib/server/db/schema.js';
import { canEditNote } from '#lib/server/org.js';
import { ViewError, addCard, viewCards } from '#lib/server/views.js';
import { VIEW_KINDS, boardColumns, readView, type ViewKind } from '#lib/records.js';
import type { Actions, PageServerLoad } from './$types';

async function viewNote(publicId: string, userId: string) {
	const [row] = await db
		.select()
		.from(noteTable)
		.where(and(eq(noteTable.publicId, publicId), isNull(noteTable.deletedAt)))
		.limit(1);
	if (!row || !(await canEditNote(row, userId))) throw error(404, 'Note not found');
	return row;
}

export const load: PageServerLoad = async ({ params, locals, url, depends }) => {
	if (!locals.user) return redirect(302, `/login?redirectTo=${encodeURIComponent(url.pathname)}`);
	depends('view:cards');
	const row = await viewNote(params.id, locals.user.id);
	const cfg = readView(row.content ?? '');
	if (!cfg) return redirect(302, `/notes/${row.publicId}/edit`);
	const cards = await viewCards(row, cfg);
	const asked = url.searchParams.get('view');
	return {
		note: { publicId: row.publicId, title: row.title },
		config: cfg,
		layout: VIEW_KINDS.includes(asked as ViewKind) ? (asked as ViewKind) : cfg.kind,
		columns: boardColumns(
			cfg,
			cards.map((c) => c.props[cfg.group]?.[0] ?? '')
		),
		cards
	};
};

export const actions: Actions = {
	add: async ({ params, locals, request }) => {
		if (!locals.user) return fail(401, { message: 'Log in again.' });
		const row = await viewNote(params.id, locals.user.id);
		const cfg = readView(row.content ?? '');
		if (!cfg) return fail(400, { message: 'This note is not a board any more.' });
		const data = await request.formData();
		try {
			const card = await addCard(
				row,
				cfg,
				String(data.get('title') ?? ''),
				{ [cfg.group]: String(data.get('group') ?? '') },
				locals.user
			);
			return { added: card.publicId };
		} catch (e) {
			if (e instanceof ViewError) return fail(e.status, { message: e.message });
			return fail(400, { message: e instanceof Error ? e.message : 'Could not add the card.' });
		}
	}
};

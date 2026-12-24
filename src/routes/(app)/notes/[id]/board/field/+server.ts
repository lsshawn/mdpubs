/**
 * POST { card, key, value }: set one frontmatter field on a card of this view.
 * Moving a card on the board is this with the group field.
 */
import { error, json, type RequestHandler } from '@sveltejs/kit';
import { and, eq, isNull } from 'drizzle-orm';
import { db } from '#lib/server/db/index.js';
import { note as noteTable } from '#lib/server/db/schema.js';
import { canEditNote } from '#lib/server/org.js';
import { NoteLockedError } from '#lib/server/api/db.js';
import { ViewError, setCardField } from '#lib/server/views.js';

export const POST: RequestHandler = async ({ params, locals, request }) => {
	if (!locals.user) throw error(401, 'Log in again.');
	const [view] = await db
		.select()
		.from(noteTable)
		.where(and(eq(noteTable.publicId, params.id!), isNull(noteTable.deletedAt)))
		.limit(1);
	if (!view || !(await canEditNote(view, locals.user.id))) throw error(404, 'Note not found');
	const body = (await request.json().catch(() => null)) as {
		card?: unknown;
		key?: unknown;
		value?: unknown;
	} | null;
	const value = Array.isArray(body?.value)
		? body.value.slice(0, 50).map((v) => String(v).slice(0, 500))
		: String(body?.value ?? '').slice(0, 500);
	try {
		const saved = await setCardField(
			view,
			String(body?.card ?? ''),
			String(body?.key ?? ''),
			value,
			locals.user
		);
		return json({ ok: true, version: saved.version });
	} catch (e) {
		if (e instanceof ViewError) return json({ error: e.message }, { status: e.status });
		if (e instanceof NoteLockedError) return json({ error: e.message }, { status: 409 });
		throw e;
	}
};

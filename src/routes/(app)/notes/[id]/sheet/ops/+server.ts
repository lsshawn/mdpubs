/**
 * The grid's save path. POST a list of cell edits; they're applied to the
 * latest saved sheet (so two people in different cells both keep their work)
 * and the merged sheet comes back. GET returns the latest sheet, for the
 * grid's refresh while others are editing.
 */
import { hideInternal } from '#lib/helpers/internal.js';
import { maskGuests } from '#lib/helpers/guest-frontmatter.js';
import { maskSigners } from '#lib/helpers/signer-mask.js';
import { json, type RequestHandler } from '@sveltejs/kit';
import { NoteLockedError, NoteNotOwnedError, NotFoundError } from '#lib/server/api/db.js';
import { canEditNote, canReadPrivateNote } from '#lib/server/org.js';
import { loadSheetNote, saveSheetOps } from '#lib/server/sheet.js';
import type { SheetOp } from '#lib/sheet/markdown.js';

const MAX_OPS = 2000;

function parseOps(body: unknown): SheetOp[] | null {
	const ops = (body as { ops?: unknown })?.ops;
	if (!Array.isArray(ops) || !ops.length || ops.length > MAX_OPS) return null;
	const str = (v: unknown) => typeof v === 'string' && v.length <= 10_000;
	const rowOk = (r: unknown) => {
		const x = r as { key?: unknown; index?: unknown };
		return !!x && Number.isInteger(x.index) && (x.key === undefined || str(x.key));
	};
	for (const op of ops as SheetOp[]) {
		if (!op || !Number.isInteger(op.sheet)) return null;
		if (op.t === 'set' && rowOk(op.row) && str(op.col) && str(op.value)) continue;
		if (op.t === 'deleteRow' && rowOk(op.row)) continue;
		if (op.t === 'addCol' && str(op.name)) continue;
		if (
			op.t === 'addRow' &&
			(op.values === undefined ||
				(typeof op.values === 'object' && Object.values(op.values).every(str)))
		)
			continue;
		return null;
	}
	return ops as SheetOp[];
}

export const GET: RequestHandler = async ({ params, locals }) => {
	if (!locals.user) return json({ error: 'Log in again.' }, { status: 401 });
	const row = await loadSheetNote(params.id!);
	if (!row || (row.isPrivate && !(await canReadPrivateNote(row, locals.user.id))))
		return json({ error: 'Not found' }, { status: 404 });
	const raw = row.content ?? '';
	const content = (await canEditNote(row, locals.user.id))
		? raw
		: maskSigners(maskGuests(hideInternal(raw)));
	return json({ content, version: row.version ?? 1 });
};

export const POST: RequestHandler = async ({ params, locals, request }) => {
	if (!locals.user) return json({ error: 'Log in again.' }, { status: 401 });
	const ops = parseOps(await request.json().catch(() => null));
	if (!ops) return json({ error: 'Those edits could not be read.' }, { status: 400 });
	const row = await loadSheetNote(params.id!);
	if (!row) return json({ error: 'Not found' }, { status: 404 });
	try {
		// Grid typing is an autosave: no history row per cell. updateNote checks
		// the editor is the author or a member of the note's company.
		const { note, skipped } = await saveSheetOps(row, locals.user.id, ops, {
			by: locals.user.username || 'Someone',
			silent: true
		});
		return json({
			content: note.content ?? '',
			version: note.version ?? 1,
			skipped: skipped.length
		});
	} catch (e) {
		if (e instanceof NoteLockedError) return json({ error: e.message }, { status: 409 });
		if (e instanceof NoteNotOwnedError || e instanceof NotFoundError)
			return json({ error: "You can't edit this sheet." }, { status: 403 });
		throw e;
	}
};

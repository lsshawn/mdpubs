/**
 * Sheet notes on the server: cell edits, and reading or writing one person's
 * rows for a form whose grid points at the sheet (src/lib/server/form-sheet.ts).
 *
 * Every edit is a list of cell operations (src/lib/sheet/markdown.ts SheetOp)
 * applied to the LATEST content, never a whole document from the browser. Two
 * people typing into different cells of the same sheet both keep their work,
 * and a Neovim save in between only loses the cells it changed itself.
 *
 * Collecting numbers from people is a form's job: invites, reminders, the
 * inbox and webhooks all live there. A sheet only says whose rows are whose,
 * in its Owner column.
 */
import { and, eq, isNull, sql } from 'drizzle-orm';
import { env } from 'cloudflare:workers';
import { db } from '#lib/server/db/index.js';
import { note as noteTable, user as userTable } from '#lib/server/db/schema.js';
import { NoteService } from '#lib/server/api/services/note.js';
import { notifyLive } from '#lib/server/live.js';
import {
	applyOps,
	findRow,
	keyCol,
	normEmail,
	ownerCol,
	parseSheet,
	periodCols,
	rowsOwnedBy,
	serializeSheet,
	type SheetDoc,
	type SheetOp
} from '#lib/sheet/markdown.js';

const noteService = new NoteService();
const colOf = (header: string[], name: string) =>
	header.findIndex((h) => h.trim().toLowerCase() === name.trim().toLowerCase());

export class SheetError extends Error {
	status: number;
	constructor(message: string, status = 400) {
		super(message);
		this.status = status;
	}
}

// ------------------------------------------------------------------ notes

export async function loadSheetNote(publicId: string) {
	const [row] = await db
		.select()
		.from(noteTable)
		.where(and(eq(noteTable.publicId, publicId), isNull(noteTable.deletedAt)))
		.limit(1);
	return row ?? null;
}

export type NoteRow = NonNullable<Awaited<ReturnType<typeof loadSheetNote>>>;

/**
 * Apply cell edits to the latest saved sheet and save it as a new version.
 * `editorId` must be allowed to edit the note (its author or a member of its
 * company); updateNote checks. Returns the saved note and the edits that no
 * longer had a cell to land in.
 */
export async function saveSheetOps(
	row: NoteRow,
	editorId: string,
	ops: SheetOp[],
	opts: { recordAs?: string; by: string; silent?: boolean }
) {
	// Re-read: `row` may be seconds old, and the merge must start from what's saved.
	const latest = (await loadSheetNote(row.publicId)) ?? row;
	const doc = parseSheet(latest.content ?? '');
	const { applied, skipped } = applyOps(doc, ops);
	if (!applied) return { note: latest, skipped };
	const content = serializeSheet(doc);
	const note = await noteService.updateNote(
		env.BUCKET,
		latest.id,
		editorId,
		{ content, skipVersion: opts.silent },
		undefined,
		{ recordAs: opts.recordAs, notifyGuests: false }
	);
	notifyLive(latest.publicId, note.content, {
		t: 'note',
		version: note.version ?? 0,
		by: opts.by,
		silent: !!opts.silent
	});
	return { note, skipped };
}

export async function userIdByEmail(email: string): Promise<string | null> {
	const [u] = await db
		.select({ id: userTable.id })
		.from(userTable)
		.where(sql`lower(${userTable.email}) = ${normEmail(email)}`)
		.limit(1);
	return u?.id ?? null;
}

// ------------------------------------------------------------------ one person's rows

export type OwnRow = {
	sheet: number;
	key: string;
	index: number;
	/** The row's label cells (Code, Metric, Unit), joined: what the person sees. */
	label: string;
	previous: string;
	value: string;
};

/**
 * The period to collect: the one asked for when the sheet has it, else the
 * first period where this person still has an empty cell, else the last one.
 */
export function pickPeriod(doc: SheetDoc, email: string, asked?: string): string | null {
	const all: string[] = [];
	for (const t of doc.tables)
		for (const c of periodCols(doc, t)) if (!all.includes(t.header[c])) all.push(t.header[c]);
	if (!all.length) return null;
	if (asked) return all.find((p) => p.toLowerCase() === asked.trim().toLowerCase()) ?? null;
	for (const p of all)
		for (const [sheet, t] of doc.tables.entries()) {
			const c = colOf(t.header, p);
			if (c >= 0 && rowsOwnedBy(doc, sheet, email).some((r) => !t.rows[r][c]?.trim())) return p;
		}
	return all.at(-1)!;
}

/**
 * The rows a person fills for `period`. Label columns are the ones that aren't
 * a period, the owner or a formula; `previous` is the period before this one,
 * so people can check against last month.
 */
export function ownRows(doc: SheetDoc, email: string, period: string): OwnRow[] {
	const out: OwnRow[] = [];
	doc.tables.forEach((t, sheet) => {
		const p = colOf(t.header, period);
		if (p < 0) return;
		const periods = periodCols(doc, t);
		const o = ownerCol(doc, t);
		const k = keyCol(doc, t);
		const labels = t.header
			.map((_, i) => i)
			.filter(
				(i) =>
					i !== o &&
					!periods.includes(i) &&
					i !== p &&
					!t.rows.some((r) => r[i]?.trim().startsWith('='))
			);
		const before = periods.filter((i) => i < p).at(-1);
		for (const r of rowsOwnedBy(doc, sheet, email))
			out.push({
				sheet,
				index: r,
				key: t.rows[r][k]?.trim() ?? '',
				label: labels
					.map((i) => t.rows[r][i]?.trim())
					.filter(Boolean)
					.join(' · '),
				previous: before === undefined ? '' : (t.rows[r][before] ?? ''),
				value: t.rows[r][p] ?? ''
			});
	});
	// Grid rows are matched by label, so two rows that read the same get their tab's name.
	const seen: Record<string, number> = {};
	for (const r of out) seen[r.label] = (seen[r.label] ?? 0) + 1;
	for (const r of out)
		if (seen[r.label] > 1 || !r.label)
			r.label = `${doc.tables[r.sheet].name} · ${r.label || r.index + 1}`;
	return out;
}

/**
 * Write one person's values into their rows of `period`. Rows that aren't
 * theirs are refused, not skipped, so a tampered submit can't write elsewhere.
 * A leading `=` is dropped: a respondent's formula could read other rows.
 */
export async function writeOwnRows(
	sheetNote: NoteRow,
	email: string,
	period: string,
	values: { sheet: number; key: string; index: number; value: string }[],
	opts: { editorId: string; by: string }
): Promise<number> {
	const doc = parseSheet(sheetNote.content ?? '');
	const ops: SheetOp[] = [];
	for (const v of values) {
		const t = doc.tables[v.sheet];
		const ref = { key: v.key || undefined, index: v.index };
		const r = t ? findRow(doc, v.sheet, ref) : -1;
		if (r < 0) continue;
		if (!rowsOwnedBy(doc, v.sheet, email).includes(r))
			throw new SheetError('That row belongs to someone else.', 403);
		const p = colOf(t.header, period);
		if (p < 0) throw new SheetError(`The sheet no longer has a ${period} column.`, 409);
		const value = v.value.trim().replace(/^=+/, '');
		if (value === (t.rows[r][p] ?? '').trim()) continue;
		ops.push({ t: 'set', sheet: v.sheet, row: ref, col: period, value });
	}
	if (!ops.length) return 0;
	await saveSheetOps(sheetNote, opts.editorId, ops, {
		recordAs: (await userIdByEmail(email)) ?? undefined,
		by: opts.by
	});
	return ops.length;
}

/**
 * A form grid that points at a sheet (`sheet: <id>` under a grid question).
 *
 * The grid's rows become the respondent's own rows in that sheet, found by
 * the sheet's Owner column, and its one column is the period being collected.
 * On submit, the answers are written into the sheet as cell edits, saved as the
 * form's author (who must be able to edit the sheet) and recorded in the
 * sheet's history under the respondent when they have an account.
 *
 * Rows are only shown to someone whose email is proven (an invite link, a
 * signed-in account or an edit link). Anyone could type an address, and the
 * rows show what that person reported last month.
 */
import { allOwners, parseSheet } from '#lib/sheet/markdown.js';
import { NoteLockedError } from '#lib/server/api/db.js';
import { canEditNote } from '#lib/server/org.js';
import {
	SheetError,
	loadSheetNote,
	ownRows,
	pickPeriod,
	writeOwnRows,
	type NoteRow,
	type OwnRow
} from '#lib/server/sheet.js';
import type { FormDef, Question } from '#lib/form/schema.js';
import type { Answers, GridRow } from '#lib/form/answers.js';

type Who = { email: string | null; proven: boolean };

export type SheetGrid = { sheetNote: NoteRow; period: string; rows: OwnRow[] };

const statement = (q: Question, help: string): Question => ({
	...q,
	type: 'statement',
	required: false,
	help
});

/**
 * The form with every sheet grid filled in for this person, plus what each
 * one maps to, for writing back. Pure grids pass through unchanged.
 */
export async function withSheetGrids(
	form: FormDef,
	formAuthorId: string,
	who: Who
): Promise<{ form: FormDef; grids: Record<string, SheetGrid> }> {
	if (!form.questions.some((q) => q.type === 'grid' && q.sheet)) return { form, grids: {} };
	const grids: Record<string, SheetGrid> = {};
	const questions: Question[] = [];
	for (const q of form.questions) {
		if (q.type !== 'grid' || !q.sheet) {
			questions.push(q);
			continue;
		}
		const sheetNote = await loadSheetNote(q.sheet);
		if (!sheetNote || !(await canEditNote(sheetNote, formAuthorId))) {
			questions.push(
				statement(q, "This question's sheet is missing. Tell whoever sent you the form.")
			);
			continue;
		}
		if (!who.email || !who.proven) {
			questions.push(
				statement(q, 'Open this form from the link in your invite email to see your rows here.')
			);
			continue;
		}
		const doc = parseSheet(sheetNote.content ?? '');
		const period = pickPeriod(doc, who.email, q.period || undefined);
		const rows = period ? ownRows(doc, who.email, period) : [];
		if (!period || !rows.length) {
			questions.push(statement(q, `There are no rows for ${who.email} in this sheet.`));
			continue;
		}
		grids[q.id] = { sheetNote, period, rows };
		const hasPrevious = rows.some((r) => r.previous);
		questions.push({
			...q,
			title: q.title.includes(period) ? q.title : `${q.title} (${period})`,
			rows: rows.map((r) => r.label),
			columns: [{ name: period, type: 'text', options: [], required: q.required }],
			help: [
				q.help,
				hasPrevious
					? `Last time: ${rows.map((r) => `${r.label}: ${r.previous || '-'}`).join('; ')}.`
					: ''
			]
				.filter(Boolean)
				.join('\n\n')
		});
	}
	return { form: { ...form, questions }, grids };
}

/** What the sheet holds now for each grid, as answers: the form opens with them filled in. */
export function sheetPrefill(grids: Record<string, SheetGrid>): Answers {
	const out: Answers = {};
	for (const [id, g] of Object.entries(grids))
		out[id] = g.rows.map((r) => ({ _row: r.label, [g.period]: r.value }) as GridRow);
	return out;
}

/** Write the answers to sheet grids into their sheets. Returns cells changed. */
export async function writeSheetGrids(
	grids: Record<string, SheetGrid>,
	answers: Answers,
	email: string,
	editorId: string
): Promise<number> {
	let changed = 0;
	for (const [id, g] of Object.entries(grids)) {
		const given = (answers[id] ?? []) as GridRow[];
		const values = g.rows.map((r) => {
			const row = given.find((x) => x._row === r.label);
			const v = row?.[g.period];
			return { sheet: r.sheet, key: r.key, index: r.index, value: v == null ? '' : String(v) };
		});
		try {
			changed += await writeOwnRows(g.sheetNote, email, g.period, values, {
				editorId,
				by: email.split('@')[0]
			});
		} catch (e) {
			if (e instanceof NoteLockedError)
				throw new SheetError(
					'The sheet these numbers go into is signed, so it no longer changes.',
					409
				);
			throw e;
		}
	}
	return changed;
}

/** Everyone who owns rows in the sheets this form's grids fill: who to invite. */
export async function sheetOwners(form: FormDef): Promise<string[]> {
	const out = new Set<string>();
	for (const q of form.questions)
		if (q.type === 'grid' && q.sheet) {
			const n = await loadSheetNote(q.sheet);
			if (n) for (const e of allOwners(parseSheet(n.content ?? ''))) out.add(e);
		}
	return [...out];
}

export { SheetError };

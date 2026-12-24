/**
 * Turning someone's own spreadsheet into a grid answer.
 *
 * First by rules: find the header row, match its cells to the grid's columns
 * by name ("January 2026" is Jan, "Unit" is Unit), and, for a grid with fixed
 * rows, match row labels the same way. When the rules match too little (a
 * transposed sheet, units inside headers, a ledger that needs summing), the
 * server asks an AI model with the same grid description (aiPrompt / aiRows),
 * and the result goes through the same cell checks.
 *
 * Either way the respondent sees the filled grid and can fix it before
 * sending. Nothing is submitted for them.
 */
import { readCell, type GridRow } from './answers.ts';
import type { Question } from './schema.ts';

export type ImportResult = {
	rows: GridRow[];
	/** Share of the grid the rules could place, 0 to 1. Below 0.5 is worth asking the AI. */
	score: number;
	missingColumns: string[];
	missingRows: string[];
};

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** Lowercase letters and digits, with month names and 2026-03 style dates read as "mar". */
export function norm(s: string): string {
	const t = s.toLowerCase().trim();
	const iso = t.match(/^(\d{4})[-/](\d{1,2})$/);
	if (iso && +iso[2] >= 1 && +iso[2] <= 12) return MONTHS[+iso[2] - 1];
	const word = t.match(/^([a-z]{3,9})\.?(\s*[-']?\s*\d{2,4})?$/);
	if (word) {
		const m = MONTHS.find((mm) => word[1].startsWith(mm) && word[1].length <= 9);
		if (
			m &&
			(word[1].length === 3 ||
				/^(january|february|march|april|may|june|july|august|september|october|november|december|sept)$/.test(
					word[1]
				))
		)
			return m;
	}
	return t.replace(/[^a-z0-9]+/g, '');
}

function same(a: string, b: string): boolean {
	const x = norm(a);
	const y = norm(b);
	if (!x || !y) return false;
	if (x === y) return true;
	const [short, long] = x.length < y.length ? [x, y] : [y, x];
	return short.length >= 4 && long.startsWith(short);
}

/** CSV text as rows of cells (quotes, commas and newlines inside quotes, ; or tab separated). */
export function parseCsv(text: string): string[][] {
	const src = text.replace(/^\uFEFF/, '');
	const firstLine = src.split(/\r?\n/, 1)[0] ?? '';
	const sep = [',', ';', '\t'].reduce((best, s) =>
		firstLine.split(s).length > firstLine.split(best).length ? s : best
	);
	const rows: string[][] = [];
	let row: string[] = [];
	let cell = '';
	let quoted = false;
	for (let i = 0; i < src.length; i++) {
		const ch = src[i];
		if (quoted) {
			if (ch === '"' && src[i + 1] === '"') {
				cell += '"';
				i++;
			} else if (ch === '"') quoted = false;
			else cell += ch;
		} else if (ch === '"' && cell === '') quoted = true;
		else if (ch === sep) {
			row.push(cell);
			cell = '';
		} else if (ch === '\n' || ch === '\r') {
			if (ch === '\r' && src[i + 1] === '\n') i++;
			row.push(cell);
			rows.push(row);
			row = [];
			cell = '';
		} else cell += ch;
	}
	if (cell !== '' || row.length) {
		row.push(cell);
		rows.push(row);
	}
	return rows.map((r) => r.map((c) => c.trim())).filter((r) => r.some((c) => c !== ''));
}

export function mapTable(table: string[][], q: Question): ImportResult {
	const cols = q.columns;
	const fixed = q.rows.length > 0;
	const empty: ImportResult = {
		rows: [],
		score: 0,
		missingColumns: cols.map((c) => c.name),
		missingRows: [...q.rows]
	};
	if (!table.length || !cols.length) return empty;

	// The header row: the one among the first 15 that names the most columns.
	let headerAt = -1;
	let best = 0;
	table.slice(0, 15).forEach((r, i) => {
		const hits = cols.filter((c) => r.some((cell) => same(cell, c.name))).length;
		if (hits > best) {
			best = hits;
			headerAt = i;
		}
	});
	if (headerAt < 0) return empty;
	const header = table[headerAt];
	const at: Record<string, number> = {};
	for (const c of cols) {
		const exact = header.findIndex((h) => norm(h) === norm(c.name));
		const i = exact >= 0 ? exact : header.findIndex((h) => same(h, c.name));
		if (i >= 0) at[c.name] = i;
	}
	const body = table.slice(headerAt + 1);

	const fill = (src: string[]): GridRow => {
		const row: GridRow = {};
		for (const c of cols) row[c.name] = c.name in at ? readCell(c, src[at[c.name]]).value : null;
		return row;
	};

	let rows: GridRow[];
	let missingRows: string[] = [];
	if (fixed) {
		// The label column: the one whose cells match the most row labels.
		const width = Math.max(...body.map((r) => r.length), 0);
		let labelCol = -1;
		let labelHits = 0;
		for (let c = 0; c < width; c++) {
			if (Object.values(at).includes(c)) continue;
			const hits = q.rows.filter((l) => body.some((r) => same(r[c] ?? '', l))).length;
			if (hits > labelHits) {
				labelHits = hits;
				labelCol = c;
			}
		}
		rows = q.rows.map((label) => {
			const src = labelCol >= 0 ? body.find((r) => same(r[labelCol] ?? '', label)) : undefined;
			if (!src) missingRows.push(label);
			return {
				_row: label,
				...(src ? fill(src) : Object.fromEntries(cols.map((c) => [c.name, null])))
			};
		});
	} else {
		rows = body.map(fill).filter((r) => cols.some((c) => r[c.name] !== null));
		missingRows = [];
	}

	const colShare = Object.keys(at).length / cols.length;
	const rowShare = fixed
		? (q.rows.length - missingRows.length) / q.rows.length
		: rows.length
			? 1
			: 0;
	return {
		rows,
		score: Math.round(colShare * rowShare * 100) / 100,
		missingColumns: cols.filter((c) => !(c.name in at)).map((c) => c.name),
		missingRows
	};
}

// ------------------------------------------------------------------ AI

/** What the model is told: the grid it must fill, then the sheet as CSV. */
export function aiPrompt(q: Question, table: string[][]): { system: string; user: string } {
	const columns = q.columns
		.map(
			(c) =>
				`- "${c.name}": ${c.type}${c.options.length ? ` (one of: ${c.options.join(', ')})` : ''}`
		)
		.join('\n');
	const rows = q.rows.length
		? `The grid has exactly these rows, in this order, named in "_row": ${q.rows.map((r) => `"${r}"`).join(', ')}.`
		: 'The grid has one row per item in the sheet; leave out totals and blank lines.';
	const csv = table
		.slice(0, 80)
		.map((r) =>
			r
				.slice(0, 30)
				.map((c) => (/[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c))
				.join(',')
		)
		.join('\n');
	return {
		system:
			'You turn a spreadsheet into a fixed table. Answer with JSON only: {"rows": [ ... ]}. ' +
			'Each row is an object with the column names below as keys. Copy numbers as plain numbers ' +
			'without thousands separators. Convert units only when the column asks for a unit you can ' +
			'pick from its options; otherwise copy the value. Use null for anything the sheet does not ' +
			'say. Never invent numbers.',
		user: `Question: ${q.title}\n\nColumns:\n${columns}\n\n${rows}\n\nThe sheet:\n${csv}`
	};
}

/** The model's answer, cleaned by the same rules as a typed one. Throws when it isn't usable JSON. */
export function aiRows(q: Question, reply: string): GridRow[] {
	const json = reply.slice(reply.indexOf('{'), reply.lastIndexOf('}') + 1);
	const parsed = JSON.parse(json) as { rows?: unknown };
	if (!Array.isArray(parsed.rows)) throw new Error('The model did not return rows.');
	const input = parsed.rows.filter((r) => r && typeof r === 'object') as Record<string, unknown>[];
	const pick = (r: Record<string, unknown>, name: string) => {
		const key = Object.keys(r).find((k) => k === name) ?? Object.keys(r).find((k) => same(k, name));
		return key === undefined ? undefined : r[key];
	};
	const clean = (r: Record<string, unknown>): GridRow => {
		const row: GridRow = {};
		for (const c of q.columns) row[c.name] = readCell(c, pick(r, c.name)).value;
		return row;
	};
	if (!q.rows.length) return input.slice(0, 500).map(clean);
	return q.rows.map((label, i) => {
		const src =
			input.find((r) => typeof r._row === 'string' && same(r._row, label)) ?? input[i] ?? {};
		return { _row: label, ...clean(src) };
	});
}

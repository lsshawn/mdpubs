/**
 * Sheet notes: a markdown file whose tables are spreadsheets.
 *
 *   ---
 *   title: FY2026 S&G data
 *   mdpubs-sheet: true
 *   mdpubs-sheet-key: Code          # the column that names a row (default: the first)
 *   mdpubs-sheet-owner: Owner       # the column with the email of who fills the row
 *   mdpubs-sheet-periods: [Jan, Feb, Mar]   # the columns collected each period
 *   ---
 *
 *   ## Energy
 *
 *   | Code  | Metric       | Owner          | Jan | Feb | Total        |
 *   | ----- | ------------ | -------------- | --- | --- | ------------ |
 *   | C4(a) | Total energy | ops@acme.test  | 120 | 118 | =SUM(D2:E2)  |
 *
 * Every table is one sheet, named by the heading above it. Formulas are kept as
 * text in the file, so it stays a file you can edit in Neovim and diff in git:
 * one row per line. Everything that isn't a table is left byte for byte.
 *
 * Owner and periods are found by name when the frontmatter doesn't say: a
 * column called "Owner", and columns named like months (Jan, February,
 * 2026-03) or quarters (Q1).
 */

import { SheetEvaluator, display, formulaAfterRowDelete, shiftFormula } from './formula.ts';

export type SheetConfig = {
	enabled: boolean;
	/** Column name; null means the first column. */
	key: string | null;
	owner: string | null;
	periods: string[] | null;
};

export type SheetTable = {
	name: string;
	header: string[];
	/** The delimiter row's cells (`---`, `:--:`), kept so alignment survives a save. */
	align: string[];
	rows: string[][];
	/** Line range of the table in the document, [start, end). */
	start: number;
	end: number;
};

export type SheetDoc = {
	config: SheetConfig;
	tables: SheetTable[];
	lines: string[];
};

// ------------------------------------------------------------------ config

function frontmatterRange(lines: string[]): [number, number] | null {
	if (lines[0]?.trim() !== '---') return null;
	for (let i = 1; i < lines.length; i++) if (lines[i].trim() === '---') return [0, i];
	return null;
}

function inlineList(raw: string): string[] {
	return raw
		.trim()
		.replace(/^\[|\]$/g, '')
		.split(',')
		.map((s) => s.trim().replace(/^["']|["']$/g, ''))
		.filter(Boolean);
}

export function readConfig(content: string): SheetConfig {
	const lines = content.split('\n');
	const fm = frontmatterRange(lines);
	const cfg: SheetConfig = { enabled: false, key: null, owner: null, periods: null };
	if (!fm) return cfg;
	const block = lines.slice(fm[0] + 1, fm[1]);
	for (let i = 0; i < block.length; i++) {
		const m = block[i].match(/^\s*(mdpubs-sheet(?:-[a-z]+)?)\s*:\s*(.*)$/i);
		if (!m) continue;
		const value = m[2].replace(/\s+#.*$/, '').trim();
		switch (m[1].toLowerCase()) {
			case 'mdpubs-sheet':
				cfg.enabled = /^(true|yes|on)$/i.test(value);
				break;
			case 'mdpubs-sheet-key':
				cfg.key = value.replace(/^["']|["']$/g, '') || null;
				break;
			case 'mdpubs-sheet-owner':
				cfg.owner = value.replace(/^["']|["']$/g, '') || null;
				break;
			case 'mdpubs-sheet-periods': {
				if (value) cfg.periods = inlineList(value);
				else {
					// A YAML block list under the key.
					const items: string[] = [];
					for (let j = i + 1; j < block.length && /^\s+-\s*/.test(block[j]); j++) {
						items.push(
							block[j]
								.replace(/^\s+-\s*/, '')
								.trim()
								.replace(/^["']|["']$/g, '')
						);
					}
					cfg.periods = items;
				}
				break;
			}
		}
	}
	return cfg;
}

export const isSheet = (content: string | null | undefined) =>
	!!content && /mdpubs-sheet\s*:\s*(true|yes|on)/i.test(content) && readConfig(content).enabled;

// ------------------------------------------------------------------ tables

/** Split a table line on unescaped pipes, without the outer ones. */
export function splitRow(line: string): string[] {
	let s = line.trim();
	if (s.startsWith('|')) s = s.slice(1);
	if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
	const cells: string[] = [];
	let cur = '';
	for (let i = 0; i < s.length; i++) {
		if (s[i] === '\\' && s[i + 1] === '|') {
			cur += '|';
			i++;
		} else if (s[i] === '|') {
			cells.push(cur.trim());
			cur = '';
		} else cur += s[i];
	}
	cells.push(cur.trim());
	return cells;
}

const DELIM = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/;
const escapeCell = (v: string) => v.replace(/\r?\n/g, ' ').replace(/\|/g, '\\|');

export function parseSheet(content: string): SheetDoc {
	const lines = content.split('\n');
	const fm = frontmatterRange(lines);
	const tables: SheetTable[] = [];
	let heading: string | null = null;
	let fenced = false;
	for (let i = fm ? fm[1] + 1 : 0; i < lines.length; i++) {
		const line = lines[i];
		if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
		if (fenced) continue;
		const h = line.match(/^#{1,6}\s+(.+?)\s*#*\s*$/);
		if (h) {
			heading = h[1];
			continue;
		}
		if (line.trim().startsWith('|') && DELIM.test(lines[i + 1] ?? '')) {
			const header = splitRow(line);
			const align = splitRow(lines[i + 1]);
			const rows: string[][] = [];
			let j = i + 2;
			for (; j < lines.length && lines[j].trim().startsWith('|'); j++) {
				const cells = splitRow(lines[j]);
				rows.push(header.map((_, c) => cells[c] ?? ''));
			}
			tables.push({
				name: heading ?? `Sheet ${tables.length + 1}`,
				header,
				align: header.map((_, c) => align[c] ?? '---'),
				rows,
				start: i,
				end: j
			});
			heading = null;
			i = j - 1;
		}
	}
	return { config: readConfig(content), tables, lines };
}

/**
 * A table's lines. A row whose cells didn't change keeps its original line, so
 * someone's hand-aligned table in Neovim stays as they wrote it, and an edit on
 * the web changes only the rows it touched (and so syncs and merges per row).
 */
function tableLines(t: SheetTable, original: string[]): string[] {
	const width = t.header.length;
	const keyOf = (cells: string[]) =>
		JSON.stringify(Array.from({ length: width }, (_, c) => cells[c] ?? ''));
	const pool: Record<string, string[]> = {};
	for (const line of original) (pool[keyOf(splitRow(line))] ??= []).push(line);
	const line = (cells: string[]) =>
		pool[keyOf(cells)]?.shift() ?? `| ${cells.map(escapeCell).join(' | ')} |`;
	const head = line(t.header);
	const delim =
		original[1] && splitRow(original[1]).join('|') === t.align.join('|')
			? original[1]
			: `| ${t.align.join(' | ')} |`;
	return [head, delim, ...t.rows.map(line)];
}

/** The document with every table rewritten from its model. Other lines are untouched. */
export function serializeSheet(doc: SheetDoc): string {
	const out: string[] = [];
	let at = 0;
	for (const t of doc.tables) {
		out.push(...doc.lines.slice(at, t.start), ...tableLines(t, doc.lines.slice(t.start, t.end)));
		at = t.end;
	}
	out.push(...doc.lines.slice(at));
	return out.join('\n');
}

// ------------------------------------------------------------------ columns

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const looksLikePeriod = (name: string) => {
	const n = name.trim().toLowerCase();
	return (
		MONTHS.some((m) => n === m || (n.startsWith(m) && /^[a-z]+\.?(\s+\d{2,4})?$/.test(n))) ||
		/^\d{4}-\d{2}$/.test(n) ||
		/^q[1-4](\s+\d{2,4})?$/.test(n)
	);
};

const findCol = (t: SheetTable, name: string | null) =>
	name ? t.header.findIndex((h) => h.trim().toLowerCase() === name.trim().toLowerCase()) : -1;

export function keyCol(doc: SheetDoc, t: SheetTable): number {
	const i = findCol(t, doc.config.key);
	return i >= 0 ? i : 0;
}

export function ownerCol(doc: SheetDoc, t: SheetTable): number {
	const i = findCol(t, doc.config.owner);
	return i >= 0 ? i : findCol(t, 'Owner');
}

export function periodCols(doc: SheetDoc, t: SheetTable): number[] {
	const named = doc.config.periods;
	if (named?.length) return named.map((p) => findCol(t, p)).filter((i) => i >= 0);
	return t.header.map((h, i) => (looksLikePeriod(h) ? i : -1)).filter((i) => i >= 0);
}

// ------------------------------------------------------------------ evaluation

export function evaluator(t: SheetTable) {
	return new SheetEvaluator((r, c) => t.rows[r]?.[c], t.rows.length, t.header.length);
}

/** Every cell's shown text, formulas computed. */
export function computed(t: SheetTable): string[][] {
	const ev = evaluator(t);
	return t.rows.map((row, r) => row.map((_, c) => display(ev.value(r, c))));
}

/**
 * The markdown with every formula replaced by its value: what a published sheet
 * note renders, so readers see totals rather than `=SUM(...)`.
 */
export function withComputedValues(content: string): string {
	const doc = parseSheet(content);
	if (!doc.tables.some((t) => t.rows.some((r) => r.some((c) => c.trim().startsWith('=')))))
		return content;
	return serializeSheet({
		...doc,
		tables: doc.tables.map((t) => ({ ...t, rows: computed(t) }))
	});
}

// ------------------------------------------------------------------ edits

/**
 * A row, by the value in its key column when it has one, else by position.
 * Edits address rows this way so they still land on the right row after
 * someone else added or deleted rows above it.
 */
export type RowRef = { key?: string; index: number };

export type SheetOp =
	| { t: 'set'; sheet: number; row: RowRef; col: string; value: string }
	| { t: 'addRow'; sheet: number; values?: Record<string, string> }
	| { t: 'deleteRow'; sheet: number; row: RowRef }
	| { t: 'addCol'; sheet: number; name: string };

export function rowRef(doc: SheetDoc, sheet: number, index: number): RowRef {
	const t = doc.tables[sheet];
	const key = t?.rows[index]?.[keyCol(doc, t)]?.trim();
	return key ? { key, index } : { index };
}

export function findRow(doc: SheetDoc, sheet: number, ref: RowRef): number {
	const t = doc.tables[sheet];
	if (!t) return -1;
	if (ref.key) {
		const k = keyCol(doc, t);
		const hits = t.rows.map((r, i) => (r[k]?.trim() === ref.key ? i : -1)).filter((i) => i >= 0);
		if (hits.length === 1) return hits[0];
		// Duplicate keys: the one nearest where the editor saw it.
		if (hits.length > 1)
			return hits.reduce((a, b) => (Math.abs(b - ref.index) < Math.abs(a - ref.index) ? b : a));
		return -1;
	}
	return ref.index >= 0 && ref.index < t.rows.length ? ref.index : -1;
}

/**
 * Apply edits to a sheet, in place. Edits whose row or column no longer exists
 * (someone deleted it meanwhile) are returned as skipped, never applied to the
 * wrong cell.
 */
export function applyOps(doc: SheetDoc, ops: SheetOp[]): { applied: number; skipped: SheetOp[] } {
	let applied = 0;
	const skipped: SheetOp[] = [];
	for (const op of ops) {
		const t = doc.tables[op.sheet];
		if (!t) {
			skipped.push(op);
			continue;
		}
		if (op.t === 'set') {
			const r = findRow(doc, op.sheet, op.row);
			const c = findCol(t, op.col);
			if (r < 0 || c < 0) {
				skipped.push(op);
				continue;
			}
			t.rows[r][c] = op.value.replace(/\r?\n/g, ' ');
		} else if (op.t === 'addRow') {
			// Formulas follow the row above, as an Excel table fills them down.
			const above = t.rows[t.rows.length - 1];
			const row = t.header.map((h, c) => {
				const given = op.values?.[h];
				if (given !== undefined) return given;
				const f = above?.[c];
				return f?.trim().startsWith('=') ? shiftFormula(f, 1, 0) : '';
			});
			t.rows.push(row);
		} else if (op.t === 'deleteRow') {
			const r = findRow(doc, op.sheet, op.row);
			if (r < 0) {
				skipped.push(op);
				continue;
			}
			t.rows.splice(r, 1);
			t.rows = t.rows.map((row) =>
				row.map((cell) => (cell.trim().startsWith('=') ? formulaAfterRowDelete(cell, r) : cell))
			);
		} else if (op.t === 'addCol') {
			const name = op.name.trim();
			if (!name || findCol(t, name) >= 0) {
				skipped.push(op);
				continue;
			}
			t.header.push(name);
			t.align.push('---');
			for (const row of t.rows) row.push('');
		}
		applied++;
	}
	return { applied, skipped };
}

// ------------------------------------------------------------------ collection

export const normEmail = (s: string) =>
	s
		.trim()
		.replace(/^.*<([^>]+)>.*$/, '$1')
		.toLowerCase();

/** Rows a person fills: their email is in the row's owner cell (several allowed, comma-separated). */
export function rowsOwnedBy(doc: SheetDoc, sheet: number, email: string): number[] {
	const t = doc.tables[sheet];
	const o = t ? ownerCol(doc, t) : -1;
	if (o < 0) return [];
	const me = normEmail(email);
	return t.rows
		.map((r, i) => (r[o].split(/[,;]/).map(normEmail).includes(me) ? i : -1))
		.filter((i) => i >= 0);
}

export type PeriodStatus = {
	sheet: number;
	period: string;
	owners: { email: string; rows: number; filled: number }[];
};

/** For one period column: each owner's rows and how many are filled. */
export function periodStatus(doc: SheetDoc, period: string): PeriodStatus[] {
	const out: PeriodStatus[] = [];
	doc.tables.forEach((t, sheet) => {
		const o = ownerCol(doc, t);
		const p = findCol(t, period);
		if (o < 0 || p < 0) return;
		const by = new Map<string, { rows: number; filled: number }>();
		for (const row of t.rows) {
			for (const email of row[o].split(/[,;]/).map(normEmail).filter(Boolean)) {
				const s = by.get(email) ?? { rows: 0, filled: 0 };
				s.rows++;
				if (row[p].trim() !== '') s.filled++;
				by.set(email, s);
			}
		}
		out.push({ sheet, period, owners: [...by].map(([email, s]) => ({ email, ...s })) });
	});
	return out;
}

/** Period names across all tables, in order, without repeats. */
export function allPeriods(doc: SheetDoc): string[] {
	const seen = new Set<string>();
	for (const t of doc.tables) for (const c of periodCols(doc, t)) seen.add(t.header[c]);
	return [...seen];
}

/** Everyone named in any owner column, once each. */
export function allOwners(doc: SheetDoc): string[] {
	const seen = new Set<string>();
	for (const t of doc.tables) {
		const o = ownerCol(doc, t);
		if (o < 0) continue;
		for (const row of t.rows)
			for (const e of row[o].split(/[,;]/).map(normEmail))
				if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) seen.add(e);
	}
	return [...seen];
}

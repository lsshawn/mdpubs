/**
 * What a form answer may look like, and how it reads back.
 *
 *   text, long, email, date, dropdown   string
 *   number                              number
 *   choice                              string, or string[] when multiple
 *   yesno                               boolean
 *   rating, scale                       integer between min and max
 *   grid                                GridRow[]: { _row?: label, [column]: string | number | null }
 *   file                                FileRef[]
 *
 * checkAnswers is the gate on the server: whatever the browser sends is
 * rebuilt from these rules, and anything else is dropped or refused. The
 * browser runs it too, so a respondent sees the same message before sending.
 */
import type { FormDef, GridColumn, Question } from './schema.ts';

export type Cell = string | number | null;
export type GridRow = Record<string, Cell> & { _row?: string };
export type FileRef = { key: string; name: string; size: number; type: string };
export type Answer = string | number | boolean | string[] | GridRow[] | FileRef[];
export type Answers = Record<string, Answer>;

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export const isEmail = (s: string) => EMAIL.test(s.trim());

/** A number as people type it: commas, spaces, a trailing %. Null when it isn't one. */
export function readNumber(v: unknown): number | null {
	if (typeof v === 'number') return Number.isFinite(v) ? v : null;
	if (typeof v !== 'string') return null;
	const s = v.trim().replace(/[,\s]/g, '').replace(/%$/, '');
	if (!/^-?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/.test(s)) return null;
	return Number(s);
}

export function isBlank(v: unknown): boolean {
	if (v === undefined || v === null) return true;
	if (typeof v === 'string') return v.trim() === '';
	if (Array.isArray(v)) {
		return v.every((x) =>
			x && typeof x === 'object' && !('key' in x)
				? Object.entries(x).every(([k, c]) => k === '_row' || isBlank(c))
				: isBlank(x)
		);
	}
	return false;
}

/** Whether a question shows, given the answers so far. Hidden questions are never required. */
export function isVisible(q: Question, answers: Answers): boolean {
	const c = q.showIf;
	if (!c) return true;
	const a = answers[c.id];
	if (c.op === 'answered') return !isBlank(a);
	const values = Array.isArray(a)
		? (a as unknown[]).map(String)
		: a === undefined
			? []
			: [typeof a === 'boolean' ? (a ? 'yes' : 'no') : String(a)];
	const hit = values.some((v) => v.toLowerCase() === c.value.toLowerCase());
	if (c.op === '!=') return !hit;
	return hit;
}

// ------------------------------------------------------------------ cells

/** One grid cell, cleaned. A select matches its options ignoring case ("kwh" is "kWh"). */
export function readCell(col: GridColumn, v: unknown): { value: Cell; error?: string } {
	if (v === undefined || v === null || (typeof v === 'string' && v.trim() === ''))
		return { value: null };
	const s = String(v).trim();
	switch (col.type) {
		case 'number':
		case 'percent': {
			const n = readNumber(s);
			return n === null ? { value: s, error: `${col.name} must be a number` } : { value: n };
		}
		case 'integer': {
			const n = readNumber(s);
			return n === null || !Number.isInteger(n)
				? { value: s, error: `${col.name} must be a whole number` }
				: { value: n };
		}
		case 'date':
			return DATE.test(s) ? { value: s } : { value: s, error: `${col.name} must be a date` };
		case 'select': {
			const hit = col.options.find(
				(o) => o.toLowerCase() === s.toLowerCase() || o.replace(/\s/g, '') === s.replace(/\s/g, '')
			);
			return hit !== undefined
				? { value: hit }
				: { value: s, error: `${col.name} must be one of ${col.options.join(', ')}` };
		}
		default:
			return { value: s.slice(0, 2000) };
	}
}

// ------------------------------------------------------------------ one answer

export function checkAnswer(q: Question, raw: unknown): { value?: Answer; error?: string } {
	if (q.type === 'statement') return {};
	if (isBlank(raw)) return q.required ? { error: 'This one is required.' } : {};
	switch (q.type) {
		case 'text':
		case 'long': {
			if (typeof raw !== 'string') return { error: 'Type an answer.' };
			const max = q.type === 'text' ? 1000 : 20_000;
			return { value: raw.trim().slice(0, max) };
		}
		case 'email':
			return typeof raw === 'string' && isEmail(raw)
				? { value: raw.trim().toLowerCase() }
				: { error: 'That email address looks wrong.' };
		case 'date':
			return typeof raw === 'string' && DATE.test(raw.trim())
				? { value: raw.trim() }
				: { error: 'Pick a date.' };
		case 'number': {
			const n = readNumber(raw);
			if (n === null) return { error: 'Type a number.' };
			if (q.min !== null && n < q.min) return { error: `The smallest is ${q.min}.` };
			if (q.max !== null && n > q.max) return { error: `The largest is ${q.max}.` };
			return { value: n };
		}
		case 'rating':
		case 'scale': {
			const n = readNumber(raw);
			if (n === null || !Number.isInteger(n) || n < (q.min ?? 1) || n > (q.max ?? 5))
				return { error: `Pick ${q.min ?? 1} to ${q.max ?? 5}.` };
			return { value: n };
		}
		case 'yesno':
			if (typeof raw === 'boolean') return { value: raw };
			if (raw === 'yes' || raw === 'true') return { value: true };
			if (raw === 'no' || raw === 'false') return { value: false };
			return { error: 'Pick yes or no.' };
		case 'dropdown':
		case 'choice': {
			const picked = (Array.isArray(raw) ? raw : [raw])
				.map((v) => String(v).trim())
				.filter(Boolean);
			if (!q.multiple && picked.length > 1) return { error: 'Pick one.' };
			const clean: string[] = [];
			for (const p of picked) {
				const hit = q.options.find((o) => o.toLowerCase() === p.toLowerCase());
				if (hit) clean.push(hit);
				else if (q.other && q.type === 'choice') clean.push(p.slice(0, 500));
				else return { error: `"${p}" isn't one of the options.` };
			}
			const unique = [...new Set(clean)];
			if (!unique.length) return q.required ? { error: 'This one is required.' } : {};
			return { value: q.multiple ? unique : unique[0] };
		}
		case 'grid':
			return checkGrid(q, raw);
		case 'file': {
			if (!Array.isArray(raw)) return { error: 'Upload a file.' };
			const files = raw
				.filter(
					(f): f is FileRef =>
						!!f &&
						typeof f === 'object' &&
						typeof (f as FileRef).key === 'string' &&
						typeof (f as FileRef).name === 'string'
				)
				.map((f) => ({
					key: f.key,
					name: f.name.slice(0, 200),
					size: Number(f.size) || 0,
					type: String(f.type || '').slice(0, 100)
				}));
			if (files.length > q.maxFiles) return { error: `Up to ${q.maxFiles} files.` };
			if (!files.length) return q.required ? { error: 'Upload a file.' } : {};
			return { value: files };
		}
	}
}

function checkGrid(q: Question, raw: unknown): { value?: Answer; error?: string } {
	if (!Array.isArray(raw)) return { error: 'Fill in the table.' };
	const fixed = q.rows.length > 0;
	const input = raw.filter((r) => r && typeof r === 'object') as Record<string, unknown>[];
	if (!fixed && input.length > 500) return { error: 'Up to 500 rows.' };
	const out: GridRow[] = [];
	const problems: string[] = [];
	const source = fixed
		? q.rows.map(
				(label) =>
					input.find((r) => String(r._row ?? '').toLowerCase() === label.toLowerCase()) ?? {
						_row: label
					}
			)
		: input;
	source.forEach((r, i) => {
		const row: GridRow = {};
		if (fixed) row._row = q.rows[i];
		let any = false;
		for (const col of q.columns) {
			const { value, error } = readCell(col, r[col.name]);
			row[col.name] = value;
			if (value !== null) any = true;
			if (error) problems.push(`${fixed ? q.rows[i] : `Row ${i + 1}`}: ${error}`);
		}
		if (fixed || any) {
			for (const col of q.columns)
				if (col.required && any && row[col.name] === null)
					problems.push(`${fixed ? q.rows[i] : `Row ${i + 1}`}: ${col.name} is required`);
			out.push(row);
		}
	});
	if (problems.length) return { error: problems.slice(0, 3).join('. ') + '.' };
	if (isBlank(out)) return q.required ? { error: 'Fill in the table.' } : {};
	return { value: out };
}

// ------------------------------------------------------------------ a whole response

/**
 * Every answer checked against the form. Answers to hidden questions and to
 * questions that no longer exist are dropped. `errors` maps question id to the
 * message to show under it.
 */
export function checkAnswers(
	form: FormDef,
	input: Record<string, unknown>
): { answers: Answers; errors: Record<string, string> } {
	const answers: Answers = {};
	const errors: Record<string, string> = {};
	for (const q of form.questions) {
		if (!isVisible(q, answers)) continue;
		const { value, error } = checkAnswer(q, input[q.id]);
		if (error) errors[q.id] = error;
		else if (value !== undefined) answers[q.id] = value;
	}
	return { answers, errors };
}

// ------------------------------------------------------------------ reading back

/** An answer as one line of text: for lists, emails and the summary. */
export function answerText(q: Question, a: Answer | undefined): string {
	if (a === undefined || isBlank(a)) return '';
	if (typeof a === 'boolean') return a ? 'Yes' : 'No';
	if (q.type === 'rating') return `${a} of ${q.max}`;
	if (q.type === 'number' && q.unit) return `${a} ${q.unit}`;
	if (q.type === 'file') return (a as FileRef[]).map((f) => f.name).join(', ');
	if (q.type === 'grid') {
		const rows = a as GridRow[];
		return rows
			.map((r, i) => {
				const cells = q.columns
					.filter((c) => r[c.name] !== null && r[c.name] !== undefined)
					.map((c) => `${c.name} ${r[c.name]}`)
					.join(', ');
				return `${r._row ?? `Row ${i + 1}`}: ${cells || 'blank'}`;
			})
			.join('; ');
	}
	if (Array.isArray(a)) return a.join(', ');
	return String(a);
}

/**
 * A response as flat columns, for CSV. A grid spreads into one column per
 * cell (`energy / Electricity / Jan`), or per row number when rows are open.
 */
export function flatColumns(form: FormDef, responses: Answers[]): string[] {
	const cols: string[] = [];
	for (const q of form.questions) {
		if (q.type === 'statement') continue;
		if (q.type !== 'grid') {
			cols.push(q.id);
			continue;
		}
		const labels = q.rows.length
			? q.rows
			: Array.from(
					{
						length: Math.max(
							0,
							...responses.map((r) => (Array.isArray(r[q.id]) ? (r[q.id] as GridRow[]).length : 0))
						)
					},
					(_, i) => String(i + 1)
				);
		for (const label of labels)
			for (const c of q.columns) cols.push(`${q.id} / ${label} / ${c.name}`);
	}
	return cols;
}

export function flatRow(form: FormDef, a: Answers): Record<string, string> {
	const out: Record<string, string> = {};
	for (const q of form.questions) {
		if (q.type === 'statement') continue;
		if (q.type !== 'grid') {
			out[q.id] = q.type === 'rating' ? String(a[q.id] ?? '') : answerText(q, a[q.id]);
			continue;
		}
		const rows = (Array.isArray(a[q.id]) ? a[q.id] : []) as GridRow[];
		rows.forEach((r, i) => {
			const label = q.rows.length ? (r._row ?? q.rows[i]) : String(i + 1);
			for (const c of q.columns) {
				const v = r[c.name];
				out[`${q.id} / ${label} / ${c.name}`] = v === null || v === undefined ? '' : String(v);
			}
		});
	}
	return out;
}

/** One CSV field: quoted when it needs to be, and guarded against spreadsheet formulas. */
export function csvField(v: string): string {
	const safe = /^[=+\-@\t\r]/.test(v) && readNumber(v) === null ? `'${v}` : v;
	return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

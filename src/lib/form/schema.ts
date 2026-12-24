/**
 * Form notes: a markdown file that is a questionnaire.
 *
 *   ---
 *   title: Supplier sustainability questionnaire
 *   mdpubs-form: true
 *   mdpubs-form-email: required      # ask for the respondent's email: required | optional | off
 *   mdpubs-form-edit: true           # respondents may change their answers later (default true)
 *   mdpubs-form-one-per-email: true  # a second submit from the same email updates the first
 *   mdpubs-form-invite-only: false   # only people with an invite link may answer
 *   mdpubs-form-closed: false        # stop taking answers
 *   mdpubs-form-hidden: [ref, site]  # values passed in the link (?ref=…) and kept with the answers
 *   mdpubs-form-submit: Send my answers
 *   mdpubs-form-thanks: Thank you. We'll be in touch.
 *   ---
 *
 *   Text before the first question is the welcome screen.
 *
 *   ## How would you rate our onboarding? {#onboarding}
 *   type: rating
 *   max: 5
 *   required: true
 *
 *   Anything after the settings lines is help text under the question.
 *
 *   ## Monthly energy use {#energy}
 *   type: grid
 *   rows: Electricity, Diesel
 *   columns:
 *   - Jan: number
 *   - Unit: select(kWh, MWh, L)
 *   import: true
 *
 *   ## Your numbers this month {#numbers}
 *   type: grid
 *   sheet: k3x9q2ab        # a sheet note's id: rows come from it, answers go back into it
 *   period: Feb            # optional; else the first month the person hasn't filled
 *
 * Every `##` heading is one question; `{#id}` names it (else the heading,
 * slugified). Settings are `key: value` lines right under the heading. A list
 * after the settings is the options of a choice. Unknown keys stay in the help
 * text, so a sentence like "Note: …" is never eaten.
 *
 * Pure: no DOM, no server. The same parse runs in the browser (to show the
 * form) and on the server (to check what comes back).
 */

export const QUESTION_TYPES = [
	'text',
	'long',
	'email',
	'number',
	'date',
	'choice',
	'dropdown',
	'yesno',
	'rating',
	'scale',
	'grid',
	'file',
	'statement'
] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];

export const CELL_TYPES = ['text', 'number', 'integer', 'percent', 'date', 'select'] as const;
export type CellType = (typeof CELL_TYPES)[number];

export type GridColumn = { name: string; type: CellType; options: string[]; required: boolean };

export type Condition = { id: string; op: '=' | '!=' | 'includes' | 'answered'; value: string };

export type Question = {
	id: string;
	title: string;
	type: QuestionType;
	required: boolean;
	/** Help text under the title, as markdown. */
	help: string;
	placeholder: string;
	options: string[];
	multiple: boolean;
	other: boolean;
	min: number | null;
	max: number | null;
	/** Scale end labels, low then high. */
	labels: string[];
	unit: string;
	/** Grid: fixed row labels. Empty means the respondent adds rows. */
	rows: string[];
	columns: GridColumn[];
	/** Grid: offer "Upload Excel or CSV" to fill it. */
	import: boolean;
	/**
	 * Grid: a sheet note's id. The grid's rows become the respondent's own rows
	 * in that sheet (by its Owner column), and their answers are written back
	 * into its column for `period`. Filled in on the server (src/lib/server/form-sheet.ts).
	 */
	sheet: string;
	period: string;
	/** File: accepted extensions, like [".pdf", ".xlsx"]. */
	accept: string[];
	/** File: most files; size limit is per file, in MB. */
	maxFiles: number;
	maxMb: number;
	showIf: Condition | null;
};

export type FormConfig = {
	enabled: boolean;
	email: 'required' | 'optional' | 'off';
	edit: boolean;
	onePerEmail: boolean;
	inviteOnly: boolean;
	closed: boolean;
	hidden: string[];
	submit: string;
	thanks: string;
};

export type FormDef = {
	title: string;
	config: FormConfig;
	/** The welcome screen, as markdown. */
	intro: string;
	questions: Question[];
	/** Problems found while reading, for the author (never shown to respondents). */
	warnings: string[];
};

// ------------------------------------------------------------------ helpers

const unquote = (s: string) => s.trim().replace(/^["']|["']$/g, '');

function inlineList(raw: string): string[] {
	return raw
		.trim()
		.replace(/^\[|\]$/g, '')
		.split(',')
		.map(unquote)
		.filter(Boolean);
}

const truthy = (v: string) => /^(true|yes|on|1)$/i.test(v.trim());

export function slugify(s: string): string {
	return (
		s
			.toLowerCase()
			.normalize('NFKD')
			.replace(/[\u0300-\u036f]/g, '')
			.replace(/[^a-z0-9]+/g, '-')
			.replace(/^-+|-+$/g, '')
			.slice(0, 48) || 'question'
	);
}

function splitFrontmatter(content: string): { fm: string[]; body: string[] } {
	const lines = content.replace(/\r\n?/g, '\n').split('\n');
	if (lines[0]?.trim() === '---') {
		for (let i = 1; i < lines.length; i++)
			if (lines[i].trim() === '---') return { fm: lines.slice(1, i), body: lines.slice(i + 1) };
	}
	return { fm: [], body: lines };
}

/** `- item` lines under a `key:` with no value in the frontmatter. */
function fmValue(fm: string[], key: string): string | string[] | null {
	for (let i = 0; i < fm.length; i++) {
		const m = fm[i].match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
		if (!m || m[1].toLowerCase() !== key) continue;
		const v = m[2].replace(/\s+#.*$/, '').trim();
		if (v) return v.startsWith('[') ? inlineList(v) : unquote(v);
		const items: string[] = [];
		for (let j = i + 1; j < fm.length && /^\s+-\s*/.test(fm[j]); j++)
			items.push(unquote(fm[j].replace(/^\s+-\s*/, '')));
		return items;
	}
	return null;
}

export function readFormConfig(content: string): FormConfig & { title: string } {
	const { fm } = splitFrontmatter(content);
	const str = (k: string, d = '') => {
		const v = fmValue(fm, k);
		return typeof v === 'string' ? v : d;
	};
	const bool = (k: string, d: boolean) => {
		const v = fmValue(fm, k);
		return typeof v === 'string' ? truthy(v) : d;
	};
	const email = str('mdpubs-form-email', 'required').toLowerCase();
	const hidden = fmValue(fm, 'mdpubs-form-hidden');
	return {
		title: str('title', 'Untitled form'),
		enabled: bool('mdpubs-form', false),
		email: email === 'off' || email === 'optional' ? email : 'required',
		edit: bool('mdpubs-form-edit', true),
		onePerEmail: bool('mdpubs-form-one-per-email', false),
		inviteOnly: bool('mdpubs-form-invite-only', false),
		closed: bool('mdpubs-form-closed', false),
		hidden: (Array.isArray(hidden) ? hidden : typeof hidden === 'string' ? inlineList(hidden) : [])
			.map((h) => h.replace(/[^A-Za-z0-9_-]/g, ''))
			.filter(Boolean),
		submit: str('mdpubs-form-submit', 'Submit'),
		thanks: str('mdpubs-form-thanks', 'Thanks. Your answers are in.')
	};
}

export const isForm = (content: string | null | undefined) =>
	!!content && /mdpubs-form\s*:\s*(true|yes|on)/i.test(content) && readFormConfig(content).enabled;

// ------------------------------------------------------------------ questions

const KEYS = new Set([
	'type',
	'required',
	'placeholder',
	'options',
	'multiple',
	'other',
	'min',
	'max',
	'labels',
	'unit',
	'rows',
	'columns',
	'import',
	'sheet',
	'period',
	'accept',
	'max-files',
	'max-mb',
	'show-if'
]);

const TYPE_ALIASES: Record<string, QuestionType> = {
	short: 'text',
	'short-text': 'text',
	paragraph: 'long',
	'long-text': 'long',
	textarea: 'long',
	'multiple-choice': 'choice',
	checkbox: 'choice',
	checkboxes: 'choice',
	radio: 'choice',
	select: 'dropdown',
	'yes-no': 'yesno',
	boolean: 'yesno',
	stars: 'rating',
	nps: 'scale',
	'opinion-scale': 'scale',
	likert: 'scale',
	table: 'grid',
	matrix: 'grid',
	upload: 'file',
	info: 'statement'
};

/** `Jan: number`, `Unit: select(kWh, MWh)`, `Notes` (text), `Total: number*` (required). */
export function parseColumn(raw: string): GridColumn {
	const m = raw.match(/^(.+?)\s*:\s*([a-z]+)\s*(?:\((.*)\))?\s*(\*)?\s*$/i);
	if (!m) return { name: unquote(raw), type: 'text', options: [], required: false };
	const t = m[2].toLowerCase();
	const type = (CELL_TYPES as readonly string[]).includes(t)
		? (t as CellType)
		: t === 'dropdown' || t === 'unit'
			? 'select'
			: t === 'int'
				? 'integer'
				: 'text';
	return {
		name: unquote(m[1]),
		type,
		options: m[3] ? inlineList(m[3]) : [],
		required: !!m[4]
	};
}

function parseCondition(raw: string): Condition | null {
	const s = raw.trim();
	let m = s.match(/^([A-Za-z0-9_-]+)\s+(includes|contains)\s+(.+)$/i);
	if (m) return { id: m[1], op: 'includes', value: unquote(m[3]) };
	m = s.match(/^([A-Za-z0-9_-]+)\s*(!=|=)\s*(.+)$/);
	if (m) return { id: m[1], op: m[2] as '=' | '!=', value: unquote(m[3]) };
	m = s.match(/^([A-Za-z0-9_-]+)\s+(is\s+)?answered$/i);
	if (m) return { id: m[1], op: 'answered', value: '' };
	return null;
}

const num = (v: string | undefined) => {
	if (v === undefined || v.trim() === '') return null;
	const n = Number(v);
	return Number.isFinite(n) ? n : null;
};

export function parseForm(content: string): FormDef {
	const cfg = readFormConfig(content);
	const { body } = splitFrontmatter(content);
	const warnings: string[] = [];
	const intro: string[] = [];
	const blocks: { heading: string; lines: string[] }[] = [];
	let fenced = false;
	for (const line of body) {
		if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
		const h = !fenced && line.match(/^##\s+(.+?)\s*#*\s*$/);
		if (h) blocks.push({ heading: h[1], lines: [] });
		else if (blocks.length) blocks[blocks.length - 1].lines.push(line);
		else intro.push(line);
	}

	const seen = new Set<string>();
	const questions: Question[] = blocks.map((b) => {
		const idMatch = b.heading.match(/\s*\{#([A-Za-z0-9_-]+)\}\s*$/);
		const title = b.heading.replace(/\s*\{#[A-Za-z0-9_-]+\}\s*$/, '').trim();
		let id = idMatch ? idMatch[1] : slugify(title);
		if (seen.has(id)) {
			let n = 2;
			while (seen.has(`${id}-${n}`)) n++;
			warnings.push(`Two questions are called "${id}"; the second is ${id}-${n}.`);
			id = `${id}-${n}`;
		}
		seen.add(id);

		// Settings: known `key: value` lines at the top, each optionally followed by a list.
		const attrs: Record<string, string> = {};
		const lists: Record<string, string[]> = {};
		let i = 0;
		while (i < b.lines.length && b.lines[i].trim() === '') i++;
		for (; i < b.lines.length; i++) {
			const m = b.lines[i].match(/^([a-z][a-z-]*)\s*:\s*(.*)$/i);
			if (!m || !KEYS.has(m[1].toLowerCase())) break;
			const key = m[1].toLowerCase();
			attrs[key] = m[2].trim();
			if (!attrs[key]) {
				const items: string[] = [];
				while (i + 1 < b.lines.length && /^\s*[-*]\s+/.test(b.lines[i + 1]))
					items.push(b.lines[++i].replace(/^\s*[-*]\s+/, '').trim());
				lists[key] = items;
			}
		}
		// A bare list right after the settings: the options.
		while (i < b.lines.length && b.lines[i].trim() === '') i++;
		const bare: string[] = [];
		if (!lists.options && !attrs.options) {
			for (; i < b.lines.length && /^\s*[-*]\s+/.test(b.lines[i]); i++)
				bare.push(b.lines[i].replace(/^\s*[-*]\s+/, '').trim());
		}
		const help = b.lines.slice(i).join('\n').trim();

		const list = (key: string) => lists[key] ?? (attrs[key] ? inlineList(attrs[key]) : []);
		const rawType = (attrs.type || '').toLowerCase();
		const options = list('options').length ? list('options') : bare;
		let type: QuestionType =
			((QUESTION_TYPES as readonly string[]).includes(rawType)
				? (rawType as QuestionType)
				: TYPE_ALIASES[rawType]) ?? (options.length ? 'choice' : 'text');
		if (
			rawType &&
			!(QUESTION_TYPES as readonly string[]).includes(rawType) &&
			!TYPE_ALIASES[rawType]
		)
			warnings.push(`"${title}": unknown type "${rawType}", shown as ${type}.`);
		if (['checkbox', 'checkboxes'].includes(rawType)) attrs.multiple ||= 'true';
		if (rawType === 'nps') {
			attrs.min ||= '0';
			attrs.max ||= '10';
		}

		const columns = list('columns').map(parseColumn);
		// A sheet grid gets its rows and column from the sheet, on the server.
		if (type === 'grid' && !columns.length && !attrs.sheet) {
			warnings.push(`"${title}": a grid needs columns, shown as a text answer.`);
			type = 'long';
		}
		if ((type === 'choice' || type === 'dropdown') && !options.length) {
			warnings.push(`"${title}": a ${type} needs options, shown as a text answer.`);
			type = 'text';
		}
		const showIf = attrs['show-if'] ? parseCondition(attrs['show-if']) : null;
		if (attrs['show-if'] && !showIf)
			warnings.push(`"${title}": couldn't read show-if "${attrs['show-if']}".`);

		const defMax = type === 'rating' ? 5 : type === 'scale' ? 5 : null;
		const defMin = type === 'rating' ? 1 : type === 'scale' ? 1 : null;
		let min = num(attrs.min) ?? defMin;
		let max = num(attrs.max) ?? defMax;
		if (type === 'rating') max = Math.max(2, Math.min(10, Math.round(max ?? 5)));
		if (type === 'scale') {
			min = Math.max(0, Math.min(1, Math.round(min ?? 1)));
			max = Math.max(min + 1, Math.min(10, Math.round(max ?? 5)));
		}

		return {
			id,
			title,
			type,
			required: type === 'statement' ? false : truthy(attrs.required ?? 'false'),
			help,
			placeholder: unquote(attrs.placeholder ?? ''),
			options,
			multiple: truthy(attrs.multiple ?? 'false'),
			other: truthy(attrs.other ?? 'false'),
			min,
			max,
			labels: list('labels'),
			unit: unquote(attrs.unit ?? ''),
			rows: list('rows'),
			columns,
			import: truthy(attrs.import ?? 'false'),
			sheet: type === 'grid' ? unquote(attrs.sheet ?? '') : '',
			period: type === 'grid' ? unquote(attrs.period ?? '') : '',
			accept: list('accept').map((a) => (a.startsWith('.') ? a : `.${a}`).toLowerCase()),
			maxFiles: Math.max(1, Math.min(10, num(attrs['max-files']) ?? 1)),
			maxMb: Math.max(1, Math.min(25, num(attrs['max-mb']) ?? 10)),
			showIf
		};
	});

	for (const q of questions)
		if (q.showIf && !seen.has(q.showIf.id))
			warnings.push(`"${q.title}": show-if names "${q.showIf.id}", which isn't a question.`);

	return {
		title: cfg.title,
		config: {
			enabled: cfg.enabled,
			email: cfg.email,
			edit: cfg.edit,
			onePerEmail: cfg.onePerEmail,
			inviteOnly: cfg.inviteOnly,
			closed: cfg.closed,
			hidden: cfg.hidden,
			submit: cfg.submit,
			thanks: cfg.thanks
		},
		intro: intro.join('\n').trim(),
		questions,
		warnings
	};
}

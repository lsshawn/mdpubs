/**
 * Linked values: text in one note that is kept in step with another note.
 * Pure: no database, so the same code runs in tests, on save and in MCP.
 *
 * Two plain-markdown forms, so any viewer shows the last known value:
 *
 *   Inline, a link whose text is the value:
 *     [238](/k3x9#Environment/C4(a)/Total)        a sheet cell (Tab/Row key/Column)
 *     [Net zero by 2040](/p7q2#goal "live")       a heading's first line; "live" opts in
 *     [238](/k3x9#Environment/C4(a)/Total "esg-tone")   with a rewrite prompt
 *
 *   A block, for a table, a section or several numbers:
 *     <!-- mdpubs:from /k3x9#Environment rows=C4(a),C9(a) cols=Jan,Feb rewrite=esg-tone -->
 *     ...kept up to date...
 *     <!-- /mdpubs:from -->
 *
 * A link with a cell path is always live. A link to a heading only when its
 * title says `live`, so an ordinary "see [goals](/p7q2#goals)" link is left
 * alone. Any other word in the title names the rewrite prompt.
 */
import { computed, keyCol, parseSheet } from './sheet/markdown.ts';

export type InlineRef = {
	kind: 'inline';
	/** Offsets of the link text inside the content. */
	start: number;
	end: number;
	text: string;
	id: string;
	frag: string;
	prompt: string | null;
};

export type BlockRef = {
	kind: 'block';
	/** Offsets of the content between the two comments. */
	start: number;
	end: number;
	text: string;
	id: string;
	frag: string;
	opts: Record<string, string>;
	prompt: string | null;
};

export type LinkedRef = InlineRef | BlockRef;

const ID = '([A-Za-z0-9_-]{4,40})';
// A fragment may hold balanced brackets, as in C4(a).
const FRAG = '((?:[^\\s()"]|\\([^\\s()"]*\\))+)';

function hostPart(hosts: string[]) {
	return hosts.length
		? `(?:https?://(?:www\\.)?(?:${hosts.map((h) => h.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')}))?`
		: '';
}

/** Ranges of fenced and inline code, where nothing is live. */
function codeRanges(content: string): [number, number][] {
	const out: [number, number][] = [];
	for (const m of content.matchAll(/^(```|~~~)[\s\S]*?^\1.*$/gm))
		out.push([m.index!, m.index! + m[0].length]);
	for (const m of content.matchAll(/`[^`\n]*`/g)) out.push([m.index!, m.index! + m[0].length]);
	return out;
}

const inside = (ranges: [number, number][], at: number) =>
	ranges.some(([a, b]) => at >= a && at < b);

export function findRefs(content: string, hosts: string[]): LinkedRef[] {
	const code = codeRanges(content);
	const host = hostPart(hosts);
	const refs: LinkedRef[] = [];

	const block = new RegExp(
		`(<!--\\s*mdpubs:from\\s+${host}/${ID}#${FRAG}([^\\n]*?)-->\\n?)([\\s\\S]*?)<!--\\s*/mdpubs:from\\s*-->`,
		'g'
	);
	const blocks: [number, number][] = [];
	for (const m of content.matchAll(block)) {
		if (inside(code, m.index!)) continue;
		const opts: Record<string, string> = {};
		for (const t of m[4].trim().split(/\s+/).filter(Boolean)) {
			const eq = t.indexOf('=');
			if (eq > 0) opts[t.slice(0, eq).toLowerCase()] = t.slice(eq + 1);
		}
		const textStart = m.index! + m[1].length;
		refs.push({
			kind: 'block',
			start: textStart,
			end: textStart + m[5].length,
			text: m[5],
			id: m[2],
			frag: decodeURIComponent(m[3]),
			opts,
			prompt: opts.rewrite || null
		});
		blocks.push([m.index!, m.index! + m[0].length]);
	}

	const inline = new RegExp(
		`\\[([^\\]\\n]*)\\]\\(\\s*${host}/${ID}#${FRAG}(?:\\s+"([^"]*)")?\\s*\\)`,
		'g'
	);
	for (const m of content.matchAll(inline)) {
		if (inside(code, m.index!) || inside(blocks, m.index!)) continue;
		// Not an image.
		if (m.index! > 0 && content[m.index! - 1] === '!') continue;
		const frag = decodeURIComponent(m[3]);
		const words = (m[4] ?? '').trim().split(/\s+/).filter(Boolean);
		const isCell = frag.split('/').length === 3;
		if (!isCell && !words.includes('live')) continue;
		const prompt = words.find((w) => w !== 'live') ?? null;
		refs.push({
			kind: 'inline',
			start: m.index! + 1,
			end: m.index! + 1 + m[1].length,
			text: m[1],
			id: m[2],
			frag,
			prompt
		});
	}
	return refs.sort((a, b) => a.start - b.start);
}

// ------------------------------------------------------------------ resolving

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
const slug = (s: string) =>
	s
		.toLowerCase()
		.replace(/\{#[^}]*\}/g, '')
		.trim()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-|-$/g, '');

/** The table, with formulas computed, under a heading named `tab`. */
function sheetTable(source: string, tab: string) {
	const doc = parseSheet(source);
	const t = doc.tables.find((x) => norm(x.name) === norm(tab)) ?? null;
	if (!t) return null;
	return { doc, t, values: computed(t), key: keyCol(doc, t) };
}

function cell(source: string, path: string): string | null {
	const [tab, row, col] = path.split('/');
	const s = sheetTable(source, tab);
	if (!s) return null;
	const c = s.t.header.findIndex((h) => norm(h) === norm(col));
	const r = s.t.rows.findIndex((x) => norm(x[s.key] ?? '') === norm(row));
	if (c < 0 || r < 0) return null;
	return s.values[r][c];
}

/** The lines under a heading with `{#id}` or that slug, up to the next heading as big. */
function section(source: string, id: string): string | null {
	const lines = source.split('\n');
	let from = -1;
	let level = 0;
	for (let i = 0; i < lines.length; i++) {
		const h = lines[i].match(/^(#{1,6})\s+(.*)$/);
		if (!h) continue;
		if (from >= 0 && h[1].length <= level)
			return lines
				.slice(from + 1, i)
				.join('\n')
				.trim();
		const explicit = h[2].match(/\{#([^}]+)\}\s*$/)?.[1];
		if (from < 0 && (explicit === id || slug(h[2]) === id.toLowerCase())) {
			from = i;
			level = h[1].length;
		}
	}
	return from >= 0
		? lines
				.slice(from + 1)
				.join('\n')
				.trim()
		: null;
}

const firstLine = (text: string) =>
	text
		.split('\n')
		.map((l) => l.trim())
		.find((l) => l && !l.startsWith('|') && !l.startsWith('<!--')) ?? '';

const list = (v: string | undefined) =>
	(v ?? '')
		.split(',')
		.map((s) => s.trim())
		.filter(Boolean);

function tableBlock(source: string, tab: string, opts: Record<string, string>): string | null {
	const s = sheetTable(source, tab);
	if (!s) return null;
	const wantCols = list(opts.cols);
	const wantRows = list(opts.rows);
	let cols = s.t.header.map((_, i) => i);
	if (wantCols.length) {
		const picked = wantCols
			.map((c) => s.t.header.findIndex((h) => norm(h) === norm(c)))
			.filter((i) => i >= 0);
		cols = [s.key, ...picked.filter((i) => i !== s.key)];
	}
	let rows = s.t.rows.map((_, i) => i);
	if (wantRows.length)
		rows = wantRows
			.map((k) => s.t.rows.findIndex((r) => norm(r[s.key] ?? '') === norm(k)))
			.filter((i) => i >= 0);
	const esc = (v: string) => v.replace(/\|/g, '\\|');
	const head = `| ${cols.map((c) => esc(s.t.header[c])).join(' | ')} |`;
	const delim = `| ${cols.map((c) => s.t.align[c] || '---').join(' | ')} |`;
	const body = rows.map((r) => `| ${cols.map((c) => esc(s.values[r][c] ?? '')).join(' | ')} |`);
	return [head, delim, ...body].join('\n');
}

/** What a reference should say now, from its source note's markdown. Null when it can't be found. */
export function resolve(ref: LinkedRef, source: string): string | null {
	const parts = ref.frag.split('/');
	if (ref.kind === 'inline') {
		if (parts.length === 3) return cell(source, ref.frag);
		const sec = section(source, ref.frag);
		return sec === null ? null : firstLine(sec);
	}
	if (parts.length === 3) {
		const v = cell(source, ref.frag);
		return v === null ? null : `${v}\n`;
	}
	const table = tableBlock(source, ref.frag, ref.opts);
	if (table !== null) return `${table}\n`;
	const sec = section(source, ref.frag);
	return sec === null ? null : `${sec}\n`;
}

export type Change = { ref: LinkedRef; from: string; to: string };

/** Puts each new value in place. Refs must come from findRefs on this content. */
export function applyChanges(content: string, changes: Change[]): string {
	let out = content;
	for (const c of [...changes].sort((a, b) => b.ref.start - a.ref.start))
		out = out.slice(0, c.ref.start) + c.to + out.slice(c.ref.end);
	return out;
}

/** The paragraph around an offset: lines between blank lines. */
export function paragraphAt(
	content: string,
	at: number
): { start: number; end: number; text: string } {
	let start = content.lastIndexOf('\n\n', at);
	start = start < 0 ? 0 : start + 2;
	let end = content.indexOf('\n\n', at);
	end = end < 0 ? content.length : end;
	return { start, end, text: content.slice(start, end).replace(/\n$/, '') };
}

/** The paragraph right after a block's closing comment, if there is one. */
export function paragraphAfter(content: string, at: number) {
	const close = content.indexOf('-->', at);
	if (close < 0) return null;
	const rest = content.slice(close + 3);
	const lead = rest.match(/^\s*\n/)?.[0].length ?? 0;
	const from = close + 3 + lead;
	if (from >= content.length || /^(#|<!--|\||```)/.test(content.slice(from))) return null;
	const p = paragraphAt(content, from);
	return p.text.trim() ? p : null;
}

/**
 * Without AI: the paragraph with the old value swapped for the new one where
 * it appears as plain text (outside links). Null when nothing changes.
 */
export function plainRewrite(paragraph: string, from: string, to: string): string | null {
	const f = from.trim();
	if (!f || f === to.trim()) return null;
	const links: [number, number][] = [];
	for (const m of paragraph.matchAll(/\[[^\]\n]*\]\([^)]*(?:\([^)]*\)[^)]*)*\)/g))
		links.push([m.index!, m.index! + m[0].length]);
	const re = new RegExp(`(?<![\\w.])${f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w.])`, 'g');
	let changed = false;
	const out = paragraph.replace(re, (m, at: number) => {
		if (inside(links, at)) return m;
		changed = true;
		return to.trim();
	});
	return changed ? out : null;
}

/** Frontmatter `mdpubs-rewrite:`, the note's default prompt. */
export function notePrompt(content: string): string | null {
	const fm = content.match(/^---\n([\s\S]*?)\n---/);
	const v = fm?.[1]
		.match(/^mdpubs-rewrite:\s*(.+)$/m)?.[1]
		.trim()
		.replace(/^["']|["']$/g, '');
	return v || null;
}

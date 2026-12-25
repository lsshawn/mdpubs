/**
 * The top of a markdown pub, set from its frontmatter: a letterhead and the
 * header style. Values are checked here, so the components only ever get an
 * http(s) or site-relative image url and a plain colour.
 *
 * ```yaml
 * mdpubs-letterhead:
 *   name: 108 Labs Sdn. Bhd.
 *   logo: https://img.mdpubs.com/logo.png
 *   tagline: Software for growing companies
 *   lines:
 *     - Company No. 202101012345
 *     - Level 5, Menara X, Kuala Lumpur
 *     - hello@108labs.ai
 *   color: "#0f766e"
 *   align: split          # split (default) | left | center
 *   logo-height: 48       # px, 24 to 120
 *
 * mdpubs-header: none     # no title or date above the body (the tab keeps the title)
 * mdpubs-header: medium   # or the long form:
 * mdpubs-header:
 *   style: medium
 *   author: Shawn         # falls back to the top-level `author`
 *   avatar: https://...   # else the author's initials
 *   byline: Founder, 108 Labs
 *   cover: https://...    # a wide image under the header
 *   caption: Kuala Lumpur, 2026
 *   accent: "#0ea5e9"
 *   reading-time: false   # on by default
 * ```
 */

export type Frontmatter = Record<string, unknown> | null | undefined;

export interface Letterhead {
	name: string | null;
	logo: string | null;
	logoHeight: number;
	tagline: string | null;
	lines: string[];
	color: string | null;
	align: 'split' | 'left' | 'center';
}

export interface MediumHeader {
	author: string | null;
	avatar: string | null;
	initials: string;
	byline: string | null;
	cover: string | null;
	caption: string | null;
	accent: string | null;
	readingTime: boolean;
}

const text = (v: unknown): string | null => {
	if (typeof v === 'number') return String(v);
	if (typeof v !== 'string') return null;
	const t = v.trim();
	return t ? t.slice(0, 300) : null;
};

/** An http(s) url or a site-relative path. Anything else (javascript:, data:, //host) is dropped. */
export function safeUrl(v: unknown): string | null {
	const t = text(v);
	if (!t) return null;
	if (t.startsWith('/') && !t.startsWith('//')) return t;
	try {
		const u = new URL(t);
		return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null;
	} catch {
		return null;
	}
}

const COLOR =
	/^(#[0-9a-f]{3,4}|#[0-9a-f]{6}|#[0-9a-f]{8}|(rgb|rgba|hsl|hsla|oklch)\([0-9.,%\s/a-z-]{1,60}\)|[a-z]{3,20})$/i;

/** A hex, rgb(), hsl(), oklch() or named colour. */
export function safeColor(v: unknown): string | null {
	const t = text(v);
	return t && COLOR.test(t) ? t : null;
}

const obj = (v: unknown): Record<string, unknown> | null =>
	v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

const flag = (v: unknown, fallback: boolean) =>
	v === true || v === 'true' ? true : v === false || v === 'false' ? false : fallback;

export function letterheadFrom(fm: Frontmatter): Letterhead | null {
	const lh = obj(fm?.['mdpubs-letterhead']);
	if (!lh) return null;
	const rawLines = Array.isArray(lh.lines)
		? lh.lines
		: typeof lh.lines === 'string'
			? [lh.lines]
			: [];
	const lines = rawLines
		.map(text)
		.filter((l): l is string => !!l)
		.slice(0, 8);
	const name = text(lh.name);
	const logo = safeUrl(lh.logo);
	if (!name && !logo && !lines.length) return null;
	const h = Number(lh['logo-height']);
	const align = lh.align === 'left' || lh.align === 'center' ? lh.align : 'split';
	return {
		name,
		logo,
		logoHeight: Number.isFinite(h) ? Math.min(120, Math.max(24, Math.round(h))) : 48,
		tagline: text(lh.tagline),
		lines,
		color: safeColor(lh.color),
		align
	};
}

export function initials(name: string | null): string {
	if (!name) return '';
	const parts = name.split(/\s+/).filter(Boolean);
	const letters = parts.length > 1 ? [parts[0], parts[parts.length - 1]] : parts;
	return letters.map((p) => [...p][0]!.toUpperCase()).join('');
}

export function mediumHeaderFrom(fm: Frontmatter): MediumHeader | null {
	const raw = fm?.['mdpubs-header'];
	const o = obj(raw);
	const style = o ? o.style : raw;
	if (style !== 'medium') return null;
	const h = o ?? {};
	const author = text(h.author) ?? text(fm?.author);
	return {
		author,
		avatar: safeUrl(h.avatar),
		initials: initials(author),
		byline: text(h.byline),
		cover: safeUrl(h.cover),
		caption: text(h.caption),
		accent: safeColor(h.accent),
		readingTime: flag(h['reading-time'], true)
	};
}

/** Minutes to read rendered html at 230 words a minute, at least 1. */
export function readingMinutes(html: string): number {
	const words = html
		.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
		.replace(/<[^>]+>/g, ' ')
		.split(/\s+/)
		.filter(Boolean).length;
	return Math.max(1, Math.round(words / 230));
}

/**
 * The running header and footer on every printed page (Print and Download
 * PDF), from `mdpubs-print`. Chrome and Edge draw them in the page margin;
 * iPhone Safari and Firefox print without them.
 *
 * ```yaml
 * mdpubs-print:
 *   header: Acme Sdn. Bhd. ESG report 2026   # top left
 *   header-right: Draft                      # top right
 *   footer: Confidential                     # bottom left
 *   page-numbers: "Page {page} of {pages}"   # bottom right; false hides them
 *   cover: true                              # page 1 has none of these
 *   cover-background: "#23452F"             # page 1 in this colour, edge to edge
 *   margin: 0                                # or "20mm", "16mm 0 18mm" (as in CSS)
 * ```
 */
export interface PrintPage {
	header: string | null;
	headerRight: string | null;
	footer: string | null;
	pageNumbers: string | null;
	cover: boolean;
	coverBackground: string | null;
	/** The page margin as CSS, or null for the default. */
	margin: string | null;
}

const MARGIN = '16mm 16mm 18mm';
const MM: Record<string, number> = { mm: 1, cm: 10, in: 25.4, pt: 25.4 / 72, px: 25.4 / 96 };

/** One to four lengths, each 0 to 60mm. Anything else is ignored. */
function pageMargin(v: unknown): string | null {
	const parts = text(v)?.toLowerCase().split(/\s+/) ?? [];
	if (parts.length < 1 || parts.length > 4) return null;
	return parts.every((p) => sideMm(p) !== null) ? parts.join(' ') : null;
}

function sideMm(p: string): number | null {
	const m = p.match(/^(\d{1,3}(?:\.\d{1,3})?)(mm|cm|in|pt|px)?$/);
	if (!m || (!m[2] && Number(m[1]) !== 0)) return null;
	const mm = Number(m[1]) * (m[2] ? MM[m[2]] : 0);
	return mm <= 60 ? mm : null;
}

export const DEFAULT_PAGE_NUMBERS = '{page} of {pages}';

export function printPageFrom(fm: Frontmatter): PrintPage {
	const p = obj(fm?.['mdpubs-print']) ?? {};
	const short = (v: unknown) => text(v)?.slice(0, 120) ?? null;
	const numbers = p['page-numbers'];
	return {
		header: short(p.header),
		headerRight: short(p['header-right']),
		footer: short(p.footer),
		pageNumbers:
			numbers === false || numbers === 'false' ? null : (short(numbers) ?? DEFAULT_PAGE_NUMBERS),
		cover: flag(p.cover, false),
		coverBackground: safeColor(p['cover-background']),
		margin: pageMargin(p.margin)
	};
}

/** A CSS string literal that can't close the string, the rule or the <style>. */
function cssString(s: string): string {
	return `"${s.replace(/[\\"<>\n\r]/g, (c) => `\\${c.charCodeAt(0).toString(16)} `)}"`;
}

/** `{page}` and `{pages}` become page counters; the rest is literal text. */
function marginContent(s: string): string {
	return s
		.split(/(\{pages?\})/)
		.filter(Boolean)
		.map((part) =>
			part === '{page}' ? 'counter(page)' : part === '{pages}' ? 'counter(pages)' : cssString(part)
		)
		.join(' ');
}

/**
 * The @page rules for a PrintPage, for a <style> in the page head. The margin
 * lives here too, not in the page's own CSS: Chrome lets a later plain @page
 * rule beat @page:first. A cover can't drop its margin (Chrome lays every
 * page out at page 1's width), so cover-background paints the sheet instead.
 */
export function printPageCss(p: PrintPage): string {
	const margin = p.margin ?? MARGIN;
	const sides = margin.split(' ').map((v) => sideMm(v) ?? 0);
	const top = sides[0];
	const right = sides[1] ?? top;
	const room = { top, bottom: sides[2] ?? top, right, left: sides[3] ?? right };
	const box = (where: string, s: string | null) => {
		const [edge, side] = where.split('-') as ['top' | 'bottom', 'left' | 'right'];
		// The header and footer are drawn in the margin: no margin, no room.
		if (!s || room[edge] < 5) return '';
		// Pages that run to the paper's edge still keep these lines off it.
		const inset = room[side] < 8 ? `;padding-${side}:16mm` : '';
		return `@${where}{content:${marginContent(s)};font:8pt sans-serif;color:#777${inset}}`;
	};
	const boxes =
		box('top-left', p.header) +
		box('top-right', p.headerRight) +
		box('bottom-left', p.footer) +
		box('bottom-right', p.pageNumbers);
	const none = ['top-left', 'top-right', 'bottom-left', 'bottom-right']
		.map((w) => `@${w}{content:none}`)
		.join('');
	// With a cover colour the sheet itself is painted (white, page 1 the colour)
	// and the document is see-through: content is clipped at the margin, so a
	// coloured block alone would leave a seam where it meets the margin.
	const sheet = p.cover && p.coverBackground;
	return (
		`@media print{@page{margin:${margin};${sheet ? 'background:#fff;' : ''}${boxes || '@bottom-right{content:none}'}}` +
		(sheet ? 'html:root,html body{background:transparent!important}' : '') +
		(p.cover
			? `@page:first{${p.coverBackground ? `background:${p.coverBackground};` : ''}${none}}`
			: '') +
		'}'
	);
}

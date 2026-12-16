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

/**
 * Company stylesheets: one CSS file that any note filed under the company can
 * use, so a report doesn't carry its design in thousands of style="" attributes.
 *
 *   mdpubs-company: acme
 *   mdpubs-style: report        # uses the company block named "report-css"
 *
 * A stylesheet is a company block whose name ends in "-css", so it gets the same
 * versions, permissions and freezing at signing as every other block.
 *
 * The CSS is shown on mdpubs' own pages, next to the sign box and the comment
 * tools, so it is cleaned on every render (like sanitize.ts, never on save):
 *
 * - every selector is put under `.mdpubs-doc`, the element holding the document,
 *   so nothing outside the document can be restyled;
 * - url() may only load from our own asset host, so a document can't report its
 *   readers to someone else's server;
 * - position fixed and sticky, @import, @keyframes and unknown at-rules are
 *   dropped, and so is any selector we can't read with certainty.
 *
 * What was dropped is returned, so saving a stylesheet can say so.
 */
import postcss, { type AtRule, type Declaration, type Rule } from 'postcss';

export const STYLE_SUFFIX = '-css';
/** The class on the element a stylesheet applies to. */
export const DOC_SCOPE = '.mdpubs-doc';
const MAX_STYLES = 3;
const MAX_REPORTED = 20;

export const isStyleBlock = (name: string) => name.endsWith(STYLE_SUFFIX);

/** The company blocks named by `mdpubs-style`: one name or a list, up to three. */
export function styleBlockNames(fm: Record<string, unknown> | null | undefined): string[] {
	const v = fm?.['mdpubs-style'];
	const names = (Array.isArray(v) ? v : [v])
		.filter((n): n is string => typeof n === 'string')
		.map((n) => n.trim().toLowerCase())
		.filter((n) => /^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$/.test(n))
		.map((n) => (isStyleBlock(n) ? n : n + STYLE_SUFFIX));
	return [...new Set(names)].slice(0, MAX_STYLES);
}

/** Splits on top-level commas. Null when quotes or brackets don't balance. */
function splitSelectors(s: string): string[] | null {
	const out: string[] = [];
	const open: string[] = [];
	let quote = '';
	let from = 0;
	for (let i = 0; i < s.length; i++) {
		const c = s[i];
		if (quote) {
			if (c === quote) quote = '';
		} else if (c === '"' || c === "'") quote = c;
		else if (c === '(' || c === '[') open.push(c);
		else if (c === ')' || c === ']') {
			if (open.pop() !== (c === ')' ? '(' : '[')) return null;
		} else if (c === ',' && !open.length) {
			out.push(s.slice(from, i));
			from = i + 1;
		}
	}
	if (quote || open.length) return null;
	out.push(s.slice(from));
	return out.map((x) => x.trim());
}

/**
 * One selector, moved under the document. `:root`, `html` and `body` mean the
 * document itself, so a stylesheet written for a whole page still works. Null
 * when it can't be trusted: escapes, nesting (&), or a leading combinator, which
 * would step from the document to its neighbours.
 */
function scopeSelector(sel: string): string | null {
	if (!sel || !/^[\w\-.#:*>+~(),\s[\]="'|^$%]+$/.test(sel)) return null;
	const page = sel.match(/^(?::root|html|body)(?![\w-])(.*)$/is);
	const rest = page ? page[1] : ` ${sel}`;
	// After the document only a child or descendant may follow: `+ x` and `~ x`
	// are its siblings, and `:root:has(...)` or `body.x` say nothing useful.
	if (rest.trim() && !/^\s*>?\s*[\w.#:*[]/.test(rest)) return null;
	if (page && rest.trim() && !/^[\s>]/.test(rest)) return null;
	return `${DOC_SCOPE}${rest}`.trim();
}

/** Anything that could load, run or close something; url() is checked apart. */
const BAD_VALUE =
	/image-set|expression\s*\(|javascript:|vbscript:|-moz-binding|\\|\/\*|<|(?:^|[^\w-])(?:src|image|element|cross-fade)\s*\(/i;
const URL_CALL = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^\s"'()]*))\s*\)/gi;

function urlsAreOurs(value: string, assetBase: string, only?: RegExp): boolean {
	const rest = value.replace(URL_CALL, (all, a, b, c) => {
		const u: string = a ?? b ?? c ?? '';
		const ours =
			/^#[\w-]+$/.test(u) ||
			(u.startsWith(`${assetBase}/`) && !/[\s"'()\\]|\/\.\.?(\/|$)/.test(u) && !/[?#]/.test(u));
		return ours && (!only || only.test(u)) ? '' : all;
	});
	return !/url\s*\(/i.test(rest);
}

/** Why a declaration can't stay, or null when it is fine. */
function badDeclaration(d: Declaration, assetBase: string, fontFace: boolean): string | null {
	const prop = d.prop.toLowerCase();
	const value = d.value;
	if (!/^-{0,2}[a-z][a-z0-9_-]*$/i.test(prop)) return 'unknown property';
	if (prop === 'behavior' || BAD_VALUE.test(value)) return 'not allowed';
	if (!urlsAreOurs(value, assetBase, fontFace ? /\.woff2$/i : undefined))
		return fontFace
			? 'fonts load from your company fonts only (mdpubs fonts COMPANY --add FILE.woff2)'
			: 'url() may only load images hosted on mdpubs';
	// Written out only: a variable could hide "fixed".
	if (prop === 'position' && !/^(static|relative|absolute|inherit|initial|unset)$/i.test(value))
		return 'position can be static, relative or absolute';
	return null;
}

const CONDITIONAL = new Set(['media', 'supports', 'container']);
/** The boxes Chrome draws in the page margin. */
const MARGIN_BOX = /^(top|bottom|left|right)-(left|center|right|top|middle|bottom)(-corner)?$/;

export type DocCss = { css: string; dropped: string[] };

export function cleanDocCss(source: string, assetBase: string): DocCss {
	const dropped: string[] = [];
	const drop = (node: { remove(): unknown }, what: string, why: string) => {
		if (dropped.length < MAX_REPORTED)
			dropped.push(`${what.replace(/\s+/g, ' ').slice(0, 80)}: ${why}`);
		node.remove();
	};
	const base = assetBase.replace(/\/$/, '');

	let root;
	try {
		root = postcss.parse(source);
	} catch (e) {
		const at = e as { reason?: string; line?: number };
		return { css: '', dropped: [`line ${at.line ?? '?'}: ${at.reason ?? 'not valid CSS'}`] };
	}
	// Rebuilt from the parsed tree below, so comments and odd spacing can't hide anything.
	root.walkComments((c) => void c.remove());

	const declarations = (parent: Rule | AtRule, fontFace = false) => {
		for (const n of [...(parent.nodes ?? [])]) {
			if (n.type !== 'decl') {
				if (n.type === 'atrule' && parent.type === 'atrule' && parent.name === 'page') continue;
				drop(n, n.type === 'rule' ? n.selector : `@${n.type}`, 'nested rules are not supported');
				continue;
			}
			const why = badDeclaration(n, base, fontFace);
			if (why) drop(n, `${n.prop}: ${n.value}`, why);
			// The raw forms keep comments and hacks the checks above didn't see.
			else n.raws = { before: '', between: ':' };
		}
	};

	const walk = (parent: { nodes?: postcss.ChildNode[] }) => {
		for (const n of [...(parent.nodes ?? [])]) {
			if (n.type === 'rule') {
				const parts = splitSelectors(n.selector)?.map((s) => scopeSelector(s));
				if (!parts || parts.some((p) => p === null)) {
					drop(n, n.selector, 'selector not supported');
					continue;
				}
				n.selector = parts.join(',');
				n.raws = {};
				declarations(n);
			} else if (n.type === 'atrule') {
				const name = n.name.toLowerCase();
				const params = n.params.trim();
				n.name = name;
				if (CONDITIONAL.has(name) && n.nodes) {
					if (/[\\;{}"']|url\s*\(|<(?![\s=\d])/i.test(params)) {
						drop(n, `@${name} ${params}`, 'condition not supported');
						continue;
					}
					n.params = params;
					n.raws = { afterName: ' ' };
					walk(n);
				} else if (name === 'font-face' && n.nodes && !params) {
					n.raws = {};
					declarations(n, true);
				} else if (
					name === 'page' &&
					n.nodes &&
					/^[\w-]*(:(first|left|right|blank))?$/.test(params)
				) {
					n.params = params;
					n.raws = { afterName: ' ' };
					for (const box of [...n.nodes]) {
						if (box.type !== 'atrule') continue;
						if (!MARGIN_BOX.test(box.name) || box.params || !box.nodes) {
							drop(box, `@${box.name}`, 'not a page margin box');
							continue;
						}
						box.raws = {};
						declarations(box);
					}
					declarations(n);
				} else drop(n, `@${name} ${params}`, 'not supported');
			} else if (n.type === 'decl') drop(n, `${n.prop}: ${n.value}`, 'outside a rule');
		}
	};
	walk(root);
	root.raws = {};

	// `<` survives only in a condition like (width < 600px); never as a tag.
	const css = root.toString().replace(/<(?=[/!a-z?])/gi, '');
	return { css, dropped };
}

/** The blocks a marker may pull into the text: every one but the stylesheets. */
export function textBlocks(blocks: Map<string, string> | undefined): Map<string, string> {
	return new Map([...(blocks ?? [])].filter(([name]) => !isStyleBlock(name)));
}

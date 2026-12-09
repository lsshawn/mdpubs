/**
 * Cleans the HTML a markdown pub renders to, before anyone sees it.
 *
 * Markdown pubs may carry raw HTML (callouts, grids, chat bubbles), and that
 * HTML is shown on mdpubs' own domains, next to the sign box and the reader's
 * session. So it runs through an allowlist here, on every render, never on
 * save: the stored file stays exactly what the author (or the nvim plugin)
 * sent, signed content keeps matching, and a fix to this list reaches old
 * notes too. Every path renders through NoteService.parseMarkdownContent: the
 * public page, the API (?parse=markdown) and the editor's preview.
 *
 * Kept: ordinary document markup, tables, images, video, details, mark,
 * KaTeX (spans, SVG, MathML), footnotes, task-list checkboxes, inline styles
 * minus anything that loads a url or pins itself over the page, iframes from
 * known video and embed hosts, and the `<!-- mdpubs-sign-here -->` and
 * `<!-- mdpubs-embed -->` markers that later steps turn into components.
 *
 * Dropped: <script>, <style>, event handlers, javascript: urls, forms, object,
 * embed, base, meta, link, other iframes. Interactive HTML belongs in an HTML
 * pub shown with `<!-- mdpubs-embed: <id> -->`, which runs in its own sandbox.
 */
import sanitizeHtml from 'sanitize-html';

/** Iframes a markdown pub may contain directly (video players and common embeds). */
export const IFRAME_HOSTS = [
	'www.youtube.com',
	'www.youtube-nocookie.com',
	'player.vimeo.com',
	'www.loom.com',
	'embed.figma.com',
	'www.figma.com',
	'codepen.io',
	'open.spotify.com',
	'www.google.com',
	'docs.google.com',
	'calendar.google.com'
];

const SVG = ['svg', 'g', 'path', 'line', 'rect', 'circle', 'ellipse', 'polyline', 'polygon'];
const MATHML = [
	'math',
	'semantics',
	'annotation',
	'mrow',
	'mi',
	'mo',
	'mn',
	'ms',
	'mtext',
	'mspace',
	'msup',
	'msub',
	'msubsup',
	'mfrac',
	'msqrt',
	'mroot',
	'mover',
	'munder',
	'munderover',
	'mtable',
	'mtr',
	'mtd',
	'mstyle',
	'mpadded',
	'mphantom',
	'menclose'
];

const TAGS = [
	...sanitizeHtml.defaults.allowedTags,
	'img',
	'picture',
	'source',
	'video',
	'audio',
	'track',
	'details',
	'summary',
	'del',
	'ins',
	'input',
	'iframe',
	'center',
	...SVG,
	...MATHML
];

const ATTRS: sanitizeHtml.IOptions['allowedAttributes'] = {
	'*': [
		'class',
		'id',
		'style',
		'title',
		'lang',
		'dir',
		'role',
		'align',
		'width',
		'height',
		'hidden',
		'aria-*',
		'data-*'
	],
	a: ['href', 'name', 'target', 'rel'],
	img: ['src', 'srcset', 'sizes', 'alt', 'loading', 'decoding'],
	source: ['src', 'srcset', 'type', 'media', 'sizes'],
	video: ['src', 'poster', 'controls', 'autoplay', 'muted', 'loop', 'playsinline', 'preload'],
	audio: ['src', 'controls', 'autoplay', 'muted', 'loop', 'preload'],
	track: ['src', 'kind', 'srclang', 'label', 'default'],
	iframe: ['src', 'loading', 'frameborder', 'referrerpolicy', 'allow', 'allowfullscreen'],
	input: ['type', 'checked', 'disabled'],
	td: ['colspan', 'rowspan', 'headers'],
	th: ['colspan', 'rowspan', 'headers', 'scope'],
	col: ['span'],
	colgroup: ['span'],
	ol: ['start', 'type', 'reversed'],
	li: ['value'],
	details: ['open'],
	time: ['datetime'],
	pre: ['tabindex'],
	svg: ['xmlns', 'viewBox', 'preserveAspectRatio', 'fill', 'stroke', 'focusable'],
	g: ['fill', 'stroke', 'transform'],
	path: ['d', 'fill', 'stroke', 'stroke-width', 'transform'],
	line: ['x1', 'y1', 'x2', 'y2', 'stroke', 'stroke-width'],
	rect: ['x', 'y', 'rx', 'ry', 'fill', 'stroke', 'stroke-width'],
	circle: ['cx', 'cy', 'r', 'fill', 'stroke', 'stroke-width'],
	ellipse: ['cx', 'cy', 'rx', 'ry', 'fill', 'stroke', 'stroke-width'],
	polyline: ['points', 'fill', 'stroke', 'stroke-width'],
	polygon: ['points', 'fill', 'stroke', 'stroke-width'],
	math: ['xmlns', 'display'],
	annotation: ['encoding'],
	mo: ['stretchy', 'fence', 'separator', 'lspace', 'rspace', 'minsize', 'maxsize', 'form'],
	mi: ['mathvariant'],
	mstyle: ['scriptlevel', 'displaystyle', 'mathcolor'],
	mspace: ['depth'],
	mpadded: ['depth', 'voffset', 'lspace'],
	mtable: ['columnalign', 'rowspacing', 'columnspacing', 'columnlines', 'rowlines'],
	mtd: ['columnalign'],
	menclose: ['notation']
};

/** Anything in a style value that loads a resource or runs code. */
const BAD_STYLE =
	/url\s*\(|image-set|expression\s*\(|javascript:|vbscript:|@import|behavior|-moz-binding|\\|\/\*/i;

/**
 * Keep the declarations of a style attribute that can't load a url, run code
 * or pin themselves over the page (position: fixed or sticky).
 */
export function cleanStyle(style: string): string {
	return style
		.split(';')
		.map((d) => d.trim())
		.filter((d) => {
			const i = d.indexOf(':');
			if (i < 1) return false;
			const prop = d.slice(0, i).trim().toLowerCase();
			const value = d.slice(i + 1).trim();
			if (!/^-{0,2}[a-z][a-z0-9-]*$/.test(prop) || !value) return false;
			if (BAD_STYLE.test(value) || BAD_STYLE.test(prop)) return false;
			if (prop === 'position' && /fixed|sticky/i.test(value)) return false;
			return true;
		})
		.join('; ');
}

// The two marker comments later steps need. A label can't contain "-->", so a
// restored comment can't close early and smuggle markup past the allowlist.
const MARKER = /<!--\s*(mdpubs-(?:sign-here|embed):[^>]*?)\s*-->/gi;
const SLOT = 'mdpubs-kept-marker';

const OPTIONS: sanitizeHtml.IOptions = {
	allowedTags: [...TAGS, SLOT],
	allowedAttributes: { ...ATTRS, [SLOT]: ['data-i'] },
	allowedSchemes: ['http', 'https', 'mailto', 'tel'],
	allowedSchemesByTag: { img: ['http', 'https', 'data'], source: ['http', 'https', 'data'] },
	allowProtocolRelative: false,
	allowedIframeHostnames: IFRAME_HOSTS,
	allowIframeRelativeUrls: false,
	// SVG needs viewBox and preserveAspectRatio as written.
	parser: { lowerCaseAttributeNames: false },
	disallowedTagsMode: 'discard',
	transformTags: {
		'*': (tagName, attribs) => {
			if (attribs.style !== undefined) {
				const style = cleanStyle(attribs.style);
				if (style) attribs.style = style;
				else delete attribs.style;
			}
			if (tagName === 'a' && attribs.target === '_blank') attribs.rel = 'noopener noreferrer';
			return { tagName, attribs };
		},
		input: (tagName, attribs) =>
			attribs.type === 'checkbox'
				? { tagName, attribs: { ...attribs, disabled: '' } }
				: { tagName: 'span', attribs: {} }
	}
};

/** The note's rendered HTML with everything outside the allowlist removed. */
export function sanitizeNoteHtml(html: string): string {
	// A fresh key per render, so markup the author wrote can't pose as a kept marker.
	const key = crypto.randomUUID();
	const kept: string[] = [];
	const marked = html.replace(MARKER, (_m, inner: string) => {
		kept.push(inner);
		return `<${SLOT} data-i="${key}:${kept.length - 1}"></${SLOT}>`;
	});
	const clean = sanitizeHtml(marked, OPTIONS);
	return clean.replace(new RegExp(`<${SLOT} data-i="([^"]*)"></${SLOT}>`, 'g'), (_m, v: string) => {
		const [k, i] = v.split(':');
		return k === key && kept[Number(i)] !== undefined ? `<!-- ${kept[Number(i)]} -->` : '';
	});
}

/**
 * Company blocks: reusable markdown/HTML a note pulls in by name.
 *
 *   <!-- mdpubs-block: letterhead -->
 *   <!-- mdpubs-block: callout tone="warning" title="Pending figures" -->
 *
 * A block belongs to the note's company (`mdpubs-company`); a note outside a
 * company, or naming another company's block, gets nothing. The marker must
 * sit on its own line, outside code, so docs can show the syntax in a code
 * block without triggering it.
 *
 * Safety: a block is rendered by the same marked + sanitizeNoteHtml pass as a
 * note, so it can do nothing a note can't. Parameters fill `{{name}}` (or
 * `{{name|default}}`) slots and are HTML-escaped first: a value is always text.
 * `\n` inside a value (or default) is a line break.
 * A block can't include another block (markers inside a block are dropped), so
 * there are no loops and no blow-up.
 *
 * Freezing (a signed note keeps the block versions it was signed with) and
 * loading live in src/lib/server/blocks.ts. This file has no I/O.
 */
export const BLOCK_NAME = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;

// Own line, up to 3 spaces of indent (4 would be an indented code block).
const MARKER =
	/^ {0,3}<!--\s*mdpubs-block:\s*([a-z0-9-]+)((?:\s+[a-zA-Z0-9_-]+="[^"]*")*)\s*-->[ \t]*$/;
const PARAM = /([a-zA-Z0-9_-]+)="([^"]*)"/g;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const SLOT = /\{\{\s*([a-zA-Z0-9_-]+)\s*(?:\|([^}]*))?\}\}/g;

export type BlockRef = { name: string; params: Record<string, string> };

const escapeHtml = (s: string) =>
	s
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&#39;');

/**
 * Walks the lines outside fenced code and calls `onMarker` for each block
 * marker; whatever it returns replaces that line.
 */
function mapMarkers(markdown: string, onMarker: (ref: BlockRef) => string): string {
	let fence: string | null = null;
	return markdown
		.split('\n')
		.map((line) => {
			const f = line.match(FENCE);
			if (f) {
				if (!fence) fence = f[1][0];
				else if (f[1][0] === fence) fence = null;
				return line;
			}
			if (fence) return line;
			const m = line.match(MARKER);
			if (!m) return line;
			const params: Record<string, string> = {};
			for (const p of m[2].matchAll(PARAM)) params[p[1]] = p[2];
			return onMarker({ name: m[1], params });
		})
		.join('\n');
}

/** The distinct block names a note's markdown body uses. */
export function blockNames(markdown: string): string[] {
	if (!markdown.includes('mdpubs-block')) return [];
	const names = new Set<string>();
	mapMarkers(markdown, (ref) => {
		names.add(ref.name);
		return '';
	});
	return [...names];
}

/** Fills `{{slot}}` / `{{slot|default}}` with escaped values and drops nested markers. */
export function fillBlock(content: string, params: Record<string, string>): string {
	const filled = content.replace(SLOT, (_, key: string, fallback?: string) =>
		// Escaped first, so a value is text; then `\n` (backslash, n) breaks the line.
		escapeHtml(params[key] ?? fallback?.trim() ?? '').replace(/\\n/g, '<br />')
	);
	return mapMarkers(filled, () => '');
}

/**
 * Swaps block markers for placeholders before the note renders, and the
 * placeholders for each block's rendered HTML after. `render` must be the
 * note's own marked + sanitize pass, so a block's output is cleaned exactly
 * like the note's.
 */
export function planBlocks(
	markdown: string,
	blocks: Map<string, string> | undefined,
	render: (md: string) => string,
	opts: { showMissing?: boolean } = {}
): { markdown: string; swap: (html: string) => string } {
	if (!blocks || !markdown.includes('mdpubs-block')) {
		return { markdown, swap: (html) => html };
	}
	// Random per render, so a note can't type a placeholder of its own.
	const nonce = crypto.randomUUID().replace(/-/g, '');
	// Blocks render after the note (in swap), so the note's own headings get
	// their slugs first and its table of contents links stay put.
	const pieces: (() => string)[] = [];
	const out = mapMarkers(markdown, (ref) => {
		const content = blocks.get(ref.name);
		pieces.push(() => {
			if (content !== undefined)
				return `<div class="mdpubs-block" data-block="${ref.name}">${render(fillBlock(content, ref.params))}</div>`;
			return opts.showMissing
				? `<div class="mdpubs-block-missing">Missing block: <code>${ref.name}</code></div>`
				: '';
		});
		return `\n\nMDPUBSBLOCK${nonce}X${pieces.length - 1}X\n\n`;
	});
	const token = new RegExp(`(?:<p>\\s*)?MDPUBSBLOCK${nonce}X(\\d+)X(?:\\s*</p>)?`, 'g');
	return {
		markdown: out,
		swap: (html) => html.replace(token, (_, i) => pieces[Number(i)]?.() ?? '')
	};
}

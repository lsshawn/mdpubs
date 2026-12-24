/**
 * Internal sections: parts of a note only its company sees.
 *
 *   The proposal is RM40,000.
 *
 *   <!-- mdpubs-internal -->
 *   Our cost is RM24,000, so the margin is 40%.
 *   <!-- /mdpubs-internal -->
 *
 * The author and members of the note's company see the section, marked as
 * internal. Guests, signers and the public never get it: not in the page, the
 * API's markdown, the version history or the PDF. A marker counts only on a
 * line of its own and outside code blocks, so a doc can show the syntax. A
 * section left open hides everything after it: when unsure, hide.
 *
 * Pure: no DOM, no server.
 */

const OPEN = /^\s*<!--\s*mdpubs-internal\s*-->\s*$/i;
const CLOSE = /^\s*<!--\s*\/mdpubs-internal\s*-->\s*$/i;
const FENCE = /^\s*(```|~~~)/;

type Part = { internal: boolean; lines: string[] };

function split(content: string): Part[] | null {
	const lines = content.split('\n');
	const parts: Part[] = [{ internal: false, lines: [] }];
	let fence: string | null = null;
	let found = false;
	for (const line of lines) {
		const f = line.match(FENCE)?.[1];
		if (f && (!fence || fence === f)) fence = fence ? null : f;
		const cur = parts[parts.length - 1];
		if (!fence && !cur.internal && OPEN.test(line)) {
			found = true;
			parts.push({ internal: true, lines: [] });
		} else if (!fence && cur.internal && CLOSE.test(line)) {
			parts.push({ internal: false, lines: [] });
		} else cur.lines.push(line);
	}
	return found ? parts : null;
}

/** True if the note has an internal section. */
export const hasInternal = (content: string | null | undefined) => !!content && !!split(content);

/** The note as a guest or the public may see it: internal sections removed. */
export function hideInternal(content: string): string;
export function hideInternal(content: string | null): string | null;
export function hideInternal(content: string | null): string | null {
	if (!content) return content;
	const parts = split(content);
	if (!parts) return content;
	return parts
		.filter((p) => !p.internal)
		.map((p) => p.lines.join('\n'))
		.join('\n');
}

/** The note for its company: each internal section wrapped so the page can mark it. */
export function showInternal(content: string): string {
	const parts = split(content);
	if (!parts) return content;
	return parts
		.map((p) =>
			p.internal
				? `<div class="mdpubs-internal" data-internal="">\n\n${p.lines.join('\n')}\n\n</div>`
				: p.lines.join('\n')
		)
		.join('\n');
}

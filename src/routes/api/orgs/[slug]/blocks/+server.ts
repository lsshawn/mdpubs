/**
 * /api/orgs/[slug]/blocks — a company's blocks.
 *
 *   GET   every block, with its content
 *   POST  render a draft without saving it: { content, params? } -> { html }.
 *         The Blocks page uses this for its live preview. With { css: true } the
 *         content is a stylesheet, checked instead -> { dropped }.
 *
 * A block is reusable markdown/HTML that any note filed under the company
 * pulls in with `<!-- mdpubs-block: <name> -->` (see src/lib/server/blocks.ts).
 * One block: /api/orgs/[slug]/blocks/[name].
 */
import { type RequestEvent } from '@sveltejs/kit';
import { listBlocks, MAX_BLOCK_BYTES } from '#lib/server/org-blocks.js';
import { NoteService } from '#lib/server/api/services/note.js';
import { cleanDocCss } from '#lib/server/doc-css.js';
import { publicUrl } from '#lib/server/storage.js';
import { blockCaller, json } from './shared.js';

const noteService = new NoteService();

export async function GET(event: RequestEvent): Promise<Response> {
	const caller = await blockCaller(event);
	if (caller instanceof Response) return caller;
	return json({ company: caller.slug, blocks: await listBlocks(caller.orgId) });
}

export async function POST(event: RequestEvent): Promise<Response> {
	const caller = await blockCaller(event);
	if (caller instanceof Response) return caller;
	const input = (await event.request.json().catch(() => null)) as {
		content?: unknown;
		params?: unknown;
		css?: unknown;
	} | null;
	const content = typeof input?.content === 'string' ? input.content : '';
	if (content.length > MAX_BLOCK_BYTES) return json({ error: 'Too long.' }, 400);
	if (input?.css === true) return json({ dropped: cleanDocCss(content, publicUrl('')).dropped });
	const params =
		input?.params && typeof input.params === 'object'
			? Object.entries(input.params as Record<string, unknown>)
					.filter(([k, v]) => /^[a-zA-Z0-9_-]+$/.test(k) && typeof v === 'string')
					.map(([k, v]) => ` ${k}="${String(v).replace(/"/g, "'")}"`)
					.join('')
			: '';
	const { html } = noteService.parseMarkdownContent(`<!-- mdpubs-block: draft${params} -->`, null, {
		blocks: new Map([['draft', content]])
	});
	return json({ html });
}

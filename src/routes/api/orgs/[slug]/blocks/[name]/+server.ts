/**
 * /api/orgs/[slug]/blocks/[name] — one company block.
 *
 *   GET     the block; ?versions=1 adds every saved version; ?format=raw
 *           answers with just its content, as text (the CLI prints that)
 *   PUT     create or update: { content, description? }; each change is a new version
 *           (a stylesheet, named *-css, also answers with `dropped`: the rules
 *           that will not apply, and why)
 *   DELETE  remove it (owners and admins). Signed notes keep the version they
 *           were signed with; drafts using it render nothing in its place.
 */
import { type RequestEvent } from '@sveltejs/kit';
import {
	BlockInputError,
	blockVersions,
	deleteBlock,
	getBlock,
	saveBlock
} from '#lib/server/org-blocks.js';
import { cleanDocCss, isStyleBlock } from '#lib/server/doc-css.js';
import { publicUrl } from '#lib/server/storage.js';
import { blockCaller, json } from '../shared.js';

const missing = (name: string) => json({ error: `No block named "${name}".` }, 404);

export async function GET(event: RequestEvent): Promise<Response> {
	const caller = await blockCaller(event);
	if (caller instanceof Response) return caller;
	const name = event.params.name!;
	const block = await getBlock(caller.orgId, name);
	if (!block) return missing(name);
	if (event.url.searchParams.get('format') === 'raw') {
		return new Response(block.content, {
			headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'private, no-store' }
		});
	}
	if (event.url.searchParams.get('versions')) {
		return json({ ...block, versions: await blockVersions(caller.orgId, name) });
	}
	return json(block);
}

export async function PUT(event: RequestEvent): Promise<Response> {
	const caller = await blockCaller(event);
	if (caller instanceof Response) return caller;
	const input = await event.request.json().catch(() => null);
	if (!input || typeof input !== 'object')
		return json({ error: 'Send JSON: { content, description? }' }, 400);
	try {
		const block = await saveBlock(caller.orgId, caller.userId, event.params.name!, input);
		if (isStyleBlock(block.name)) {
			return json({ ...block, dropped: cleanDocCss(block.content, publicUrl('')).dropped });
		}
		return json(block);
	} catch (e) {
		if (e instanceof BlockInputError) return json({ error: e.message }, 400);
		throw e;
	}
}

export async function DELETE(event: RequestEvent): Promise<Response> {
	const caller = await blockCaller(event);
	if (caller instanceof Response) return caller;
	if (caller.role === 'member') {
		return json({ error: 'Only an owner or admin can delete a block.' }, 403);
	}
	const name = event.params.name!;
	return (await deleteBlock(caller.orgId, name)) ? json({ deleted: name }) : missing(name);
}

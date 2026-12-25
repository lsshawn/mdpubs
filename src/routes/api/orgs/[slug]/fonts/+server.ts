/**
 * /api/orgs/[slug]/fonts — the fonts a company's stylesheets can use.
 *
 *   GET   every font: { name, url, size }
 *   POST  upload one .woff2 (multipart, field `file`) -> the font and the
 *         @font-face rule for it; ?format=css answers with just the rule
 *
 * Any member may upload, the same as saving a block.
 */
import { type RequestEvent } from '@sveltejs/kit';
import { env } from 'cloudflare:workers';
import {
	addFont,
	FontInputError,
	fontFace,
	listFonts,
	MAX_FONT_BYTES
} from '#lib/server/org-fonts.js';
import { blockCaller, json } from '../blocks/shared.js';

export async function GET(event: RequestEvent): Promise<Response> {
	const caller = await blockCaller(event);
	if (caller instanceof Response) return caller;
	return json({ company: caller.slug, fonts: await listFonts(env.BUCKET, caller.orgId) });
}

export async function POST(event: RequestEvent): Promise<Response> {
	const caller = await blockCaller(event);
	if (caller instanceof Response) return caller;
	const file = (await event.request.formData().catch(() => null))?.get('file');
	if (!(file instanceof File))
		return json({ error: 'Send a .woff2 file in the field "file".' }, 400);
	if (file.size > MAX_FONT_BYTES) return json({ error: 'A font is at most 1 MB.' }, 400);
	try {
		const font = await addFont(env.BUCKET, caller.orgId, file.name, await file.arrayBuffer());
		if (event.url.searchParams.get('format') === 'css') {
			return new Response(fontFace(font), {
				status: 201,
				headers: { 'content-type': 'text/css; charset=utf-8', 'cache-control': 'private, no-store' }
			});
		}
		return json({ ...font, css: fontFace(font) }, 201);
	} catch (e) {
		if (e instanceof FontInputError) return json({ error: e.message }, 400);
		throw e;
	}
}

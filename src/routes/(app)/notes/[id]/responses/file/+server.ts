/** One uploaded file from a response, for the people who manage the form. */
import { error, type RequestHandler } from '@sveltejs/kit';
import { env } from 'cloudflare:workers';
import { canManageForm, isNoteFileKey, loadFormNote } from '#lib/server/form.js';

export const GET: RequestHandler = async ({ params, locals, url }) => {
	const note = await loadFormNote(params.id!);
	if (!note || !(await canManageForm(note, locals.user?.id))) throw error(404, 'Not found');
	const key = url.searchParams.get('key') ?? '';
	if (!isNoteFileKey(note, key)) throw error(404, 'Not found');
	const obj = await env.BUCKET.get(key);
	if (!obj) throw error(404, 'This file is gone.');
	const name = key.split('/').pop() ?? 'file';
	return new Response(obj.body as unknown as ReadableStream, {
		headers: {
			'content-type': obj.httpMetadata?.contentType || 'application/octet-stream',
			'content-disposition': `attachment; filename="${name.replace(/"/g, '')}"`,
			'cache-control': 'private, no-store'
		}
	});
};

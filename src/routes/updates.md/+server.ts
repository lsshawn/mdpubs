import { SITE } from '#lib/server/pseo.js';
import { updatesMarkdown } from '#lib/server/updates.js';

/** /updates.md: the changelog as plain markdown, for the copy-paste prompt on /updates. */
export function GET(): Response {
	return new Response(updatesMarkdown(SITE), {
		headers: {
			'content-type': 'text/markdown; charset=utf-8',
			'cache-control': 'public, max-age=300'
		}
	});
}

import { error } from '@sveltejs/kit';
import { config } from '#lib/config.js';
import { parseCustomComponentsInHtml } from '#lib/helpers/custom-components-parser.js';
import { SITE } from '#lib/server/pseo.js';
import { updateBySlug } from '#lib/server/updates.js';
import type { CommentsState } from '#lib/server/api/services/comments.js';
import type { PageServerLoad } from './$types';

/**
 * One update, read inside the site layout. The text and comments come from the
 * update's published note, through the same API calls as the note page
 * ((public)/[id]), so a signed-in reader comments as themselves.
 */
export const load: PageServerLoad = async ({ params, fetch, locals }) => {
	const u = updateBySlug(params.slug);
	if (!u) error(404, 'Update not found');

	const headers: Record<string, string> = {};
	if (locals.session) headers.Authorization = `Bearer ${locals.session.id}`;
	const res = await fetch(`${config.apiUrl}/notes/${u.id}?parse=markdown`, { headers });
	if (!res.ok) error(res.status === 404 ? 404 : 500, 'Update not found');
	const note = await res.json();

	const comments: CommentsState | null = note?.frontmatter?.['mdpubs-comments']
		? await fetch(`${config.apiUrl}/notes/${u.id}/comments`, { headers })
				.then((r) => (r.ok ? r.json() : null))
				.catch(() => null)
		: null;

	return {
		canonical: `${SITE}/updates/${u.slug}`,
		update: { slug: u.slug, date: u.date, title: u.title, summary: u.summary },
		noteId: u.id,
		html: parseCustomComponentsInHtml(note.html ?? '', { apiUrl: config.apiUrl }),
		comments: comments?.enabled ? comments : null,
		apiUrl: config.apiUrl
	};
};

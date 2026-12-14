import { redirect } from '@sveltejs/kit';
import { hubItems } from '#lib/server/articles.js';
import { allTemplates, heading } from '#lib/server/pseo.js';
import type { PageServerLoad } from './$types';

/**
 * The landing page is marketing copy for signed-out visitors. Anyone with a live
 * session has already read it, so send them straight to their notes — the same
 * place every in-app link points at.
 *
 * It also carries the lists for the "Read before you start" section: the real
 * templates, guides and comparison pages, read from the same files the hubs and
 * the sitemap read, so a page added there appears here without a second edit.
 */
export const load: PageServerLoad = async ({ locals }) => {
	if (locals.user) {
		return redirect(302, '/notes');
	}
	return {
		templates: allTemplates().map((t) => ({ slug: t.slug, heading: heading(t) })),
		guides: hubItems('guides').map((g) => ({ slug: g.slug, name: g.name, h1: g.h1 })),
		alternatives: hubItems('alternatives').map((a) => ({ slug: a.slug, name: a.name }))
	};
};

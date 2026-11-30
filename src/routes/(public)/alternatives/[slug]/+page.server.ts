import { error } from '@sveltejs/kit';
import { articlePage } from '#lib/server/articles.js';
import { SITE } from '#lib/server/pseo.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ params }) => {
	const data = articlePage('alternatives', params.slug, SITE);
	if (!data) error(404, 'Page not found');
	return data;
};

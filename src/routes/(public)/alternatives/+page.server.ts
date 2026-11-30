import { hubItems } from '#lib/server/articles.js';
import { SITE } from '#lib/server/pseo.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async () => ({
	canonical: `${SITE}/alternatives`,
	items: hubItems('alternatives')
});

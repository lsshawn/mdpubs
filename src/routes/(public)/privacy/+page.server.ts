import { legalPage } from '#lib/server/legal.js';
import { SITE } from '#lib/server/pseo.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = () => ({
	...legalPage('privacy'),
	canonical: `${SITE}/privacy`
});

import { updates } from '#lib/server/updates.js';
import { SITE } from '#lib/server/pseo.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async () => ({
	canonical: `${SITE}/updates`,
	updates
});

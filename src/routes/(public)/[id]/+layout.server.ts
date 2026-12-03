import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = async ({ setHeaders }) => {
	// X-Robots-Tag is set per note in +page.server.ts (off unless the owner opts in).
	setHeaders({ 'Cache-Control': 'private, no-cache' });

	return {};
};

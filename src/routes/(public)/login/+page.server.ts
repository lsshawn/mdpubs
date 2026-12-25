import { isLocalPath } from '#lib/helpers/local-path.js';
import { redirect } from '@sveltejs/kit';

import { isCustomDomainHost } from '#lib/server/host.js';
import { handoffUrl } from '#lib/server/handoff.js';
import type { RequestEvent } from './$types';

/**
 * Only allow same-site, absolute-path redirects (e.g. `/123`) so a crafted
 * `redirectTo` can't bounce users to another origin after login.
 */
function safeRedirect(target: string | null): string {
	if (isLocalPath(target)) {
		return target;
	}
	return '/account';
}

export async function load(event: RequestEvent) {
	const redirectTo = safeRedirect(event.url.searchParams.get('redirectTo'));

	if (event.locals.session !== null && event.locals.user !== null) {
		return redirect(302, redirectTo);
	}
	// On a company domain, log in through mdpubs.com so one login covers both.
	// `local=1` is the fallback when the handoff can't log this visitor in here.
	if (isCustomDomainHost(event.url.host) && !event.url.searchParams.has('local')) {
		return redirect(302, handoffUrl(event.url.host, redirectTo === '/account' ? '/' : redirectTo), {
			external: true
		});
	}
	return { redirectTo };
}

/**
 * GET /api/auth/handoff?to=https://<custom domain>/<path> — on mdpubs.com.
 * Logs the visitor in here if needed, then sends them back to the custom
 * domain with a one-time code (see src/lib/server/handoff.ts).
 */
import { redirect, type RequestEvent } from '@sveltejs/kit';
import { isCustomDomainHost } from '#lib/server/host.js';
import { getOrgByDomain, getOrgRole } from '#lib/server/org.js';
import { createHandoffCode, safePath } from '#lib/server/handoff.js';

export async function GET(event: RequestEvent) {
	const { url, locals } = event;
	if (isCustomDomainHost(url.host)) return new Response('Not here', { status: 404 });

	let to: URL;
	try {
		to = new URL(url.searchParams.get('to') ?? '');
	} catch {
		return new Response('Bad destination', { status: 400 });
	}
	const host = to.host.toLowerCase();
	const org =
		to.protocol === 'https:' && isCustomDomainHost(host) ? await getOrgByDomain(host) : null;
	// Only a domain Cloudflare has verified points at us. A pending one could be
	// anyone's server, and the code below would land there.
	if (!org || org.domainStatus !== 'active') return new Response('Unknown domain', { status: 400 });

	const path = safePath(to.pathname + to.search);

	if (!locals.user) {
		redirect(302, `/login?redirectTo=${encodeURIComponent(url.pathname + url.search)}`);
	}

	// Only the company's members get a session on its domain. Anyone else falls
	// back to that domain's own login page (email code works there).
	if (!(await getOrgRole(org.id, locals.user.id))) {
		redirect(302, `https://${host}/login?local=1&redirectTo=${encodeURIComponent(path)}`, {
			external: true
		});
	}

	const code = await createHandoffCode(locals.user.id, host);
	redirect(
		302,
		`https://${host}/api/auth/claim?code=${encodeURIComponent(code)}&to=${encodeURIComponent(path)}`,
		{ external: true }
	);
}

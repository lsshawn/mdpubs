/**
 * GET /api/orgs — the companies you belong to: { companies: [{ slug, name, role }] }.
 * The slug is what a note's `mdpubs-company:` frontmatter names. A key limited
 * to one company sees only that one.
 */
import { type RequestEvent } from '@sveltejs/kit';
import { requireApiAuth, isAuthError } from '#lib/server/api/auth.js';
import { listUserOrgs } from '#lib/server/org-blocks.js';

export async function GET(event: RequestEvent): Promise<Response> {
	const auth = await requireApiAuth(event);
	if (isAuthError(auth)) return auth;
	if (!auth.user) return Response.json({ companies: [] });
	const companies = (await listUserOrgs(auth.user.id))
		.filter((r) => !auth.orgScope || r.id === auth.orgScope)
		.map(({ slug, name, role }) => ({ slug, name, role }));
	return Response.json({ companies }, { headers: { 'cache-control': 'private, no-store' } });
}

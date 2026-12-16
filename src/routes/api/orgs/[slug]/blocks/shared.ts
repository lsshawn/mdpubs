/**
 * Who may touch a company's blocks: any member (session, full key, or a key
 * limited to this company). Deleting is for owners and admins.
 */
import { type RequestEvent } from '@sveltejs/kit';
import { and, eq, isNull } from 'drizzle-orm';
import { requireApiAuth, isAuthError } from '#lib/server/api/auth.js';
import { db } from '#lib/server/db/index.js';
import { organization } from '#lib/server/db/schema.js';
import { getOrgRole, type OrgRole } from '#lib/server/org.js';

const NO_STORE = { 'cache-control': 'private, no-store' };
export const json = (body: unknown, status = 200) =>
	Response.json(body, { status, headers: NO_STORE });

export type BlockCaller = { orgId: string; slug: string; userId: string; role: OrgRole };

export async function blockCaller(event: RequestEvent): Promise<BlockCaller | Response> {
	const auth = await requireApiAuth(event);
	if (isAuthError(auth)) return auth;
	const notFound = () => json({ error: 'Company not found, or you are not a member.' }, 404);
	if (!auth.user) return notFound();
	if (auth.isReadOnly && event.request.method !== 'GET') {
		return json({ error: 'This key is read-only.' }, 403);
	}
	const slug = (event.params.slug || '').toLowerCase();
	const [org] = await db
		.select({ id: organization.id, slug: organization.slug })
		.from(organization)
		.where(and(eq(organization.slug, slug), isNull(organization.deletedAt)))
		.limit(1);
	if (!org || (auth.orgScope && auth.orgScope !== org.id)) return notFound();
	const role = await getOrgRole(org.id, auth.user.id);
	if (!role) return notFound();
	return { orgId: org.id, slug: org.slug, userId: auth.user.id, role };
}

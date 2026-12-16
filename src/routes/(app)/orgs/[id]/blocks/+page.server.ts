import { error, redirect } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import { db } from '#lib/server/db/index.js';
import { organization } from '#lib/server/db/schema.js';
import { getOrgRole } from '#lib/server/org.js';
import { listBlocks } from '#lib/server/org-blocks.js';
import type { PageServerLoad } from './$types';

/** A company's blocks. Any member may edit; owners and admins may delete. */
export const load: PageServerLoad = async ({ params, locals }) => {
	if (!locals.user) redirect(307, '/login');
	const [org] = await db
		.select({ id: organization.id, slug: organization.slug, name: organization.name })
		.from(organization)
		.where(eq(organization.id, params.id))
		.limit(1);
	if (!org) throw error(404, 'Company not found');
	const role = await getOrgRole(org.id, locals.user.id);
	if (!role) throw error(403, 'You are not a member of this company.');
	return { org, canDelete: role !== 'member', blocks: await listBlocks(org.id) };
};

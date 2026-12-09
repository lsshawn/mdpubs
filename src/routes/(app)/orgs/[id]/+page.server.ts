import { error, redirect } from '@sveltejs/kit';
import { db } from '#lib/server/db/index.js';
import { organization, orgMember, user as userTable } from '#lib/server/db/schema.js';
import { eq } from 'drizzle-orm';
import { getOrgRole } from '#lib/server/org.js';
import { PUBLIC_CNAME_TARGET, PUBLIC_DOMAIN } from '$app/env/public';
import { listHooks } from '#lib/server/webhooks.js';
import { WEBHOOK_EVENTS } from '#lib/helpers/webhook.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ params, locals }) => {
	if (!locals.user) redirect(307, '/login');

	const [org] = await db.select().from(organization).where(eq(organization.id, params.id)).limit(1);
	if (!org) throw error(404, 'Account not found');

	const role = await getOrgRole(org.id, locals.user.id);
	if (!role) throw error(403, 'You are not a member of this account.');

	const members = await db
		.select({
			userId: orgMember.userId,
			role: orgMember.role,
			email: userTable.email,
			name: userTable.name
		})
		.from(orgMember)
		.innerJoin(userTable, eq(orgMember.userId, userTable.id))
		.where(eq(orgMember.orgId, org.id));

	const canManage = role === 'owner' || role === 'admin';
	// Webhook URLs can carry tokens: owners and admins only.
	const webhooks = canManage ? await listHooks({ orgId: org.id }) : [];

	const cnameTarget = PUBLIC_CNAME_TARGET || `cname.${PUBLIC_DOMAIN || 'mdpubs.com'}`;

	return {
		org: {
			id: org.id,
			slug: org.slug,
			name: org.name,
			customDomain: org.customDomain,
			domainStatus: org.domainStatus
		},
		role,
		canManage,
		webhooks,
		webhookEvents: [...WEBHOOK_EVENTS],
		members,
		currentUserId: locals.user.id,
		cnameTarget
	};
};

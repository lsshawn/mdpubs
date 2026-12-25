import { redirect } from '@sveltejs/kit';
import { db } from '#lib/server/db/index.js';
import { organization, orgMember } from '#lib/server/db/schema.js';
import { and, eq, isNull } from 'drizzle-orm';
import { inboxCount, pinnedNotes, recentlyEdited, sidebarBoards } from '#lib/server/activity.js';
import { invitesFor } from '#lib/server/org.js';
import type { LayoutServerLoad } from './$types';

/**
 * Data for the dashboard shell (src/routes/(app)/+layout.svelte).
 *
 * The org list feeds the sidebar's company switcher, so it is loaded once here
 * rather than per-page. `activeOrgId` is the *switcher's* selection and is
 * distinct from `defaultOrgId`: the default is the publishing fallback used when
 * a note carries no `mdpubs-company` frontmatter, while the active org is just
 * which workspace the UI is currently showing. Selecting "Personal" leaves the
 * default untouched.
 */
export const load: LayoutServerLoad = async (event) => {
	if (!event.locals.session || !event.locals.user) {
		redirect(307, '/login');
	}

	const orgs = await db
		.select({
			id: organization.id,
			slug: organization.slug,
			name: organization.name,
			role: orgMember.role
		})
		.from(orgMember)
		.innerJoin(organization, eq(orgMember.orgId, organization.id))
		.where(and(eq(orgMember.userId, event.locals.user.id), isNull(organization.deletedAt)))
		.orderBy(organization.name);

	// The sidebar's shortcuts: pinned notes, boards, and what this person edited last.
	const userId = event.locals.user.id;
	const [pinned, recent, boards, invites] = await Promise.all([
		pinnedNotes(userId),
		recentlyEdited(userId, 5),
		sidebarBoards(userId),
		invitesFor(event.locals.user.email)
	]);

	return {
		user: event.locals.user,
		orgs,
		pinned,
		recent,
		boards,
		invites,
		// Not awaited: the count streams in after the page, so it never slows a page down.
		inboxCount: inboxCount(event.locals.user).catch(() => 0),
		defaultOrgId: event.locals.user.defaultOrgId ?? null
	};
};

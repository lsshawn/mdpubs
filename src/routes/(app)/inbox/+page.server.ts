/**
 * The Inbox: everything waiting for this person, across their companies.
 * Suggested updates on notes they wrote, comment threads assigned to them, and
 * open cards assigned to them (by email or username in an assignee field).
 */
import { redirect } from '@sveltejs/kit';
import { inbox } from '#lib/server/activity.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, depends }) => {
	if (!locals.user) return redirect(302, '/login?redirectTo=/inbox');
	depends('app:inbox');
	return inbox(locals.user);
};

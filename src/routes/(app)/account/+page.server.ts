import { fail } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import { db } from '#lib/server/db/index.js';
import { notifyPref } from '#lib/server/db/schema.js';
import { isLevel, LEVEL_LABELS, LEVELS, setLevel } from '#lib/server/notify.js';
import { listTokens, revokeToken } from '#lib/server/tokens.js';
import type { Actions, PageServerLoad } from './$types';

// The AI tools connected through /install (CLI) or the MCP connector.
export const load: PageServerLoad = async ({ locals }) => {
	const email = locals.user?.email.toLowerCase();
	const [pref] = email
		? await db.select().from(notifyPref).where(eq(notifyPref.email, email)).limit(1)
		: [];
	return {
		tools: locals.user ? await listTokens(locals.user.id) : [],
		notify: {
			level: pref?.level ?? 'all',
			levels: LEVELS.map((l) => ({ value: l, label: LEVEL_LABELS[l] }))
		}
	};
};

export const actions: Actions = {
	disconnect: async ({ locals, request }) => {
		if (!locals.user) return fail(401);
		const id = (await request.formData()).get('id');
		if (typeof id !== 'string') return fail(400);
		await revokeToken(locals.user.id, id);
	},
	notify: async ({ locals, request }) => {
		if (!locals.user) return fail(401);
		const level = (await request.formData()).get('level');
		if (!isLevel(level)) return fail(400);
		await setLevel(locals.user.email, level);
		return { notifySaved: true };
	}
};

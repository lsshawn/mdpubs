import { error, fail } from '@sveltejs/kit';
import {
	followedThread,
	isLevel,
	LEVEL_LABELS,
	LEVELS,
	muteThread,
	prefByToken,
	setLevel
} from '#lib/server/notify.js';
import type { Actions, PageServerLoad } from './$types';

/** Show only enough of the address for its owner to recognise it. */
function mask(email: string): string {
	const [name, domain] = email.split('@');
	return `${name.slice(0, 2)}${'•'.repeat(Math.max(1, name.length - 2))}@${domain}`;
}

export const load: PageServerLoad = async ({ params, url }) => {
	const pref = await prefByToken(params.token);
	if (!pref) error(404, 'This link has expired.');
	const threadId = url.searchParams.get('thread');
	const thread = threadId ? await followedThread(pref.email, threadId) : null;
	return {
		email: mask(pref.email),
		level: pref.level,
		levels: LEVELS.map((l) => ({ value: l, label: LEVEL_LABELS[l] })),
		thread:
			thread && threadId ? { id: threadId, title: thread.title, muted: !!thread.mutedAt } : null,
		askOff: url.searchParams.get('off') === '1'
	};
};

export const actions: Actions = {
	level: async ({ params, request }) => {
		const pref = await prefByToken(params.token);
		if (!pref) return fail(404);
		const level = (await request.formData()).get('level');
		if (!isLevel(level)) return fail(400);
		await setLevel(pref.email, level);
		return { saved: true };
	},
	thread: async ({ params, request }) => {
		const pref = await prefByToken(params.token);
		if (!pref) return fail(404);
		const form = await request.formData();
		const id = form.get('id');
		if (typeof id !== 'string') return fail(400);
		await muteThread(pref.email, id, form.get('muted') === '1');
		return { saved: true };
	}
};

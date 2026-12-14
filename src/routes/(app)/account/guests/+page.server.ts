import { fail } from '@sveltejs/kit';
import {
	addGuests,
	guestsForOwner,
	parseEmails,
	pickableNotes,
	removeGuests,
	removeGuestsEverywhere
} from '#lib/server/guests.js';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
	const userId = locals.user!.id;
	const [guests, notes] = await Promise.all([guestsForOwner(userId), pickableNotes(userId)]);
	return { guests, notes };
};

/** The form's emails (one field per email, or one pasted list) and note ids. */
async function read(request: Request) {
	const form = await request.formData();
	const { emails, invalid } = parseEmails(form.getAll('emails').map(String).join(','));
	const notes = form.getAll('notes').map(String).filter(Boolean);
	return { emails, invalid, notes };
}

/** Signed notes refuse frontmatter edits that touch signing; say which ones. */
function done({ failed }: { failed: { title: string; error: string }[] }) {
	if (!failed.length) return { ok: true };
	return fail(409, {
		error: failed.map((f) => `${f.title || 'Untitled'}: ${f.error}`).join(' · ')
	});
}

export const actions: Actions = {
	add: async ({ locals, request }) => {
		if (!locals.user) return fail(401);
		const { emails, invalid, notes } = await read(request);
		if (invalid.length) return fail(400, { error: `Not an email: ${invalid.join(', ')}` });
		if (!emails.length) return fail(400, { error: 'Add an email' });
		if (!notes.length) return fail(400, { error: 'Pick at least one page' });
		return done(await addGuests(locals.user.id, notes, emails));
	},
	remove: async ({ locals, request }) => {
		if (!locals.user) return fail(401);
		const { emails, notes } = await read(request);
		if (!notes.length) return fail(400, { error: 'Pick at least one page' });
		return done(await removeGuests(locals.user.id, notes, emails));
	},
	revoke: async ({ locals, request }) => {
		if (!locals.user) return fail(401);
		const { emails } = await read(request);
		return done(await removeGuestsEverywhere(locals.user.id, emails));
	}
};

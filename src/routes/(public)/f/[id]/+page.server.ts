/**
 * A form note, filled in one question at a time.
 *
 * The page needs no login. `?invite=` (a person's link from the inbox) fixes
 * whose answers these are; `?r=<id>&k=<key>` (the edit link sent back after
 * submitting) loads an earlier response to change. Hidden fields named in
 * mdpubs-form-hidden are read from the query string and kept with the answers.
 */
import { error } from '@sveltejs/kit';
import { marked } from 'marked';
import { sanitizeNoteHtml } from '#lib/server/sanitize.js';
import {
	canManageForm,
	formOf,
	loadFormNote,
	readInvite,
	responseForEdit
} from '#lib/server/form.js';
import { isForm } from '#lib/form/schema.js';
import { sheetPrefill, withSheetGrids } from '#lib/server/form-sheet.js';
import type { PageServerLoad } from './$types';

const md = (s: string) => (s ? sanitizeNoteHtml(marked.parse(s, { async: false }) as string) : '');

export const load: PageServerLoad = async ({ params, url, locals, setHeaders }) => {
	const note = await loadFormNote(params.id);
	if (!note || !isForm(note.content)) throw error(404, 'Form not found');
	const base = formOf(note);
	setHeaders({ 'cache-control': 'private, no-store', 'referrer-policy': 'no-referrer' });

	const inviteToken = url.searchParams.get('invite');
	const invited = (await readInvite(note, inviteToken))?.email ?? null;
	const r = url.searchParams.get('r');
	const k = url.searchParams.get('k');
	const editing = r && k ? await responseForEdit(note, r, k) : null;
	if (r && k && !editing) throw error(403, 'That edit link is not valid any more.');

	// Grids that point at a sheet show this person's own rows, once we know who they are.
	const email = invited ?? editing?.email ?? locals.user?.email ?? '';
	const { form, grids } = await withSheetGrids(base, note.userId, {
		email: email || null,
		proven: !!email
	});

	const hidden: Record<string, string> = {};
	for (const h of form.config.hidden) {
		const v = url.searchParams.get(h);
		if (v) hidden[h] = v.slice(0, 500);
	}

	return {
		id: note.publicId,
		form: {
			...form,
			intro: md(form.intro),
			questions: form.questions.map((q) => ({ ...q, help: md(q.help) })),
			// Respondents never see the author's warnings.
			warnings: [] as string[]
		},
		invite: invited ? inviteToken : null,
		email,
		// What the sheets hold now, so a sheet grid opens filled in.
		initial: editing ? null : sheetPrefill(grids),
		emailFixed: !!invited || !!editing || !!locals.user,
		blockedByInvite: form.config.inviteOnly && !invited && !editing,
		inviteInvalid: !!inviteToken && !invited,
		editing: editing
			? { id: editing.id, key: k!, answers: editing.answers, name: editing.name }
			: null,
		hidden,
		manager: await canManageForm(note, locals.user?.id)
	};
};

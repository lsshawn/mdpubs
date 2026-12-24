/**
 * A form's responses, for the people who manage it (the author, and the
 * owners and admins of its company).
 *
 * URL state: ?view=inbox|archived|trash|summary, ?q= to search, ?page=, and
 * ?r=<id> to open one response beside the list.
 */
import { error, fail, redirect } from '@sveltejs/kit';
import {
	FormError,
	canManageForm,
	changeResponses,
	formOf,
	formUrl,
	getResponse,
	inboxCounts,
	listInvites,
	listResponses,
	loadFormNote,
	notAnswered,
	responseDto,
	revokeInvites,
	sendInvites,
	type InboxAction,
	type InboxView
} from '#lib/server/form.js';
import { isForm } from '#lib/form/schema.js';
import { answerText, isEmail, type Answers } from '#lib/form/answers.js';
import { summarize } from '#lib/form/summary.js';
import { sheetOwners } from '#lib/server/form-sheet.js';
import type { Actions, PageServerLoad } from './$types';

const PAGE = 25;
const VIEWS = ['inbox', 'archived', 'trash', 'summary'] as const;

async function managed(publicId: string, userId: string | undefined) {
	const note = await loadFormNote(publicId);
	if (!note || !(await canManageForm(note, userId))) throw error(404, 'Form not found');
	return note;
}

export const load: PageServerLoad = async ({ params, locals, url }) => {
	if (!locals.user)
		return redirect(302, `/login?redirectTo=${encodeURIComponent(url.pathname + url.search)}`);
	const note = await managed(params.id, locals.user.id);
	if (!isForm(note.content)) return redirect(302, `/notes/${note.publicId}/edit`);
	const form = formOf(note);
	const invites = await listInvites(note);

	const v = url.searchParams.get('view');
	const view = (VIEWS as readonly string[]).includes(v ?? '')
		? (v as (typeof VIEWS)[number])
		: 'inbox';
	const q = url.searchParams.get('q')?.trim() ?? '';
	const page = Math.max(1, Number(url.searchParams.get('page')) || 1);

	// The first three questions with answers make the list's columns.
	const columns = form.questions.filter((x) => x.type !== 'statement').slice(0, 3);
	const list =
		view === 'summary'
			? { rows: [], total: 0 }
			: await listResponses(note, {
					view: view as InboxView,
					q,
					limit: PAGE,
					offset: (page - 1) * PAGE
				});

	const selectedId = url.searchParams.get('r');
	const selectedRow = selectedId ? await getResponse(note, selectedId) : null;

	let summary = null;
	if (view === 'summary') {
		const all = await listResponses(note, { view: 'inbox', limit: 1000 });
		summary = {
			questions: summarize(
				form,
				all.rows.map((r) => r.answers as Answers)
			),
			total: all.total
		};
	}

	return {
		note: { publicId: note.publicId, title: note.title },
		formUrl: formUrl(url.origin, note.publicId),
		closed: form.config.closed,
		warnings: form.warnings,
		questions: form.questions
			.filter((x) => x.type !== 'statement')
			.map((x) => ({
				id: x.id,
				title: x.title,
				type: x.type,
				columns: x.columns.map((c) => c.name),
				rows: x.rows
			})),
		columns: columns.map((c) => ({ id: c.id, title: c.title })),
		view,
		q,
		page,
		pageSize: PAGE,
		total: list.total,
		counts: await inboxCounts(note),
		rows: list.rows.map((r) => {
			const dto = responseDto(form, r);
			return {
				id: dto.id,
				email: dto.email,
				name: dto.name,
				createdAt: dto.createdAt,
				updatedAt: dto.updatedAt,
				archived: dto.archived,
				cells: columns.map((c) => answerText(c, dto.answers[c.id]))
			};
		}),
		selected: selectedRow ? responseDto(form, selectedRow) : null,
		summary,
		invites,
		notAnswered: invites.filter((i) => !i.revoked && !i.answered).map((i) => i.email),
		// Owners of the sheets this form fills who haven't been invited yet.
		suggested: (await sheetOwners(form)).filter((e) => !invites.some((i) => i.email === e))
	};
};

function change(action: InboxAction) {
	return async ({ params, locals, request, url }: Parameters<Actions[string]>[0]) => {
		if (!locals.user) return fail(401, { message: 'Log in again.' });
		const note = await managed(params.id!, locals.user.id);
		const ids = (await request.formData()).getAll('ids').map(String).filter(Boolean);
		if (!ids.length) return fail(400, { message: 'Pick at least one response.' });
		const changed = await changeResponses(note, ids, action, url.origin);
		return { action, changed };
	};
}

export const actions: Actions = {
	archive: change('archive'),
	unarchive: change('unarchive'),
	delete: change('delete'),
	restore: change('restore'),
	purge: change('purge'),

	/** Kill one person's invite link. */
	revoke: async ({ params, locals, request }) => {
		if (!locals.user) return fail(401, { message: 'Log in again.' });
		const note = await managed(params.id, locals.user.id);
		const ids = (await request.formData()).getAll('invite').map(String).filter(Boolean);
		return { revoked: await revokeInvites(note, ids) };
	},

	/** Email invite links: to the typed addresses, or with remind=1 to invitees who haven't answered. */
	invite: async ({ params, locals, request, url }) => {
		if (!locals.user) return fail(401, { message: 'Log in again.' });
		const note = await managed(params.id, locals.user.id);
		const data = await request.formData();
		const remind = data.get('remind') === '1';
		const emails = remind
			? await notAnswered(note)
			: String(data.get('emails') ?? '')
					.split(/[\s,;]+/)
					.map((e) => e.trim().replace(/^.*<([^>]+)>.*$/, '$1'))
					.filter(Boolean);
		const bad = emails.filter((e) => !isEmail(e));
		if (bad.length)
			return fail(400, { message: `These don't look like emails: ${bad.slice(0, 5).join(', ')}.` });
		if (!emails.length)
			return fail(400, {
				message: remind ? 'Everyone on the list has answered.' : 'Add at least one email.'
			});
		try {
			const { sent, failed } = await sendInvites(note, emails, url.origin, {
				fromName: locals.user.username || locals.user.email.split('@')[0],
				reminder: remind
			});
			return { invited: sent.length, failed: failed.length };
		} catch (e) {
			if (e instanceof FormError) return fail(e.status, { message: e.message });
			throw e;
		}
	}
};

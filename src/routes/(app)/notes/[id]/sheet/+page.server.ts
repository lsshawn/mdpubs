/**
 * A sheet note as a spreadsheet: the grid, plus who has filled which month.
 *
 * Who may edit: the author, or any member of the note's company (the same rule
 * as updateNote). Everyone else who can read the note sees the grid read-only.
 *
 * Asking people for their numbers is done by a form whose grid points at this
 * sheet (`sheet: <id>`). The `collect` action makes one; its inbox sends the
 * invites and reminders.
 *
 * `?sheet=` picks the tab, `?period=` the month shown, so a copied URL opens
 * the same view.
 */
import { readableWhere } from '#lib/server/activity.js';
import { hideInternal } from '#lib/helpers/internal.js';
import { maskGuests } from '#lib/helpers/guest-frontmatter.js';
import { maskSigners } from '#lib/helpers/signer-mask.js';
import { error, fail, redirect } from '@sveltejs/kit';
import { and, eq, isNull, like } from 'drizzle-orm';
import { env } from 'cloudflare:workers';
import { database } from '#lib/server/api/db.js';
import { db } from '#lib/server/db/index.js';
import { note as noteTable, organization } from '#lib/server/db/schema.js';
import { canEditNote, canReadPrivateNote } from '#lib/server/org.js';
import { loadSheetNote } from '#lib/server/sheet.js';
import { allPeriods, isSheet, parseSheet } from '#lib/sheet/markdown.js';
import { isForm } from '#lib/form/schema.js';
import type { Actions, PageServerLoad } from './$types';

async function access(publicId: string, userId: string) {
	const row = await loadSheetNote(publicId);
	if (!row || (row.isPrivate && !(await canReadPrivateNote(row, userId))))
		throw error(404, 'Note not found');
	return { row, canEdit: await canEditNote(row, userId) };
}

/** The month to show: the one asked for, else this month when the sheet has it, else the first. */
function pickPeriod(periods: string[], asked: string | null) {
	if (asked && periods.some((p) => p.toLowerCase() === asked.toLowerCase())) return asked;
	const month = new Date().toLocaleString('en', { month: 'short' }).toLowerCase();
	return periods.find((p) => p.toLowerCase().startsWith(month)) ?? periods[0] ?? null;
}

/** Forms this person can edit whose grid points at this sheet: anyone may name it in theirs. */
async function formsFor(publicId: string, userId: string) {
	const rows = await db
		.select({ publicId: noteTable.publicId, title: noteTable.title, content: noteTable.content })
		.from(noteTable)
		.where(
			and(
				isNull(noteTable.deletedAt),
				like(noteTable.content, `%sheet: ${publicId}%`),
				await readableWhere(userId)
			)
		)
		.limit(20);
	return rows
		.filter((r) => isForm(r.content))
		.map((r) => ({ publicId: r.publicId, title: r.title }));
}

export const load: PageServerLoad = async ({ params, locals, url }) => {
	if (!locals.user) return redirect(302, `/login?redirectTo=${encodeURIComponent(url.pathname)}`);
	const { row, canEdit } = await access(params.id, locals.user.id);
	const raw = row.content ?? '';
	if (!isSheet(raw)) return redirect(302, `/notes/${row.publicId}/edit`);
	// Someone who can only read gets what the public page shows: no internal
	// sections, guest emails hashed.
	const content = canEdit ? raw : maskSigners(maskGuests(hideInternal(raw)));
	if (!isSheet(content)) return redirect(302, `/notes/${row.publicId}/edit`);

	const periods = allPeriods(parseSheet(content));
	return {
		note: {
			publicId: row.publicId,
			title: row.title,
			content,
			version: row.version ?? 1,
			isPrivate: row.isPrivate
		},
		canEdit,
		locked: await database.noteHasSignatures(row.id),
		periods,
		period: pickPeriod(periods, url.searchParams.get('period')),
		forms: await formsFor(row.publicId, locals.user.id)
	};
};

export const actions: Actions = {
	/** Make a form that asks each owner for their rows, then open its inbox to send it. */
	collect: async ({ params, locals }) => {
		if (!locals.user) return fail(401, { message: 'Log in again.' });
		const { row, canEdit } = await access(params.id, locals.user.id);
		if (!canEdit)
			return fail(403, { message: 'Only people who can edit this sheet can collect for it.' });
		const [org] = row.orgId
			? await db
					.select({ slug: organization.slug })
					.from(organization)
					.where(eq(organization.id, row.orgId))
					.limit(1)
			: [];
		const content = [
			'---',
			`title: ${row.title.replace(/\n/g, ' ')}: your numbers`,
			'mdpubs-form: true',
			'mdpubs-form-email: required',
			'mdpubs-form-one-per-email: true',
			'mdpubs-form-invite-only: true',
			...(org ? [`mdpubs-company: ${org.slug}`] : []),
			'---',
			'',
			`These are your rows in "${row.title}". Fill in this month's numbers, then send.`,
			'',
			'## Your numbers {#numbers}',
			'type: grid',
			`sheet: ${row.publicId}`,
			'import: true',
			''
		].join('\n');
		let created;
		try {
			const { NoteService } = await import('#lib/server/api/services/note.js');
			created = await new NoteService().createNote(
				env.BUCKET,
				locals.user.id,
				locals.user.plan || 'free',
				{ title: `${row.title}: your numbers`, content, file_extension: 'md', tags: [] },
				locals.user.defaultOrgId
			);
		} catch (e) {
			return fail(400, { message: e instanceof Error ? e.message : 'Could not make the form.' });
		}
		return redirect(303, `/notes/${created.publicId}/responses?invite=1`);
	}
};

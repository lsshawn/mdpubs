/** The responses of one view as CSV: one column per answer, grids spread into one column per cell. */
import { error, type RequestHandler } from '@sveltejs/kit';
import {
	canManageForm,
	formOf,
	listResponses,
	loadFormNote,
	responseDto,
	type InboxView
} from '#lib/server/form.js';
import { csvField, flatColumns, flatRow } from '#lib/form/answers.js';

export const GET: RequestHandler = async ({ params, locals, url }) => {
	const note = await loadFormNote(params.id!);
	if (!note || !(await canManageForm(note, locals.user?.id))) throw error(404, 'Form not found');
	const form = formOf(note);
	const v = url.searchParams.get('view');
	const view: InboxView = v === 'archived' || v === 'trash' ? v : 'inbox';
	const { rows } = await listResponses(note, { view, limit: 1000 });
	const dtos = rows.map((r) => responseDto(form, r));
	const cols = flatColumns(
		form,
		dtos.map((d) => d.answers)
	);
	const hidden = form.config.hidden;
	const header = ['id', 'email', 'name', 'submitted', 'updated', ...hidden, ...cols];
	const lines = [header.map(csvField).join(',')];
	for (const d of dtos) {
		const flat = flatRow(form, d.answers);
		lines.push(
			[
				d.id,
				d.email ?? '',
				d.name ?? '',
				d.createdAt,
				d.updatedAt,
				...hidden.map((h) => d.hidden[h] ?? ''),
				...cols.map((c) => flat[c] ?? '')
			]
				.map((x) => csvField(String(x)))
				.join(',')
		);
	}
	const name = (note.title || 'responses').replace(/[^\w -]+/g, '').trim() || 'responses';
	return new Response('\uFEFF' + lines.join('\r\n'), {
		headers: {
			'content-type': 'text/csv; charset=utf-8',
			'content-disposition': `attachment; filename="${name}.csv"`
		}
	});
};

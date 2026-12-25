/**
 * Fill a grid question from a spreadsheet the respondent picked. The browser
 * reads the file into rows of text ({ question, table: string[][] }); this
 * maps them onto the grid (rules first, AI when they fall short) and sends the
 * rows back for the respondent to check. Nothing is saved here.
 */
import { limited } from '#lib/server/limit.js';
import { json, type RequestHandler } from '@sveltejs/kit';
import { formOf, loadFormNote } from '#lib/server/form.js';
import { importTable } from '#lib/server/form-import.js';
import { isForm } from '#lib/form/schema.js';

export const POST: RequestHandler = async (event) => {
	const { params, request } = event;
	const over = await limited(event, 'COSTLY_LIMIT');
	if (over) return over;
	const note = await loadFormNote(params.id!);
	if (!note || !isForm(note.content)) return json({ error: 'Form not found' }, { status: 404 });
	const body = (await request.json().catch(() => null)) as {
		question?: string;
		table?: unknown;
		shape?: { rows?: unknown; columns?: unknown };
	} | null;
	let q = formOf(note).questions.find((x) => x.id === body?.question);
	// A sheet grid's rows are the respondent's own, worked out on their page. Nothing
	// is saved here, so mapping onto the shape they see is safe to take as given.
	if (q?.type === 'grid' && q.sheet && body?.shape) {
		const rows = Array.isArray(body.shape.rows) ? body.shape.rows.slice(0, 300).map(String) : [];
		const columns = Array.isArray(body.shape.columns)
			? (body.shape.columns as { name?: unknown }[]).slice(0, 5).map((c) => ({
					name: String(c?.name ?? '').slice(0, 60),
					type: 'text' as const,
					options: [],
					required: false
				}))
			: [];
		q = { ...q, rows, columns };
	}
	if (!q || q.type !== 'grid' || !q.import)
		return json({ error: 'That question does not take a spreadsheet.' }, { status: 400 });
	if (!Array.isArray(body?.table)) return json({ error: 'table is required.' }, { status: 400 });
	// Bounded: the first 300 rows and 60 columns, each cell up to 200 characters.
	const table = (body.table as unknown[])
		.slice(0, 300)
		.map((r) => (Array.isArray(r) ? r.slice(0, 60).map((c) => String(c ?? '').slice(0, 200)) : []));
	return json(await importTable(q, table));
};

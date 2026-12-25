/**
 * Upload one file for a file question (multipart: `question`, `file`). Returns
 * the file reference to put in that question's answer. Files are private: only
 * the people who manage the form can download them.
 */
import { limited } from '#lib/server/limit.js';
import { json, type RequestHandler } from '@sveltejs/kit';
import { FormError, loadFormNote, putUpload } from '#lib/server/form.js';
import { isForm } from '#lib/form/schema.js';

export const POST: RequestHandler = async (event) => {
	const { params, request } = event;
	const over = await limited(event, 'WRITE_LIMIT');
	if (over) return over;
	const note = await loadFormNote(params.id!);
	if (!note || !isForm(note.content)) return json({ error: 'Form not found' }, { status: 404 });
	const data = await request.formData().catch(() => null);
	const file = data?.get('file');
	const question = String(data?.get('question') ?? '');
	if (!(file instanceof File) || !question)
		return json({ error: 'Send a question id and a file.' }, { status: 400 });
	try {
		return json(await putUpload(note, question, file), { status: 201 });
	} catch (e) {
		if (e instanceof FormError) return json({ error: e.message }, { status: e.status });
		throw e;
	}
};

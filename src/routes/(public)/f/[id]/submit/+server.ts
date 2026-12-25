/**
 * POST a form's answers as JSON. Used by the form page, and open to any app
 * that wants to send answers itself (same checks, same webhooks):
 *
 *   { answers: { <question id>: value }, email?, name?, hidden?, invite?, responseId?, key? }
 *
 * 201 { response, editUrl } on a new response, 200 on an update,
 * 422 { error, errors: { <question id>: message } } when answers need fixing.
 */
import { limited } from '#lib/server/limit.js';
import { json, type RequestHandler } from '@sveltejs/kit';
import { FormError, loadFormNote, submitResponse, type SubmitInput } from '#lib/server/form.js';

const MAX_BODY = 2 * 1024 * 1024;

export const POST: RequestHandler = async (event) => {
	const { params, request, locals, url } = event;
	const over = await limited(event, 'WRITE_LIMIT');
	if (over) return over;
	const note = await loadFormNote(params.id!);
	if (!note) return json({ error: 'Form not found' }, { status: 404 });
	const text = await request.text();
	if (text.length > MAX_BODY) return json({ error: 'Too much to send at once.' }, { status: 413 });
	let body: SubmitInput;
	try {
		body = JSON.parse(text);
	} catch {
		return json({ error: 'Send the answers as JSON.' }, { status: 400 });
	}
	if (!body || typeof body !== 'object' || typeof body.answers !== 'object' || !body.answers)
		return json({ error: 'answers is required.' }, { status: 400 });
	try {
		const out = await submitResponse(note, body, {
			userId: locals.user?.id,
			userEmail: locals.user?.email,
			origin: url.origin
		});
		return json(out, { status: out.created ? 201 : 200 });
	} catch (e) {
		if (e instanceof FormError)
			return json({ error: e.message, errors: e.errors }, { status: e.status });
		throw e;
	}
};

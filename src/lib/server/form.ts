/**
 * Form notes on the server: taking answers, the edit link, invites, uploads,
 * and the responses inbox (archive, soft delete, restore) with its webhooks.
 *
 * The form itself is the note's markdown (src/lib/form/schema.ts), parsed on
 * every request, so editing the note in Neovim changes the live form. Answers
 * are checked against the form as it is when they arrive (checkAnswers).
 *
 * Who may read answers: the people who manage the note, which is its author and
 * the owners and admins of its company (canManageNote).
 */
import { hideInternal } from '#lib/helpers/internal.js';
import { createHash, randomBytes } from 'node:crypto';
import { and, desc, eq, inArray, isNotNull, isNull, like, or, sql, type SQL } from 'drizzle-orm';
import { env } from 'cloudflare:workers';
import { db } from '#lib/server/db/index.js';
import {
	formInvite,
	formResponse,
	note as noteTable,
	type FormInvite,
	type FormResponse
} from '#lib/server/db/schema.js';
import { canManageNote } from '#lib/server/org.js';
import { emitWebhook } from '#lib/server/webhooks.js';
import { sendMail } from '#lib/server/email.js';
import { parseForm, type FormDef } from '#lib/form/schema.js';
import {
	answerText,
	checkAnswers,
	isEmail,
	type Answers,
	type FileRef
} from '#lib/form/answers.js';
import type { WebhookEvent } from '#lib/helpers/webhook.js';
import { SheetError, withSheetGrids, writeSheetGrids } from '#lib/server/form-sheet.js';

export class FormError extends Error {
	status: number;
	errors?: Record<string, string>;
	constructor(message: string, status = 400, errors?: Record<string, string>) {
		super(message);
		this.status = status;
		this.errors = errors;
	}
}

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export async function loadFormNote(publicId: string) {
	const [row] = await db
		.select()
		.from(noteTable)
		.where(and(eq(noteTable.publicId, publicId), isNull(noteTable.deletedAt)))
		.limit(1);
	return row ?? null;
}
export type FormNote = NonNullable<Awaited<ReturnType<typeof loadFormNote>>>;

// Respondents never see the form note's internal sections (intro, help or
// questions inside one): src/lib/helpers/internal.ts.
export const formOf = (note: FormNote): FormDef => parseForm(hideInternal(note.content ?? ''));

export async function canManageForm(note: FormNote, userId: string | undefined | null) {
	return !!userId && (await canManageNote(note, userId));
}

// ------------------------------------------------------------------ invites

export const formUrl = (origin: string, publicId: string) => `${origin}/f/${publicId}`;
export const inviteUrl = (origin: string, publicId: string, token: string) =>
	`${formUrl(origin, publicId)}?invite=${token}`;
const editUrl = (origin: string, publicId: string, id: string, key: string) =>
	`${formUrl(origin, publicId)}?r=${id}&k=${key}`;

/** The invite behind a link's token, unless it was revoked. */
export async function readInvite(
	note: FormNote,
	token: string | null | undefined
): Promise<FormInvite | null> {
	if (!token || token.length > 64) return null;
	const [row] = await db
		.select()
		.from(formInvite)
		.where(
			and(eq(formInvite.noteId, note.id), eq(formInvite.token, token), isNull(formInvite.revokedAt))
		)
		.limit(1);
	return row ?? null;
}

export type InviteStatus = {
	id: string;
	email: string;
	sentAt: string | null;
	remindedAt: string | null;
	revoked: boolean;
	answered: boolean;
};

/** Everyone invited to this form, and whether they have a live response yet. */
export async function listInvites(note: FormNote): Promise<InviteStatus[]> {
	const rows = await db
		.select()
		.from(formInvite)
		.where(eq(formInvite.noteId, note.id))
		.orderBy(formInvite.createdAt);
	if (!rows.length) return [];
	const got = await db
		.select({ email: formResponse.email })
		.from(formResponse)
		.where(
			and(
				eq(formResponse.noteId, note.id),
				isNull(formResponse.deletedAt),
				inArray(
					formResponse.email,
					rows.map((r) => r.email)
				)
			)
		);
	const done = new Set(got.map((g) => g.email));
	return rows.map((r) => ({
		id: r.id,
		email: r.email,
		sentAt: r.sentAt?.toISOString() ?? null,
		remindedAt: r.remindedAt?.toISOString() ?? null,
		revoked: !!r.revokedAt,
		answered: done.has(r.email)
	}));
}

/** Live invites with no answer yet: who a reminder goes to. */
export async function notAnswered(note: FormNote): Promise<string[]> {
	return (await listInvites(note)).filter((i) => !i.revoked && !i.answered).map((i) => i.email);
}

/**
 * Email each person their own link. A person already invited keeps their
 * link (a reminder is the same link again), and a revoked invite gets a new
 * one, since the old link must stay dead.
 */
export async function sendInvites(
	note: FormNote,
	emails: string[],
	origin: string,
	opts: { fromName: string; reminder?: boolean }
): Promise<{ sent: string[]; failed: string[] }> {
	const form = formOf(note);
	const sent: string[] = [];
	const failed: string[] = [];
	const now = new Date();
	for (const email of [...new Set(emails.map((e) => e.trim().toLowerCase()))]
		.filter(isEmail)
		.slice(0, 500)) {
		let [inv] = await db
			.select()
			.from(formInvite)
			.where(and(eq(formInvite.noteId, note.id), eq(formInvite.email, email)))
			.limit(1);
		if (!inv)
			[inv] = await db
				.insert(formInvite)
				.values({ noteId: note.id, email, token: randomBytes(18).toString('base64url') })
				.returning();
		else if (inv.revokedAt)
			[inv] = await db
				.update(formInvite)
				.set({ revokedAt: null, token: randomBytes(18).toString('base64url') })
				.where(eq(formInvite.id, inv.id))
				.returning();
		const url = inviteUrl(origin, note.publicId, inv.token);
		try {
			await sendMail({
				to: email,
				fromName: opts.fromName,
				subject: opts.reminder ? `Reminder: ${form.title}` : form.title,
				text:
					`${opts.fromName} ${opts.reminder ? 'is still waiting on' : 'asked you to fill in'} "${form.title}".\n\n` +
					`${form.questions.filter((q) => q.type !== 'statement').length} questions. Open it here:\n${url}\n\n` +
					`The link is yours: your answers are saved under ${email}.`
			});
			await db
				.update(formInvite)
				.set(opts.reminder ? { remindedAt: now } : { sentAt: now })
				.where(eq(formInvite.id, inv.id));
			sent.push(email);
		} catch (e) {
			console.error('[form] invite failed', e);
			failed.push(email);
		}
	}
	return { sent, failed };
}

/** Kill invite links. The people keep any answers they already sent. */
export async function revokeInvites(note: FormNote, ids: string[]): Promise<number> {
	if (!ids.length) return 0;
	const rows = await db
		.update(formInvite)
		.set({ revokedAt: new Date() })
		.where(
			and(
				eq(formInvite.noteId, note.id),
				inArray(formInvite.id, ids.slice(0, 500)),
				isNull(formInvite.revokedAt)
			)
		)
		.returning({ id: formInvite.id });
	return rows.length;
}

// ------------------------------------------------------------------ responses as data

export type ResponseDto = {
	id: string;
	email: string | null;
	name: string | null;
	answers: Answers;
	/** Each visible answer as one line of text, by question title: easy to show or forward. */
	text: Record<string, string>;
	hidden: Record<string, string>;
	formVersion: number | null;
	createdAt: string;
	updatedAt: string;
	archived: boolean;
	deleted: boolean;
};

export function responseDto(form: FormDef, r: FormResponse): ResponseDto {
	const all = (r.answers ?? {}) as Answers & { _hidden?: Record<string, string> };
	const { _hidden, ...answers } = all;
	const text: Record<string, string> = {};
	for (const q of form.questions) {
		const t = answerText(q, answers[q.id]);
		if (t) text[q.title] = t;
	}
	return {
		id: r.id,
		email: r.email,
		name: r.name,
		answers,
		text,
		hidden: _hidden ?? {},
		formVersion: r.formVersion,
		createdAt: r.createdAt.toISOString(),
		updatedAt: r.updatedAt.toISOString(),
		archived: !!r.archivedAt,
		deleted: !!r.deletedAt
	};
}

function emit(note: FormNote, event: WebhookEvent, r: FormResponse, origin: string) {
	emitWebhook(
		note,
		event,
		{
			form: { id: note.publicId, url: formUrl(origin, note.publicId) },
			response: {
				...responseDto(formOf(note), r),
				url: `${origin}/notes/${note.publicId}/responses?r=${r.id}`
			}
		},
		origin
	);
}

// ------------------------------------------------------------------ taking answers

export type SubmitInput = {
	answers: Record<string, unknown>;
	email?: string;
	name?: string;
	hidden?: Record<string, unknown>;
	invite?: string;
	/** Editing an earlier response: its id and the key from its edit link. */
	responseId?: string;
	key?: string;
};

/**
 * Save a submission. A response id with its key updates that response, as
 * does a second submit from the same email on a one-per-email form (with its
 * key). Returns the edit link's key on create, so the respondent can come back.
 */
export async function submitResponse(
	note: FormNote,
	input: SubmitInput,
	ctx: { userId?: string | null; userEmail?: string | null; origin: string }
): Promise<{ response: ResponseDto; editUrl: string | null; created: boolean }> {
	const base = formOf(note);
	const cfg = base.config;
	if (!cfg.enabled) throw new FormError('This note is not a form.', 404);
	if (cfg.closed) throw new FormError('This form is closed.', 403);

	const invite = await readInvite(note, input.invite);
	const invited = invite?.email ?? null;
	if (input.invite && !invite) throw new FormError('This invite link is not valid.', 403);

	// Which earlier response this replaces, when it's an edit link.
	let existing: FormResponse | undefined;
	if (input.responseId) {
		[existing] = await db
			.select()
			.from(formResponse)
			.where(and(eq(formResponse.id, input.responseId), eq(formResponse.noteId, note.id)))
			.limit(1);
		if (!existing || existing.deletedAt || !input.key || existing.editKeyHash !== sha256(input.key))
			throw new FormError('That edit link is not valid any more.', 403);
		if (!cfg.edit) throw new FormError('Answers to this form can no longer be changed.', 403);
	}
	if (cfg.inviteOnly && !invited && !existing)
		throw new FormError('This form is by invite only. Use the link you were sent.', 403);

	// Whose answers: the invite wins, then the edit link, then the signed-in user, then what they typed.
	const email =
		(invited ?? existing?.email ?? ctx.userEmail ?? input.email ?? '').trim().toLowerCase() || null;
	const proven =
		!!invited ||
		(!!existing && existing.email === email) ||
		(!!ctx.userEmail && ctx.userEmail.toLowerCase() === email);
	const { form, grids } = await withSheetGrids(base, note.userId, { email, proven });

	const errors: Record<string, string> = {};
	if (cfg.email === 'required' && !email) errors._email = 'Your email is required.';
	if (email && !isEmail(email)) errors._email = 'That email address looks wrong.';
	const { answers, errors: answerErrors } = checkAnswers(form, input.answers ?? {});
	Object.assign(errors, answerErrors);
	if (Object.keys(errors).length) throw new FormError('Some answers need a look.', 422, errors);

	const hidden: Record<string, string> = {};
	for (const h of cfg.hidden) {
		const v = input.hidden?.[h];
		if (v !== undefined && v !== null && String(v).length) hidden[h] = String(v).slice(0, 500);
	}
	const stored: Record<string, unknown> = {
		...answers,
		...(Object.keys(hidden).length ? { _hidden: hidden } : {})
	};
	const name = typeof input.name === 'string' ? input.name.trim().slice(0, 200) || null : null;
	const now = new Date();

	if (!existing && cfg.onePerEmail && email) {
		[existing] = await db
			.select()
			.from(formResponse)
			.where(
				and(
					eq(formResponse.noteId, note.id),
					eq(formResponse.email, email),
					isNull(formResponse.deletedAt)
				)
			)
			.limit(1);
		// One per email: someone else typing your address must not overwrite you.
		if (existing && !proven && !(input.key && existing.editKeyHash === sha256(input.key)))
			throw new FormError(
				'There is already a response from this email. Use the edit link you got after sending it.',
				409
			);
	}

	// Sheet grids go into their sheets first: if a sheet refuses (signed, or
	// its rows changed hands), nothing is saved and the person can try again.
	if (email && Object.keys(grids).length) {
		try {
			await writeSheetGrids(grids, answers, email, note.userId);
		} catch (e) {
			if (e instanceof SheetError) throw new FormError(e.message, e.status);
			throw e;
		}
	}

	if (existing) {
		const [row] = await db
			.update(formResponse)
			.set({
				answers: stored,
				email: existing.email ?? email,
				name: name ?? existing.name,
				formVersion: note.version,
				updatedAt: now
			})
			.where(eq(formResponse.id, existing.id))
			.returning();
		emit(note, 'form.updated', row, ctx.origin);
		return { response: responseDto(form, row), editUrl: null, created: false };
	}

	const key = randomBytes(18).toString('base64url');
	const [row] = await db
		.insert(formResponse)
		.values({
			noteId: note.id,
			email,
			name,
			userId: ctx.userId ?? null,
			answers: stored,
			formVersion: note.version,
			editKeyHash: sha256(key),
			createdAt: now,
			updatedAt: now
		})
		.returning();
	emit(note, 'form.submitted', row, ctx.origin);
	return {
		response: responseDto(form, row),
		editUrl: cfg.edit ? editUrl(ctx.origin, note.publicId, row.id, key) : null,
		created: true
	};
}

/** A response for its edit link, or null when the key is wrong. */
export async function responseForEdit(note: FormNote, id: string, key: string) {
	const [row] = await db
		.select()
		.from(formResponse)
		.where(
			and(eq(formResponse.id, id), eq(formResponse.noteId, note.id), isNull(formResponse.deletedAt))
		)
		.limit(1);
	if (!row || !row.editKeyHash || row.editKeyHash !== sha256(key)) return null;
	return responseDto(formOf(note), row);
}

// ------------------------------------------------------------------ uploads

const safeName = (n: string) =>
	n
		.replace(/[^\w.\- ]+/g, '_')
		.replace(/\s+/g, ' ')
		.trim()
		.slice(-120) || 'file';

/**
 * Keep one uploaded file for a file question. Stored under the note's own
 * folder (so deleting the note for good removes it) behind a random segment;
 * only managers can download it, through /notes/<id>/responses/file.
 */
export async function putUpload(note: FormNote, questionId: string, file: File): Promise<FileRef> {
	const form = formOf(note);
	if (!form.config.enabled || form.config.closed) throw new FormError('This form is closed.', 403);
	const q = form.questions.find((x) => x.id === questionId);
	const sheetImport = q?.type === 'grid' && q.import;
	if (!q || (q.type !== 'file' && !sheetImport))
		throw new FormError('That question takes no files.', 400);
	const name = safeName(file.name);
	const ext = name.includes('.') ? `.${name.split('.').pop()!.toLowerCase()}` : '';
	const accept = sheetImport ? ['.csv', '.xlsx'] : q.accept;
	if (accept.length && !accept.includes(ext))
		throw new FormError(`Only ${accept.join(', ')} files.`, 415);
	const maxMb = sheetImport ? 10 : q.maxMb;
	if (file.size > maxMb * 1024 * 1024) throw new FormError(`Files up to ${maxMb} MB.`, 413);
	const key = `users/${note.userId}/notes/${note.id}/forms/${randomBytes(15).toString('base64url')}/${name}`;
	await env.BUCKET.put(key, await file.arrayBuffer(), {
		httpMetadata: { contentType: file.type || 'application/octet-stream' }
	});
	return { key, name, size: file.size, type: file.type || '' };
}

export const isNoteFileKey = (note: FormNote, key: string) =>
	key.startsWith(`users/${note.userId}/notes/${note.id}/forms/`) && !key.includes('..');

// ------------------------------------------------------------------ the inbox

export type InboxView = 'inbox' | 'archived' | 'trash';

export async function listResponses(
	note: FormNote,
	opts: { view: InboxView; q?: string; limit?: number; offset?: number; since?: Date }
) {
	const where: SQL[] = [eq(formResponse.noteId, note.id)];
	if (opts.view === 'trash') where.push(isNotNull(formResponse.deletedAt));
	else {
		where.push(isNull(formResponse.deletedAt));
		where.push(
			opts.view === 'archived'
				? isNotNull(formResponse.archivedAt)
				: isNull(formResponse.archivedAt)
		);
	}
	if (opts.q) {
		const term = `%${opts.q.replace(/[%_]/g, '')}%`;
		where.push(
			or(
				like(formResponse.email, term),
				like(formResponse.name, term),
				like(sql`${formResponse.answers}`, term)
			)!
		);
	}
	if (opts.since)
		where.push(sql`${formResponse.updatedAt} >= ${Math.floor(opts.since.getTime() / 1000)}`);
	const rows = await db
		.select()
		.from(formResponse)
		.where(and(...where))
		.orderBy(desc(formResponse.createdAt), desc(sql`rowid`))
		.limit(Math.min(opts.limit ?? 50, 1000))
		.offset(opts.offset ?? 0);
	const [{ n }] = await db
		.select({ n: sql<number>`count(*)` })
		.from(formResponse)
		.where(and(...where));
	return { rows, total: Number(n) };
}

export async function inboxCounts(note: FormNote) {
	const [c] = await db
		.select({
			inbox: sql<number>`sum(case when ${formResponse.deletedAt} is null and ${formResponse.archivedAt} is null then 1 else 0 end)`,
			archived: sql<number>`sum(case when ${formResponse.deletedAt} is null and ${formResponse.archivedAt} is not null then 1 else 0 end)`,
			trash: sql<number>`sum(case when ${formResponse.deletedAt} is not null then 1 else 0 end)`
		})
		.from(formResponse)
		.where(eq(formResponse.noteId, note.id));
	return {
		inbox: Number(c?.inbox ?? 0),
		archived: Number(c?.archived ?? 0),
		trash: Number(c?.trash ?? 0)
	};
}

export async function getResponse(note: FormNote, id: string) {
	const [row] = await db
		.select()
		.from(formResponse)
		.where(and(eq(formResponse.id, id), eq(formResponse.noteId, note.id)))
		.limit(1);
	return row ?? null;
}

export type InboxAction = 'archive' | 'unarchive' | 'delete' | 'restore' | 'purge';

/**
 * Move responses between inbox, archive and trash. `purge` deletes trashed
 * ones for good, with their files. Each change sends its webhook.
 */
export async function changeResponses(
	note: FormNote,
	ids: string[],
	action: InboxAction,
	origin: string
): Promise<number> {
	if (!ids.length) return 0;
	const rows = await db
		.select()
		.from(formResponse)
		.where(and(eq(formResponse.noteId, note.id), inArray(formResponse.id, ids.slice(0, 1000))));
	const now = new Date();
	let changed = 0;
	for (const r of rows) {
		let set: Partial<FormResponse> | null = null;
		let event: WebhookEvent | null = null;
		if (action === 'archive' && !r.archivedAt && !r.deletedAt)
			[set, event] = [{ archivedAt: now }, 'form.archived'];
		if (action === 'unarchive' && r.archivedAt && !r.deletedAt)
			[set, event] = [{ archivedAt: null }, 'form.unarchived'];
		if (action === 'delete' && !r.deletedAt) [set, event] = [{ deletedAt: now }, 'form.deleted'];
		if (action === 'restore' && r.deletedAt) [set, event] = [{ deletedAt: null }, 'form.restored'];
		if (action === 'purge' && r.deletedAt) {
			const files = Object.values(r.answers ?? {})
				.flatMap((a) => (Array.isArray(a) ? a : []))
				.filter(
					(f): f is FileRef =>
						!!f && typeof f === 'object' && 'key' in f && typeof f.key === 'string'
				)
				.map((f) => f.key)
				.filter((k) => isNoteFileKey(note, k));
			if (files.length) await env.BUCKET.delete(files).catch(() => {});
			await db.delete(formResponse).where(eq(formResponse.id, r.id));
			changed++;
			continue;
		}
		if (!set || !event) continue;
		const [row] = await db
			.update(formResponse)
			.set(set)
			.where(eq(formResponse.id, r.id))
			.returning();
		emit(note, event, row, origin);
		changed++;
	}
	return changed;
}

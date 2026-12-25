/**
 * The tools /mcp exposes to Claude and ChatGPT. Each one runs as the user the
 * access token belongs to, through the same services as the notes API.
 */
import { backlinks, myTasks, readableWhere, recentChanges } from '#lib/server/activity.js';
import { SuggestionError, openSuggestions, resolveSuggestion } from '#lib/server/linked-sync.js';
import { ViewError, addCard, setNoteField, viewCards } from '#lib/server/views.js';
import { readView, isView, type ViewFilter } from '#lib/records.js';
import { env } from 'cloudflare:workers';
import type { User } from '#lib/server/db/schema.js';
import { database, NoteLimitReachedError, NoteLockedError } from '#lib/server/api/db.js';
import { resolveNoteId } from '#lib/server/api/http.js';
import {
	InvalidAccountError,
	InvalidFrontmatterError,
	NoteService
} from '#lib/server/api/services/note.js';
import { signService } from '#lib/server/api/services/sign.js';
import { noteUrl } from '#lib/server/tokens.js';
import { canEditNote, canManageNote, getOrgBySlug, getOrgRole } from '#lib/server/org.js';
import { and, desc, eq, inArray, isNull, like, or, sql, type SQL } from 'drizzle-orm';
import { db } from '#lib/server/db/index.js';
import { note as noteTable, noteSuggestion } from '#lib/server/db/schema.js';
import { isSheet } from '#lib/sheet/markdown.js';
import { BlockInputError, listBlocks, listUserOrgs, saveBlock } from '#lib/server/org-blocks.js';
import { notifyLive } from '#lib/server/live.js';
import { commentData, emitWebhook } from '#lib/server/webhooks.js';
import {
	addComment,
	CommentError,
	getCommentsState,
	updateComment,
	type CommentDto
} from '#lib/server/api/services/comments.js';

import { isForm, parseForm } from '#lib/form/schema.js';
import type { Answers } from '#lib/form/answers.js';
import { summarize } from '#lib/form/summary.js';
import {
	FormError,
	changeResponses,
	formOf,
	formUrl,
	listResponses,
	notAnswered,
	responseDto,
	sendInvites,
	type InboxAction
} from '#lib/server/form.js';

const noteService = new NoteService();

/** How to write a signable document. Sent as the server's instructions and in the publish tool. */
export const WRITING_GUIDE = `mdpubs publishes markdown as a web page a client signs on their phone: they open the link, tap the signature box and sign with a thumb. No account, no app.

Write the document as markdown with YAML frontmatter:

---
title: Website redesign for Acme Co
mdpubs-signers:
  - Sam Rivera
mdpubs-signers-open:
  - Acme Co
mdpubs-sign-order: parallel
mdpubs-sign: true
---

Acme Co engages Rivera Studio to redesign its website.

## Scope
...

## Sign-off

**For Rivera Studio**

<!-- mdpubs-sign-here: Sam Rivera -->

**For Acme Co**

<!-- mdpubs-sign-here: Acme Co -->

Rules:
- title lives in the frontmatter. Don't repeat it as a # H1; use ## for sections.
- mdpubs-sign: true makes it signable.
- mdpubs-signers: people whose name is fixed, usually the user. mdpubs-signers-open: slots where whoever signs types their own name and email, usually the client. Ask the user for names if you don't have them.
- One <!-- mdpubs-sign-here: NAME --> where each signature goes. NAME must exactly match an entry in one of the two signer lists.
- mdpubs-sign-order: parallel lets signers sign in any order; without it they sign top to bottom.
- Optional mdpubs-signer-fields: entries like "Title?" collect extra fields at signing ("?" = optional). Name, email and date are always collected.
- Optional mdpubs-is-private: true hides it from the user's public profile; anyone with the link can still open and sign it.
- Optional mdpubs-guests: ["Ana Lee <ana@acme.com>", ben@acme.com] shares a private document with those people (the name is optional); each gets the link by email and reads it after logging in with that address. Removing an address takes access away. Entries shown as sha256:… are guests whose email is hidden from you; keep them as they are.
- Quote frontmatter values that contain ": ".
- End the frontmatter with a one-line key such as mdpubs-sign: true, never with a list. A list that is the last key is ignored.
- Write for a phone: short paragraphs, small tables.
- Once anyone signs, the document locks and can't be edited. Get the wording right before the user sends the link.
- Company documents (mdpubs-company: SLUG in the frontmatter) can pull in the company's reusable blocks, such as a letterhead or standard terms, with a line of its own: <!-- mdpubs-block: letterhead -->. Call list_blocks first and use a block wherever one fits instead of retyping it.
- Company look: a block whose name ends in -css is a stylesheet. mdpubs-style: report uses the block report-css. Write HTML with prefixed class names (acme-card, not card, which clashes with the page's own) and leave out <style> tags, which are removed. mdpubs-raw: true turns off the page's own styling of headings, tables and images. mdpubs-print with margin: 0 prints to the paper's edge.
- Text only the company should see (costs, margins, notes to the team) goes between a line <!-- mdpubs-internal --> and a line <!-- /mdpubs-internal -->. The author and company members see it marked; guests, signers and the public never get it.`;

/** How to write a form. Sent in the publish_form tool. */
export const FORM_GUIDE = `A form is a markdown note that people fill in one question at a time at its link. No account needed to answer.

---
title: Supplier sustainability questionnaire
mdpubs-form: true
mdpubs-form-email: required        # required | optional | off
mdpubs-form-one-per-email: true    # a second send from the same email updates the first
mdpubs-form-hidden: [ref]          # optional: values passed in the link (?ref=…) and kept
mdpubs-form-submit: Send my answers
---

Welcome text: everything before the first question.

## What's your company called? {#company}
type: text
required: true

## Monthly energy use {#energy}
type: grid
rows: Electricity, Diesel
columns:
- Amount: number
- Unit: select(kWh, MWh, L)
import: true

Help text goes after the settings lines.

## Your numbers this month {#numbers}
type: grid
sheet: SHEET_ID     # a sheet note's id: rows are the person's own rows there, answers go back into it
period: Feb         # optional; else the first month they haven't filled

Rules:
- Each ## heading is one question. {#id} at the end names it (answers are keyed by it); keep ids stable once people answer.
- Settings are key: value lines right under the heading: type, required, placeholder, min, max, unit, labels, multiple, other, rows, columns, import, accept, max-files, max-mb, show-if.
- Types: text, long, email, number, date, choice (options as a list; multiple: true for checkboxes; other: true for a free "Other"), dropdown, yesno, rating (max up to 10), scale (min 0 or 1, max up to 10, labels: Low, High), grid (rows fixed or left out for open rows; columns typed number, integer, percent, text, date or select(options); a * after the type makes a cell required), file (accept: .pdf, .xlsx), statement (text only).
- import: true on a grid lets people fill it from their own Excel or CSV; AI maps it when the headers don't match.
- sheet: on a grid turns it into "your rows in this sheet": each person sees only the rows that name them in the sheet's Owner column, and what they send is written into the sheet. Their email has to be proven, so send it with send_form_invites.
- show-if: <id> = value, <id> != value, <id> includes value, or <id> answered.
- mdpubs-form-closed: true stops new answers. mdpubs-form-invite-only: true accepts only invite links.
- Answers arrive by webhook (events form.submitted, form.updated, form.archived, form.unarchived, form.deleted, form.restored) when the user has one set up.`;

type ToolResult = { content: { type: 'text'; text: string }[]; isError?: boolean };

const ok = (text: string): ToolResult => ({ content: [{ type: 'text', text }] });
const fail = (text: string): ToolResult => ({ content: [{ type: 'text', text }], isError: true });

const idParam = {
	type: 'string',
	description: 'The document id returned by publish_document or list_documents.'
};

export const tools = [
	{
		name: 'publish_document',
		title: 'Publish a signable document',
		description: `Publish a proposal, contract or agreement and get the link the client signs. Pass id to update a document you published before instead of creating a new one.\n\n${WRITING_GUIDE}`,
		inputSchema: {
			type: 'object',
			properties: {
				title: { type: 'string', description: 'Document title, same as the frontmatter title.' },
				markdown: {
					type: 'string',
					description: 'The whole document: frontmatter, body and sign-here anchors.'
				},
				id: { ...idParam, description: 'Only when updating an existing document.' }
			},
			required: ['title', 'markdown']
		},
		annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true }
	},
	{
		name: 'get_document',
		title: 'Read a document',
		description:
			"Get a note's markdown, yours or your company's, to read or edit and republish. Also lists the notes that link to it.",
		inputSchema: { type: 'object', properties: { id: idParam }, required: ['id'] },
		annotations: { readOnlyHint: true }
	},
	{
		name: 'list_documents',
		title: 'List documents',
		description:
			"The user's notes, newest first, with ids and links: their own, or a company's with company. Narrow with query (title or text), tag or a field. Includes boards, sheets and forms.",
		inputSchema: {
			type: 'object',
			properties: {
				company: { type: 'string', description: 'Company slug, from list_companies.' },
				query: { type: 'string', description: 'Words in the title or text.' },
				tag: { type: 'string' },
				limit: { type: 'number', description: 'Up to 100. Default 20.' },
				offset: { type: 'number' }
			}
		},
		annotations: { readOnlyHint: true }
	},
	{
		name: 'signing_status',
		title: 'Check signatures',
		description: 'Who has signed a document, who has not, and whether it is complete.',
		inputSchema: { type: 'object', properties: { id: idParam }, required: ['id'] },
		annotations: { readOnlyHint: true }
	},
	{
		name: 'list_comments',
		title: 'Read comments',
		description:
			'The comment threads on a document: who wrote what, on which passage, and whether the thread is resolved. Open threads only unless include_resolved is true. Works on your documents and on documents of a company you manage.',
		inputSchema: {
			type: 'object',
			properties: {
				id: idParam,
				include_resolved: { type: 'boolean', description: 'Also list resolved threads.' }
			},
			required: ['id']
		},
		annotations: { readOnlyHint: true }
	},
	{
		name: 'reply_to_comment',
		title: 'Reply to a comment',
		description:
			'Post a reply in a comment thread, as the signed-in user. Readers see it in the margin straight away.',
		inputSchema: {
			type: 'object',
			properties: {
				id: idParam,
				comment_id: {
					type: 'string',
					description: 'Any comment in the thread, from list_comments.'
				},
				body: { type: 'string', description: 'The reply, plain text.' }
			},
			required: ['id', 'comment_id', 'body']
		},
		annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true }
	},
	{
		name: 'resolve_comment',
		title: 'Resolve a comment thread',
		description:
			'Mark a comment thread resolved once it is dealt with, or reopen it with reopen: true.',
		inputSchema: {
			type: 'object',
			properties: {
				id: idParam,
				comment_id: { type: 'string', description: 'The first comment of the thread.' },
				reopen: { type: 'boolean', description: 'Reopen a resolved thread instead.' }
			},
			required: ['id', 'comment_id']
		},
		annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true }
	},
	{
		name: 'list_blocks',
		title: 'List company blocks',
		description:
			'A company\'s reusable blocks (letterhead, standard terms, signature sections): name, when to use it, and content. A document with mdpubs-company: SLUG pulls one in with a line <!-- mdpubs-block: NAME -->; parameters fill {{key}} slots: <!-- mdpubs-block: NAME key="value" -->. Without company, lists the companies you belong to.',
		inputSchema: {
			type: 'object',
			properties: {
				company: { type: 'string', description: 'The company slug, as in mdpubs-company.' }
			}
		},
		annotations: { readOnlyHint: true }
	},
	{
		name: 'save_block',
		title: 'Create or update a company block',
		description:
			'Save a reusable block for a company. Saving over an existing block changes every unsigned document that uses it at once (signed ones keep their version), so tell the user what changes and get a yes first. Content is markdown or HTML; inline style works, scripts and <style> are removed. Keep HTML free of blank lines.',
		inputSchema: {
			type: 'object',
			properties: {
				company: { type: 'string', description: 'The company slug.' },
				name: { type: 'string', description: 'Lowercase letters, digits and dashes.' },
				content: { type: 'string', description: 'The whole block.' },
				description: { type: 'string', description: 'When to use it, one line.' }
			},
			required: ['company', 'name', 'content']
		},
		annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true }
	},
	{
		name: 'publish_form',
		title: 'Publish a form or questionnaire',
		description: `Publish a form (like Google Forms or Typeform) and get the link people fill in. Pass id to change a form you published before.\n\n${FORM_GUIDE}`,
		inputSchema: {
			type: 'object',
			properties: {
				title: { type: 'string', description: 'Form title, same as the frontmatter title.' },
				markdown: { type: 'string', description: 'The whole form: frontmatter and questions.' },
				id: { ...idParam, description: 'Only when updating an existing form.' }
			},
			required: ['title', 'markdown']
		},
		annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true }
	},
	{
		name: 'list_form_responses',
		title: 'Read form responses',
		description:
			'Responses to a form, newest first, as JSON: answers keyed by question id, plus each answer as text by question title. view is inbox (default), archived or trash. since (ISO date) returns only responses changed after it.',
		inputSchema: {
			type: 'object',
			properties: {
				id: idParam,
				view: { type: 'string', enum: ['inbox', 'archived', 'trash'] },
				query: { type: 'string', description: 'Search emails, names and answers.' },
				since: { type: 'string', description: 'ISO date or time.' },
				limit: { type: 'number', description: 'Up to 200, default 50.' },
				offset: { type: 'number' }
			},
			required: ['id']
		},
		annotations: { readOnlyHint: true }
	},
	{
		name: 'form_summary',
		title: 'Summarise a form',
		description:
			'Totals per question over the inbox: choice counts, rating averages, number sums, grid column sums, and who on the invite list has not answered.',
		inputSchema: { type: 'object', properties: { id: idParam }, required: ['id'] },
		annotations: { readOnlyHint: true }
	},
	{
		name: 'update_form_responses',
		title: 'Archive, delete or restore responses',
		description:
			'archive moves responses out of the inbox, unarchive brings them back, delete moves them to the trash (soft, restorable), restore takes them out of the trash.',
		inputSchema: {
			type: 'object',
			properties: {
				id: idParam,
				response_ids: { type: 'array', items: { type: 'string' } },
				action: { type: 'string', enum: ['archive', 'unarchive', 'delete', 'restore'] }
			},
			required: ['id', 'response_ids', 'action']
		},
		annotations: { readOnlyHint: false, destructiveHint: false }
	},
	{
		name: 'send_form_invites',
		title: 'Invite people to a form',
		description:
			'Email each person their own link to the form. Pass emails, or remind: true to email everyone invited who has not answered yet. A person invited before keeps the same link.',
		inputSchema: {
			type: 'object',
			properties: {
				id: idParam,
				emails: { type: 'array', items: { type: 'string' } },
				remind: { type: 'boolean' }
			},
			required: ['id']
		},
		annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true }
	},
	{
		name: 'query_notes',
		title: 'Find notes by their fields',
		description:
			"List notes by tag and frontmatter fields, like a database: every `key: value` in a note's frontmatter is a field (status, assignee, due...). Pass company to search a company's notes, else the user's personal ones. Returns each note's id, title and fields. A board is a note with mdpubs-view: board, mdpubs-view-from: tag:<tag>, mdpubs-view-group: status.",
		inputSchema: {
			type: 'object',
			properties: {
				company: { type: 'string', description: 'Company slug, from list_companies.' },
				tag: { type: 'string' },
				where: {
					type: 'object',
					description: 'Fields that must match, case ignored: { "status": "Doing" }.',
					additionalProperties: { type: 'string' }
				}
			}
		},
		annotations: { readOnlyHint: true, openWorldHint: false }
	},
	{
		name: 'set_note_field',
		title: 'Set a field on a note',
		description:
			'Set one frontmatter field on a note, such as status: Done to move a card on a board. Only that line of the note changes. An empty value removes the field; a list sets several values.',
		inputSchema: {
			type: 'object',
			properties: {
				id: idParam,
				field: { type: 'string' },
				value: { anyOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }] }
			},
			required: ['id', 'field', 'value']
		},
		annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false }
	},
	{
		name: 'my_tasks',
		title: "What's on my plate",
		description:
			"The user's open tasks: notes (cards) whose assignee field names them, not done yet, soonest due first, and comment threads assigned to them. For a standup or 'what should I do next'. Resolve a comment task with resolve_comment; move a card with set_note_field (status).",
		inputSchema: {
			type: 'object',
			properties: {
				company: { type: 'string', description: 'Only this company (slug).' },
				include_done: { type: 'boolean' }
			}
		},
		annotations: { readOnlyHint: true, openWorldHint: false }
	},
	{
		name: 'recent_changes',
		title: 'What changed lately',
		description:
			"Everything that changed in the user's notes and their companies' since a date: each note saved (who, how many saves, which lines were added and removed, whether it is new) and each new comment. Use it to catch up or prepare a huddle, then get_document for detail.",
		inputSchema: {
			type: 'object',
			properties: {
				since: {
					type: 'string',
					description: 'A date (2026-12-01) or a number of days back (7). Default 7 days.'
				},
				company: { type: 'string', description: 'Only this company (slug).' }
			}
		},
		annotations: { readOnlyHint: true, openWorldHint: false }
	},
	{
		name: 'add_card',
		title: 'Add a card to a board',
		description:
			'Add a card to a board: a new note, tagged and filled in so the board lists it. fields sets frontmatter such as status, assignee (an email or username), due (2026-12-31). To make a board, publish_document a note with mdpubs-view: board, mdpubs-view-from: tag:<tag>, mdpubs-view-group: status, mdpubs-view-columns: [Todo, Doing, Done].',
		inputSchema: {
			type: 'object',
			properties: {
				board: { ...idParam, description: 'The board note id, from list_documents.' },
				title: { type: 'string' },
				fields: { type: 'object', additionalProperties: { type: 'string' } },
				body: { type: 'string', description: 'Markdown under the frontmatter.' }
			},
			required: ['board', 'title']
		},
		annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false }
	},
	{
		name: 'trash_document',
		title: 'Move a note to the trash, or back',
		description:
			"Move one of the user's own notes to the trash, or with restore: true bring it back. Trashed notes can be restored from the app's Trash.",
		inputSchema: {
			type: 'object',
			properties: { id: idParam, restore: { type: 'boolean' } },
			required: ['id']
		},
		annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false }
	},
	{
		name: 'suggested_updates',
		title: 'Suggested updates from linked data',
		description:
			'Notes can quote other notes and stay current: an inline value is a link whose text is the value, [238](/<id>#Tab/RowKey/Column) for a sheet cell or [text](/<id>#heading "live") for a heading\'s first line; a table or section goes between <!-- mdpubs:from /<id>#Tab rows=A,B cols=Jan,Feb --> and <!-- /mdpubs:from -->. mdpubs updates those values itself when the source changes. With a rewrite prompt (a link title word, rewrite=<name> on the block, or mdpubs-rewrite: <name> in frontmatter, naming a company block or giving the instructions), it also suggests a rewrite of the paragraph around the value. This lists open suggestions (all your notes, or one with id), and accepts or dismisses one by its suggestion id.',
		inputSchema: {
			type: 'object',
			properties: {
				id: { ...idParam, description: 'Only this note.' },
				accept: { type: 'string', description: 'A suggestion id to accept.' },
				dismiss: { type: 'string', description: 'A suggestion id to dismiss.' }
			}
		},
		annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false }
	}
];

/** The company with this slug, if the user is a member. */
async function memberOrg(user: User, slug: unknown) {
	if (typeof slug !== 'string' || !slug) return null;
	const org = await getOrgBySlug(slug);
	if (!org || org.deletedAt || !(await getOrgRole(org.id, user.id))) return null;
	return org;
}

/** A document the user may moderate: their own, or one of a company they own or run. */
async function managedNote(user: User, id: unknown) {
	if (typeof id !== 'string' || !id) return null;
	const noteId = await resolveNoteId(id);
	if (noteId === null) return null;
	const note = await database.getNoteById(noteId);
	return note && !note.deletedAt && (await canManageNote(note, user.id)) ? note : null;
}

const day = (ms: number) => new Date(ms).toISOString().slice(0, 16).replace('T', ' ');

/** Threads as text: the passage, then each comment, indented replies. */
function threadsText(comments: CommentDto[], includeResolved: boolean): string {
	const roots = comments.filter((c) => !c.parentId && (includeResolved || !c.resolvedAt));
	if (!roots.length) return includeResolved ? 'No comments.' : 'No open comments.';
	return roots
		.map((r) => {
			const a = r.anchor as { quote?: string; text?: string; heading?: string } | null;
			const where = [
				a?.heading && `under "${a.heading}"`,
				(a?.quote || a?.text) && `on "${(a?.quote || a?.text || '').slice(0, 200)}"`
			]
				.filter(Boolean)
				.join(' ');
			const line = (c: CommentDto) =>
				`${c.authorName}${c.byOwner ? ' (owner)' : ''}, ${day(c.createdAt)}${c.noteVersion ? `, v${c.noteVersion}` : ''}: ${c.body}`;
			const replies = comments
				.filter((c) => c.parentId === r.id)
				.map((c) => `    ↳ [${c.id}] ${line(c)}`);
			return [
				`[${r.id}] ${r.resolvedAt ? 'RESOLVED ' : ''}${where}`,
				`  ${line(r)}`,
				...replies
			].join('\n');
		})
		.join('\n\n');
}

/** One of the user's own documents, or null. */
/** A note this user may edit: their own, or their company's. */
async function editableNote(user: User, id: unknown) {
	if (typeof id !== 'string' || !id) return null;
	const noteId = await resolveNoteId(id);
	if (noteId === null) return null;
	const note = await database.getNoteById(noteId);
	return note && !note.deletedAt && (await canEditNote(note, user.id)) ? note : null;
}

async function ownNote(user: User, id: unknown) {
	if (typeof id !== 'string' || !id) return null;
	const noteId = await resolveNoteId(id);
	if (noteId === null) return null;
	const note = await database.getNoteById(noteId);
	return note && !note.deletedAt && note.userId === user.id ? note : null;
}

export async function callTool(
	user: User,
	name: string,
	args: Record<string, unknown>,
	origin: string
): Promise<ToolResult> {
	try {
		switch (name) {
			case 'publish_document': {
				const title = typeof args.title === 'string' ? args.title.trim() : '';
				const markdown = typeof args.markdown === 'string' ? args.markdown : '';
				if (!title || !markdown) return fail('title and markdown are required.');

				let note;
				if (args.id) {
					const existing = await editableNote(user, args.id);
					if (!existing) return fail(`No document with id ${String(args.id)} that you can edit.`);
					note = await noteService.updateNote(
						env.BUCKET,
						existing.id,
						user.id,
						{ title, content: markdown },
						user.defaultOrgId
					);
				} else {
					note = await noteService.createNote(
						env.BUCKET,
						user.id,
						user.plan || 'free',
						{ title, content: markdown, file_extension: 'md' },
						user.defaultOrgId
					);
				}
				const url = await noteUrl(note, origin);
				return ok(
					`Published: ${url}\nid: ${note.publicId}\n\nGive the user this link to send to their client. To change the document later, call publish_document again with id ${note.publicId}.`
				);
			}

			case 'get_document': {
				const note = await editableNote(user, args.id);
				if (!note) return fail(`No document with id ${String(args.id)} that you can open.`);
				const from = await backlinks(note.publicId, user.id);
				return ok(
					`Link: ${await noteUrl(note, origin)}\nid: ${note.publicId}\nversion: ${note.version}` +
						(from.length
							? `\nLinked from: ${from.map((f) => `${f.title} (id ${f.id})`).join(', ')}`
							: '') +
						`\n\n${note.content ?? ''}`
				);
			}

			case 'list_documents': {
				let orgId: string | null = null;
				if (args.company) {
					const org = await memberOrg(user, args.company);
					if (!org) return fail(`You're not in a company called ${String(args.company)}.`);
					orgId = org.id;
				}
				const where: SQL[] = [isNull(noteTable.deletedAt)];
				where.push(orgId ? eq(noteTable.orgId, orgId) : eq(noteTable.userId, user.id));
				if (typeof args.query === 'string' && args.query.trim()) {
					const term = `%${args.query.trim().replace(/[%_]/g, '')}%`;
					where.push(or(like(noteTable.title, term), like(noteTable.content, term))!);
				}
				if (typeof args.tag === 'string' && args.tag)
					where.push(
						sql`exists (select 1 from json_each(${noteTable.tags}) where lower(json_each.value) = ${args.tag.toLowerCase()})`
					);
				const limit = Math.min(Math.max(Number(args.limit) || 20, 1), 100);
				const notes = await db
					.select()
					.from(noteTable)
					.where(and(...where))
					.orderBy(desc(noteTable.updatedAt))
					.limit(limit)
					.offset(Math.max(Number(args.offset) || 0, 0));
				if (notes.length === 0) return ok('No notes match.');
				const lines = await Promise.all(
					notes.map(async (n) => {
						const kind = isView(n.content)
							? ' [board]'
							: isForm(n.content)
								? ' [form]'
								: isSheet(n.content)
									? ' [sheet]'
									: '';
						const day = (n.updatedAt ?? new Date(0)).toISOString().slice(0, 10);
						return `- ${n.title}${kind} (id ${n.publicId}, updated ${day}): ${await noteUrl(n, origin)}`;
					})
				);
				return ok(lines.join('\n'));
			}

			case 'signing_status': {
				const note = await ownNote(user, args.id);
				if (!note) return fail(`No document with id ${String(args.id)} in this account.`);
				const state = await signService.getState(note);
				if (!state.enabled) {
					return ok('This document is not signable. Add mdpubs-sign: true and signers.');
				}
				const lines = state.signers.map((s) =>
					s.signed
						? `- ${s.label}: signed by ${s.name} on ${new Date(s.signedAt ?? 0).toISOString().slice(0, 10)}`
						: `- ${s.label}: not signed yet`
				);
				return ok(
					`${state.complete ? 'Fully signed.' : 'Waiting for signatures.'}\n${lines.join('\n')}`
				);
			}

			case 'list_comments': {
				const note = await managedNote(user, args.id);
				if (!note) return fail(`No document with id ${String(args.id)} that you manage.`);
				const state = await getCommentsState(note, { user, viaKey: true });
				if (!state.enabled) return ok('Comments are off for this document.');
				return ok(threadsText(state.comments, args.include_resolved === true));
			}

			case 'reply_to_comment': {
				const note = await managedNote(user, args.id);
				if (!note) return fail(`No document with id ${String(args.id)} that you manage.`);
				const comment = await addComment(
					note,
					{ user, viaKey: true },
					{ body: args.body, parentId: args.comment_id },
					null
				);
				notifyLive(note.publicId, note.content, { t: 'comments' });
				emitWebhook(note, 'comment.replied', commentData(comment), origin);
				return ok(`Replied. Reply id ${comment.id}.`);
			}

			case 'resolve_comment': {
				const note = await managedNote(user, args.id);
				if (!note) return fail(`No document with id ${String(args.id)} that you manage.`);
				const reopen = args.reopen === true;
				const { row, resolved } = await updateComment(
					note,
					{ user, viaKey: true },
					String(args.comment_id ?? ''),
					{ resolved: !reopen }
				);
				notifyLive(note.publicId, note.content, { t: 'comments' });
				if (resolved !== undefined) {
					emitWebhook(
						note,
						resolved ? 'comment.resolved' : 'comment.reopened',
						commentData(row, note),
						origin
					);
				}
				return ok(reopen ? 'Thread reopened.' : 'Thread resolved.');
			}

			case 'list_blocks': {
				if (!args.company) {
					const orgs = await listUserOrgs(user.id);
					return ok(
						orgs.length
							? `Your companies: ${orgs.map((o) => `${o.slug} (${o.name})`).join(', ')}. Call list_blocks with one of these slugs.`
							: 'You are not in any company, so there are no blocks.'
					);
				}
				const org = await memberOrg(user, args.company);
				if (!org) return fail(`No company "${String(args.company)}" that you belong to.`);
				const blocks = await listBlocks(org.id);
				if (!blocks.length) return ok(`${org.slug} has no blocks yet.`);
				return ok(
					blocks
						.map(
							(b) =>
								`## ${b.name} (v${b.version})\n${b.description || '(no description)'}\nUse: <!-- mdpubs-block: ${b.name} -->\n\n${b.content}`
						)
						.join('\n\n---\n\n')
				);
			}

			case 'save_block': {
				const org = await memberOrg(user, args.company);
				if (!org) return fail(`No company "${String(args.company)}" that you belong to.`);
				const block = await saveBlock(org.id, user.id, String(args.name ?? ''), {
					content: args.content,
					description: args.description
				});
				return ok(
					`Saved ${block.name} as version ${block.version}. Use it with <!-- mdpubs-block: ${block.name} -->.`
				);
			}

			case 'publish_form': {
				const title = typeof args.title === 'string' ? args.title.trim() : '';
				const markdown = typeof args.markdown === 'string' ? args.markdown : '';
				if (!title || !markdown) return fail('title and markdown are required.');
				if (!isForm(markdown)) return fail('A form needs mdpubs-form: true in its frontmatter.');
				let note;
				if (args.id) {
					const existing = await managedNote(user, args.id);
					if (!existing) return fail(`No form with id ${String(args.id)} that you manage.`);
					note = await noteService.updateNote(
						env.BUCKET,
						existing.id,
						user.id,
						{ title, content: markdown },
						user.defaultOrgId
					);
				} else {
					note = await noteService.createNote(
						env.BUCKET,
						user.id,
						user.plan || 'free',
						{ title, content: markdown, file_extension: 'md' },
						user.defaultOrgId
					);
				}
				const form = parseForm(note.content ?? markdown);
				return ok(
					[
						`Form link (send this): ${formUrl(origin, note.publicId)}`,
						`Responses: ${origin}/notes/${note.publicId}/responses`,
						`id: ${note.publicId}`,
						`${form.questions.length} questions: ${form.questions.map((q) => `${q.id} (${q.type})`).join(', ')}`,
						form.warnings.length
							? `Fix these:\n- ${form.warnings.join('\n- ')}`
							: 'No problems found.'
					].join('\n')
				);
			}

			case 'list_form_responses': {
				const note = await managedNote(user, args.id);
				if (!note || !isForm(note.content))
					return fail(`No form with id ${String(args.id)} that you manage.`);
				const view = args.view === 'archived' || args.view === 'trash' ? args.view : 'inbox';
				const since =
					typeof args.since === 'string' && !Number.isNaN(Date.parse(args.since))
						? new Date(args.since)
						: undefined;
				const { rows, total } = await listResponses(note, {
					view,
					q: typeof args.query === 'string' ? args.query : undefined,
					since,
					limit: Math.min(200, Math.max(1, Number(args.limit) || 50)),
					offset: Math.max(0, Number(args.offset) || 0)
				});
				const form = formOf(note);
				return ok(
					JSON.stringify({ total, responses: rows.map((r) => responseDto(form, r)) }, null, 1)
				);
			}

			case 'form_summary': {
				const note = await managedNote(user, args.id);
				if (!note || !isForm(note.content))
					return fail(`No form with id ${String(args.id)} that you manage.`);
				const { rows, total } = await listResponses(note, { view: 'inbox', limit: 1000 });
				return ok(
					JSON.stringify(
						{
							responses: total,
							notAnswered: await notAnswered(note),
							questions: summarize(
								formOf(note),
								rows.map((r) => r.answers as Answers)
							)
						},
						null,
						1
					)
				);
			}

			case 'update_form_responses': {
				const note = await managedNote(user, args.id);
				if (!note || !isForm(note.content))
					return fail(`No form with id ${String(args.id)} that you manage.`);
				const action = String(args.action);
				if (!['archive', 'unarchive', 'delete', 'restore'].includes(action))
					return fail('action is archive, unarchive, delete or restore.');
				const ids = Array.isArray(args.response_ids) ? args.response_ids.map(String) : [];
				const n = await changeResponses(note, ids, action as InboxAction, origin);
				return ok(`${n} of ${ids.length} ${ids.length === 1 ? 'response' : 'responses'} changed.`);
			}

			case 'send_form_invites': {
				const note = await managedNote(user, args.id);
				if (!note || !isForm(note.content))
					return fail(`No form with id ${String(args.id)} that you manage.`);
				const emails =
					args.remind === true
						? await notAnswered(note)
						: Array.isArray(args.emails)
							? args.emails.map(String)
							: [];
				if (!emails.length)
					return fail(
						args.remind
							? 'Everyone on the invite list has answered.'
							: 'Pass emails or remind: true.'
					);
				const { sent, failed } = await sendInvites(note, emails, origin, {
					fromName: user.username || user.email.split('@')[0],
					reminder: args.remind === true
				});
				return ok(
					`Sent to ${sent.length}: ${sent.join(', ')}${failed.length ? `\nFailed: ${failed.join(', ')}` : ''}`
				);
			}

			case 'query_notes': {
				let orgId: string | null = null;
				if (args.company) {
					const org = await memberOrg(user, args.company);
					if (!org) return fail(`You're not in a company called ${String(args.company)}.`);
					orgId = org.id;
				}
				const from: ViewFilter[] = [];
				if (typeof args.tag === 'string' && args.tag) from.push({ tag: args.tag.toLowerCase() });
				if (args.where && typeof args.where === 'object')
					for (const [key, value] of Object.entries(args.where as Record<string, unknown>))
						from.push({ key: key.toLowerCase(), value: String(value) });
				const cards = await viewCards(
					{ id: -1, userId: user.id, orgId },
					{ kind: 'table', from, group: 'status', columns: [], fields: [], date: 'due' }
				);
				return ok(
					JSON.stringify(
						cards.map((c) => ({
							id: c.publicId,
							title: c.title,
							updated: c.updatedAt,
							fields: c.props
						})),
						null,
						1
					)
				);
			}

			case 'set_note_field': {
				const value = Array.isArray(args.value) ? args.value.map(String) : String(args.value ?? '');
				const saved = await setNoteField(
					String(args.id ?? ''),
					String(args.field ?? ''),
					value,
					user
				);
				return ok(`Saved ${saved.title} (version ${saved.version}).`);
			}

			case 'my_tasks': {
				let orgId: string | null = null;
				if (args.company) {
					const org = await memberOrg(user, args.company);
					if (!org) return fail(`You're not in a company called ${String(args.company)}.`);
					orgId = org.id;
				}
				const tasks = await myTasks(user, { orgId, includeDone: args.include_done === true });
				if (!tasks.cards.length && !tasks.comments.length)
					return ok('Nothing assigned to you is open.');
				return ok(JSON.stringify(tasks, null, 1));
			}

			case 'recent_changes': {
				let orgId: string | null = null;
				if (args.company) {
					const org = await memberOrg(user, args.company);
					if (!org) return fail(`You're not in a company called ${String(args.company)}.`);
					orgId = org.id;
				}
				const raw = String(args.since ?? '7').trim();
				const since = /^\d+$/.test(raw)
					? new Date(Date.now() - Number(raw) * 86400_000)
					: new Date(raw);
				if (Number.isNaN(since.getTime()))
					return fail('since is a date like 2026-12-01, or a number of days.');
				const out = await recentChanges(user, since, { orgId });
				if (!out.notes.length && !out.comments.length)
					return ok(`Nothing changed since ${since.toISOString().slice(0, 10)}.`);
				return ok(JSON.stringify({ since: since.toISOString(), ...out }, null, 1));
			}

			case 'add_card': {
				const board = await editableNote(user, args.board);
				const cfg = board ? readView(board.content ?? '') : null;
				if (!board || !cfg)
					return fail(`No board with id ${String(args.board)} that you can edit.`);
				const fields: Record<string, string> = {};
				if (args.fields && typeof args.fields === 'object')
					for (const [k, v] of Object.entries(args.fields as Record<string, unknown>))
						fields[k.toLowerCase()] = String(v ?? '');
				const card = await addCard(board, cfg, String(args.title ?? ''), fields, user, {
					body: typeof args.body === 'string' ? args.body : ''
				});
				return ok(`Added ${card.title} (id ${card.publicId}) to ${board.title}.`);
			}

			case 'trash_document': {
				const noteId = typeof args.id === 'string' ? await resolveNoteId(args.id) : null;
				const note = noteId === null ? null : await database.getNoteById(noteId);
				if (!note || note.userId !== user.id)
					return fail(`No note with id ${String(args.id)} of yours.`);
				if (args.restore === true) {
					if (!note.deletedAt) return ok(`${note.title} is not in the trash.`);
					await noteService.restoreNote(note.id, user.id);
					return ok(`Restored ${note.title}.`);
				}
				if (note.deletedAt) return ok(`${note.title} is already in the trash.`);
				await noteService.deleteNote(env.BUCKET, note.id, user.id);
				return ok(
					`Moved ${note.title} to the trash. Restore it with trash_document and restore: true.`
				);
			}

			case 'suggested_updates': {
				const settle =
					typeof args.accept === 'string'
						? 'accept'
						: typeof args.dismiss === 'string'
							? 'dismiss'
							: null;
				if (settle) {
					try {
						const done = await resolveSuggestion(String(args[settle]), settle, user);
						return ok(
							`${settle === 'accept' ? 'Accepted' : 'Dismissed'} the suggestion on ${done.title} (id ${done.noteId}).`
						);
					} catch (e) {
						if (e instanceof SuggestionError) return fail(e.message);
						throw e;
					}
				}
				let ids: number[];
				if (args.id) {
					const n = await editableNote(user, args.id);
					if (!n) return fail(`No document with id ${String(args.id)} that you can edit.`);
					ids = [n.id];
				} else {
					const rows = await db
						.selectDistinct({ id: noteTable.id })
						.from(noteSuggestion)
						.innerJoin(noteTable, eq(noteTable.id, noteSuggestion.noteId))
						.where(
							and(
								eq(noteSuggestion.status, 'open'),
								isNull(noteTable.deletedAt),
								await readableWhere(user.id)
							)
						);
					ids = rows.map((r) => r.id);
				}
				const open = await openSuggestions(ids);
				if (!open.length) return ok('No suggested updates are waiting.');
				const notes = await db
					.select({ id: noteTable.id, publicId: noteTable.publicId, title: noteTable.title })
					.from(noteTable)
					.where(inArray(noteTable.id, [...new Set(open.map((o) => o.noteId))]));
				const byId = new Map(notes.map((n) => [n.id, n]));
				return ok(
					JSON.stringify(
						open.map((o) => ({
							suggestion: o.id,
							note: byId.get(o.noteId)?.publicId,
							title: byId.get(o.noteId)?.title,
							reason: o.reason,
							old: o.oldText,
							new: o.newText
						})),
						null,
						1
					)
				);
			}

			default:
				return fail(`Unknown tool: ${name}`);
		}
	} catch (e) {
		if (e instanceof NoteLockedError) return fail(e.message);
		if (e instanceof FormError) return fail(e.message);
		if (e instanceof ViewError) return fail(e.message);
		if (e instanceof BlockInputError) return fail(e.message);
		if (e instanceof CommentError) return fail(e.message);
		if (e instanceof InvalidFrontmatterError) return fail(e.message);
		if (e instanceof InvalidAccountError) return fail(e.message);
		if (e instanceof NoteLimitReachedError) return fail('Note limit reached on this plan.');
		console.error(`MCP tool ${name} failed:`, e);
		return fail('Something went wrong on mdpubs. Try again in a minute.');
	}
}

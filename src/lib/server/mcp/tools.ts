/**
 * The tools /mcp exposes to Claude and ChatGPT. Each one runs as the user the
 * access token belongs to, through the same services as the notes API.
 */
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
import { canManageNote, getOrgBySlug, getOrgRole } from '#lib/server/org.js';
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
- Company documents (mdpubs-company: SLUG in the frontmatter) can pull in the company's reusable blocks, such as a letterhead or standard terms, with a line of its own: <!-- mdpubs-block: letterhead -->. Call list_blocks first and use a block wherever one fits instead of retyping it.`;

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
		description: 'Get the markdown of a document you published, to edit and republish it.',
		inputSchema: { type: 'object', properties: { id: idParam }, required: ['id'] },
		annotations: { readOnlyHint: true }
	},
	{
		name: 'list_documents',
		title: 'List documents',
		description: "The user's 20 most recently updated documents, with ids and links.",
		inputSchema: { type: 'object', properties: {} },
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
					const existing = await ownNote(user, args.id);
					if (!existing) return fail(`No document with id ${String(args.id)} in this account.`);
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
				const note = await ownNote(user, args.id);
				if (!note) return fail(`No document with id ${String(args.id)} in this account.`);
				return ok(
					`Link: ${await noteUrl(note, origin)}\nid: ${note.publicId}\n\n${note.content ?? ''}`
				);
			}

			case 'list_documents': {
				const notes = (await noteService.getNotesByUserId(user.id)).slice(0, 20);
				if (notes.length === 0) return ok('No documents yet.');
				const lines = await Promise.all(
					notes.map(async (n) => `- ${n.title} (id ${n.publicId}): ${await noteUrl(n, origin)}`)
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

			default:
				return fail(`Unknown tool: ${name}`);
		}
	} catch (e) {
		if (e instanceof NoteLockedError) return fail(e.message);
		if (e instanceof BlockInputError) return fail(e.message);
		if (e instanceof CommentError) return fail(e.message);
		if (e instanceof InvalidFrontmatterError) return fail(e.message);
		if (e instanceof InvalidAccountError) return fail(e.message);
		if (e instanceof NoteLimitReachedError) return fail('Note limit reached on this plan.');
		console.error(`MCP tool ${name} failed:`, e);
		return fail('Something went wrong on mdpubs. Try again in a minute.');
	}
}

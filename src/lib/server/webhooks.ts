/**
 * Webhooks (table `webhooks`): making, listing and removing them for a person or
 * a company, and sending them when something happens on a note. A note filed
 * under a company goes to that company's hooks; any other note to its author's
 * personal hooks. Sending Runs after the response is sent, like notifyLive: a slow or broken
 * receiver never holds up a comment or a save. One try per event, 10 s timeout;
 * the hook keeps its last status and error so the owner can see it failing.
 *
 * Body: { id, event, at, note: { id, title, version, tags, url }, data }.
 * Headers: x-mdpubs-event, x-mdpubs-delivery, x-mdpubs-signature, and the same HMAC as x-webhook-timestamp +
 * x-webhook-signature-v2 for generic receivers (see helpers/webhook.ts).
 */
import { randomBytes } from 'node:crypto';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { waitUntil } from 'cloudflare:workers';
import { db } from '#lib/server/db/index.js';
import { webhook, type Note, type Webhook } from '#lib/server/db/schema.js';
import {
	cleanEvents,
	cleanUrl,
	signatureHeaders,
	wants,
	type HookDto,
	type WebhookEvent
} from '#lib/helpers/webhook.js';

export const newWebhookSecret = () => `whsec_${randomBytes(24).toString('base64url')}`;

type NoteRef = Pick<Note, 'publicId' | 'userId' | 'orgId' | 'title' | 'version' | 'tags'>;

/** Whose hooks: one company's, or one person's own (not filed under a company). */
export type HookScope = { orgId: string } | { userId: string };

const inScope = (scope: HookScope) =>
	'orgId' in scope
		? eq(webhook.orgId, scope.orgId)
		: and(eq(webhook.userId, scope.userId), isNull(webhook.orgId));

const PER_SCOPE_MAX = 20;

export type { HookDto };

/** A hook as the API and the settings page show it: never the secret, which is shown once when made. */
export function hookDto(h: Webhook): HookDto {
	return {
		id: h.id,
		url: h.url,
		events: h.events,
		tag: h.tag,
		lastStatus: h.lastStatus,
		lastError: h.lastError,
		lastAt: h.lastAt ? h.lastAt.getTime() : null,
		createdAt: h.createdAt.getTime()
	};
}

export async function listHooks(scope: HookScope): Promise<HookDto[]> {
	const rows = await db
		.select()
		.from(webhook)
		.where(inScope(scope))
		.orderBy(asc(webhook.createdAt));
	return rows.map(hookDto);
}

/** Make a hook from untrusted input. Returns it with its secret, or an error to show. */
export async function createHook(
	scope: HookScope,
	madeBy: string,
	input: Record<string, unknown>
): Promise<(HookDto & { secret: string }) | { error: string; status: number }> {
	const url = cleanUrl(input.url);
	if (typeof url !== 'string') return { ...url, status: 400 };
	const events = cleanEvents(input.events);
	if (!Array.isArray(events)) return { ...events, status: 400 };
	const tag =
		typeof input.tag === 'string' && input.tag.trim() ? input.tag.trim().slice(0, 100) : null;
	const existing = await db.select({ id: webhook.id }).from(webhook).where(inScope(scope));
	if (existing.length >= PER_SCOPE_MAX) {
		return { error: `At most ${PER_SCOPE_MAX} webhooks.`, status: 429 };
	}
	const [row] = await db
		.insert(webhook)
		.values({
			userId: madeBy,
			orgId: 'orgId' in scope ? scope.orgId : null,
			url,
			events,
			tag,
			secret: newWebhookSecret()
		})
		.returning();
	return { ...hookDto(row), secret: row.secret };
}

async function findHook(scope: HookScope, id: string): Promise<Webhook | null> {
	const [row] = await db
		.select()
		.from(webhook)
		.where(and(eq(webhook.id, id), inScope(scope)))
		.limit(1);
	return row ?? null;
}

/** False when there is no such hook in this scope. */
export async function deleteHook(scope: HookScope, id: string): Promise<boolean> {
	const gone = await db
		.delete(webhook)
		.where(and(eq(webhook.id, id), inScope(scope)))
		.returning({ id: webhook.id });
	return gone.length > 0;
}

/** Send a `ping` now and wait for the receiver's answer. Null when there is no such hook. */
export async function pingHook(scope: HookScope, id: string) {
	const h = await findHook(scope, id);
	if (!h) return null;
	const event = `evt_${randomBytes(12).toString('base64url')}`;
	const body = JSON.stringify({ id: event, event: 'ping', at: new Date().toISOString(), data: {} });
	return post(h, 'ping', event, body);
}

export function emitWebhook(
	note: NoteRef,
	event: WebhookEvent,
	data: Record<string, unknown>,
	origin = 'https://mdpubs.com'
): void {
	const sent = deliver(note, event, data, origin).catch((error) =>
		console.error('Webhook send failed:', error)
	);
	try {
		waitUntil(sent);
	} catch {
		// No request context (vite dev): the promise still runs on its own.
	}
}

async function deliver(
	note: NoteRef,
	event: WebhookEvent,
	data: Record<string, unknown>,
	origin: string
): Promise<void> {
	const scope: HookScope = note.orgId ? { orgId: note.orgId } : { userId: note.userId };
	const hooks = (await db.select().from(webhook).where(inScope(scope))).filter((h) =>
		wants(h, event, note.tags ?? [])
	);
	if (!hooks.length) return;
	const id = `evt_${randomBytes(12).toString('base64url')}`;
	const body = JSON.stringify({
		id,
		event,
		at: new Date().toISOString(),
		note: {
			id: note.publicId,
			title: note.title,
			version: note.version ?? 1,
			tags: note.tags ?? [],
			url: `${origin}/${note.publicId}`
		},
		data
	});
	await Promise.all(hooks.map((h) => post(h, event, id, body)));
}

/** POST one body to one hook and record how it went. Returns the receiver's status, or the error. */
async function post(
	h: Webhook,
	event: string,
	id: string,
	body: string
): Promise<{ status: number | null; error: string | null }> {
	let status: number | null = null;
	let error: string | null = null;
	try {
		const res = await fetch(h.url, {
			method: 'POST',
			headers: {
				'content-type': 'application/json',
				'user-agent': 'mdpubs-webhooks/1',
				'x-mdpubs-event': event,
				'x-mdpubs-delivery': id,
				...signatureHeaders(h.secret, Math.floor(Date.now() / 1000), body)
			},
			body,
			// The address was checked when it was saved; where it redirects to was not.
			redirect: 'manual',
			signal: AbortSignal.timeout(10_000)
		});
		status = res.status;
		if (!res.ok) error = (await res.text().catch(() => '')).slice(0, 300) || res.statusText;
	} catch (e) {
		error = e instanceof Error ? e.message : String(e);
	}
	await db
		.update(webhook)
		.set({ lastStatus: status, lastError: error, lastAt: new Date() })
		.where(eq(webhook.id, h.id));
	return { status, error };
}

/** What a webhook payload says about one comment. */
export function commentData(
	c: {
		id: string;
		parentId: string | null;
		body: string;
		authorName: string;
		anchor?: unknown;
		viewerId?: string | null;
		noteVersion?: number | null;
		resolvedAt?: number | Date | null;
		userId?: string | null;
		byOwner?: boolean;
	},
	note?: Pick<Note, 'userId'>
) {
	const a = (c.anchor ?? null) as { quote?: string; text?: string; heading?: string } | null;
	return {
		comment: {
			id: c.id,
			threadId: c.parentId ?? c.id,
			parentId: c.parentId,
			body: c.body,
			author: c.authorName,
			viewerId: c.viewerId ?? null,
			noteVersion: c.noteVersion ?? null,
			quote: a?.quote ?? a?.text ?? null,
			heading: a?.heading ?? null,
			resolved: !!c.resolvedAt,
			// The note's owner wrote it: a receiver that answers comments skips these, so it never answers itself.
			byOwner: c.byOwner ?? (!!c.userId && c.userId === note?.userId)
		}
	};
}

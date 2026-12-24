/**
 * Outgoing webhooks: which events exist, which hook wants which call, and how a
 * call is signed. No database or network here; src/lib/server/webhooks.ts sends.
 *
 * A receiver checks a call like this (Node):
 *
 *   const [t, v1] = header('x-mdpubs-signature').split(',').map((p) => p.split('=')[1]);
 *   const want = createHmac('sha256', SECRET).update(`${t}.${rawBody}`).digest('hex');
 *   ok = timingSafeEqual(Buffer.from(want), Buffer.from(v1)) && Date.now() / 1000 - +t < 300;
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

export const WEBHOOK_EVENTS = [
	'comment.created',
	'comment.replied',
	'comment.edited',
	'comment.resolved',
	'comment.reopened',
	'comment.deleted',
	'note.updated',
	'sign.completed',
	'form.submitted',
	'form.updated',
	'form.archived',
	'form.unarchived',
	'form.deleted',
	'form.restored'
] as const;
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];

/** A webhook as the API and the settings page show it. The secret is only in the answer that made it. */
export type HookDto = {
	id: string;
	url: string;
	events: string[];
	tag: string | null;
	lastStatus: number | null;
	lastError: string | null;
	lastAt: number | null;
	createdAt: number;
};

/** A hook's own event list, checked: unknown names are refused, none means all. */
export function cleanEvents(input: unknown): string[] | { error: string } {
	if (input == null) return ['*'];
	if (!Array.isArray(input) || input.some((e) => typeof e !== 'string')) {
		return { error: 'events is a list of event names.' };
	}
	if (!input.length || input.includes('*')) return ['*'];
	const bad = input.filter((e) => !(WEBHOOK_EVENTS as readonly string[]).includes(e));
	if (bad.length) {
		return { error: `Unknown event ${bad.join(', ')}. Known: ${WEBHOOK_EVENTS.join(', ')}.` };
	}
	return [...new Set(input as string[])];
}

/** An https address, or http to localhost for testing. */
export function cleanUrl(input: unknown): string | { error: string } {
	if (typeof input !== 'string' || input.length > 500) return { error: 'url is required.' };
	let u: URL;
	try {
		u = new URL(input.trim());
	} catch {
		return { error: 'url is not a web address.' };
	}
	const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
	if (u.protocol !== 'https:' && !(u.protocol === 'http:' && local)) {
		return { error: 'url must be https.' };
	}
	return u.toString();
}

export function wants(
	hook: { events: string[]; tag: string | null },
	event: string,
	noteTags: string[]
): boolean {
	if (!hook.events.includes('*') && !hook.events.includes(event)) return false;
	if (!hook.tag) return true;
	const tag = hook.tag.toLowerCase();
	return noteTags.some((t) => t.toLowerCase() === tag);
}

/** The `x-mdpubs-signature` header for a body sent at `t` (unix seconds). */
export function signature(secret: string, t: number, body: string): string {
	const v1 = createHmac('sha256', secret).update(`${t}.${body}`).digest('hex');
	return `t=${t},v1=${v1}`;
}

/**
 * The signing headers for a body sent at `t`: mdpubs' own, plus the same HMAC as
 * the generic `X-Webhook-Signature-V2` / `X-Webhook-Timestamp` pair that Hermes
 * and other receivers check without custom code.
 */
export function signatureHeaders(secret: string, t: number, body: string): Record<string, string> {
	const own = signature(secret, t, body);
	return {
		'x-mdpubs-signature': own,
		'x-webhook-timestamp': String(t),
		'x-webhook-signature-v2': own.split('v1=')[1]
	};
}

/** Checks a signature header; rejects one older than `toleranceSec`. */
export function verifySignature(
	secret: string,
	header: string | null,
	body: string,
	nowSec = Math.floor(Date.now() / 1000),
	toleranceSec = 300
): boolean {
	const parts = Object.fromEntries(
		(header ?? '').split(',').map((p) => p.trim().split('=') as [string, string])
	);
	const t = Number(parts.t);
	if (!Number.isFinite(t) || !parts.v1 || Math.abs(nowSec - t) > toleranceSec) return false;
	const want = Buffer.from(signature(secret, t, body).split('v1=')[1]);
	const got = Buffer.from(parts.v1);
	return want.length === got.length && timingSafeEqual(want, got);
}

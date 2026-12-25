/**
 * `mdpubs-guests` frontmatter: who a note is shared with, by email.
 *
 *   mdpubs-guests: ["Ana Lee <ana@acme.com>", ben@acme.com]
 *
 * The frontmatter is where the guest list lives, so Claude, the API and nvim
 * can edit it like any other setting. note_guests in the DB is an index of it,
 * rebuilt on every save (src/lib/server/guest-sync.ts).
 *
 * Readers who can't manage the note never see the emails: every response that
 * carries note content runs through maskGuests, which swaps each entry under the
 * key (name and address) for `sha256:<16 hex>`. Saving a masked list back keeps the guests
 * whose hash matches (see guest-sync), so a round trip loses nobody.
 */
import matter from 'gray-matter';
import { sha256 } from '@oslojs/crypto/sha2';
import { encodeHexLowerCase } from '@oslojs/encoding';
import { setFrontmatterKey } from './frontmatter-edit.ts';

export const GUESTS_KEY = 'mdpubs-guests';
const EMAIL_RE = /[^\s@,;<>"'[\]()]+@[^\s@,;<>"'[\]()]+\.[^\s@,;<>"'[\]()]+/g;
const HASH_RE = /^sha256:[0-9a-f]{16}$/;

export const isEmail = (s: string) => new RegExp(`^${EMAIL_RE.source}$`).test(s);
export const isGuestHash = (s: string) => HASH_RE.test(s);

/** The stand-in a reader sees for a guest's email. */
export function hashEmail(email: string): string {
	const bytes = sha256(new TextEncoder().encode(email.trim().toLowerCase()));
	return `sha256:${encodeHexLowerCase(bytes).slice(0, 16)}`;
}

export type Guest = {
	/** Lowercased email, or a `sha256:…` stand-in from a masked copy. */
	email: string;
	/** What the sharer calls them; shown before their account name. */
	name: string | null;
};

const NAME_JUNK = /["'\\<>[\]{},;:\r\n]+/g;
const cleanName = (s: string) =>
	s.replace(NAME_JUNK, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || null;

/** One entry: `ana@acme.com`, `Ana Lee <ana@acme.com>` or a hash. Null when it is none of those. */
export function parseGuest(raw: string, name?: string | null): Guest | null {
	const s = String(raw ?? '').trim();
	const named = s.match(/^(.*?)\s*<([^<>]+)>$/);
	const email = (named ? named[2] : s).trim().toLowerCase();
	if (!isEmail(email) && !isGuestHash(email)) return null;
	return { email, name: cleanName(name ?? (named ? named[1] : '')) };
}

/** How an entry is written back: `"Ana Lee <ana@acme.com>"` or the bare email. */
export function formatGuest(g: Guest): string {
	const name = g.name && cleanName(g.name);
	return name ? `"${name} <${g.email}>"` : g.email;
}

/**
 * Split typed or pasted text into entries: commas, semicolons and new lines
 * always split; spaces split only between bare emails, so a name stays whole.
 */
export function splitGuestText(text: string): string[] {
	return String(text ?? '')
		.split(/[,;\n]+/)
		.flatMap((p) => (p.includes('<') ? [p] : p.split(/\s+/)))
		.map((p) => p.trim())
		.filter(Boolean);
}

/** Merge lists by email; a later entry's name wins when it has one. */
export function mergeGuests(...lists: Guest[][]): Guest[] {
	const out = new Map<string, Guest>();
	for (const g of lists.flat()) {
		const had = out.get(g.email);
		out.set(g.email, { email: g.email, name: g.name ?? had?.name ?? null });
	}
	return [...out.values()];
}

/**
 * The guests in a note's frontmatter: emails (with names) and any hashes left
 * by a masked copy. Accepts a list or a comma string. Null when the key is
 * absent.
 */
export function guestsFromContent(content: string | null | undefined): Guest[] | null {
	let data: Record<string, unknown>;
	try {
		data = matter(content || '').data ?? {};
	} catch {
		return null;
	}
	if (!(GUESTS_KEY in data)) return null;
	const raw = data[GUESTS_KEY];
	const list = Array.isArray(raw)
		? raw.map((v) => String(v ?? ''))
		: typeof raw === 'string'
			? splitGuestText(raw)
			: [];
	return mergeGuests(list.map((v) => parseGuest(v)).filter((g): g is Guest => !!g));
}

/** Write the guest list as one frontmatter line; an empty list removes the key. */
export function setGuestsInContent(content: string, guests: Guest[]): string {
	const list = mergeGuests(guests).map(formatGuest);
	return setFrontmatterKey(content, GUESTS_KEY, list.length ? `[${list.join(', ')}]` : null);
}

const KEY_LINE = new RegExp(`${GUESTS_KEY}\\s*:`);
// A block-list item or indented line under the key, also inside a diff (+/-/space prefix).
const CONTINUATION = /^[+\- ]?(\s{2,}\S|\s*-\s)/;
// `Ana Lee <ana@acme.com>`: the name goes too, not just the address.
const NAMED_RE = new RegExp(
	`(?:[\\p{L}\\p{N}][^,\\[\\]"'<>:\\n]*?\\s*)?<(${EMAIL_RE.source})>`,
	'gu'
);
const hashAll = (s: string) =>
	s.replace(NAMED_RE, (_, m) => hashEmail(m)).replace(EMAIL_RE, (m) => hashEmail(m));

// A markdown code fence, also inside a diff (+/-/space prefix).
const FENCE = /^[+\- ]?\s{0,3}(```|~~~)/;

/** True if `at` in `line` sits inside inline code: an open backtick, <code> or <pre>. */
function inlineCode(line: string, at: number, openAtStart: boolean): boolean {
	const head = line.slice(0, at);
	if ((head.match(/`/g)?.length ?? 0) % 2 === 1) return true;
	const open = Math.max(head.lastIndexOf('<code'), head.lastIndexOf('<pre'));
	const close = Math.max(head.lastIndexOf('</code>'), head.lastIndexOf('</pre>'));
	return open >= 0 ? open > close : openAtStart && close < 0;
}

/**
 * Hash the emails on `mdpubs-guests` lines of a text: a note body, an HTML
 * comment, a version, a unified diff. Other emails in the note are left alone,
 * and so is code: a `mdpubs-guests` line in a code block or inline code is an
 * example the author wrote, not the note's guest list (that lives in the
 * frontmatter, which is never inside code).
 */
export function maskGuestText(text: string): string {
	if (!text.includes(GUESTS_KEY)) return text;
	return maskKeyText(text, KEY_LINE, hashAll);
}

/** Run `mask` over the lines of a frontmatter key (and its list), skipping code. */
export function maskKeyText(text: string, keyLine: RegExp, mask: (line: string) => string): string {
	let inBlock = false;
	let inFence = false;
	let inPre = false;
	return text
		.split('\n')
		.map((line) => {
			if (FENCE.test(line)) {
				inFence = !inFence;
				inBlock = false;
				return line;
			}
			const preAtStart = inPre;
			const open = line.lastIndexOf('<pre');
			const close = line.lastIndexOf('</pre>');
			if (open > close) inPre = true;
			else if (close > open) inPre = false;
			if (inFence) return line;

			const key = line.search(keyLine);
			if (key >= 0) {
				if (inlineCode(line, key, preAtStart)) {
					inBlock = false;
					return line;
				}
				// A one-line HTML comment has no list under it.
				inBlock = !line.includes('-->');
				return mask(line);
			}
			if (inBlock && !preAtStart && CONTINUATION.test(line)) return mask(line);
			inBlock = false;
			return line;
		})
		.join('\n');
}

/**
 * Mask a whole response body (note JSON, version list): every string goes
 * through maskGuestText, and a parsed `mdpubs-guests` frontmatter value has
 * every email hashed.
 */
export function maskGuests<T>(value: T): T {
	const walk = (v: unknown, key?: string): unknown => {
		if (key === GUESTS_KEY) {
			if (typeof v === 'string') return hashAll(v);
			if (Array.isArray(v)) return v.map((x) => (typeof x === 'string' ? hashAll(x) : x));
		}
		if (typeof v === 'string') return maskGuestText(v);
		if (Array.isArray(v)) return v.map((x) => walk(x));
		if (v && typeof v === 'object' && !(v instanceof Date)) {
			return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, k)]));
		}
		return v;
	};
	return walk(value) as T;
}

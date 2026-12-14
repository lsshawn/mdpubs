/**
 * `mdpubs-guests` frontmatter: who a note is shared with, by email.
 *
 *   mdpubs-guests: [ana@acme.com, ben@acme.com]
 *
 * The frontmatter is where the guest list lives, so Claude, the API and nvim
 * can edit it like any other setting. note_guests in the DB is an index of it,
 * rebuilt on every save (src/lib/server/guest-sync.ts).
 *
 * Readers who can't manage the note never see the emails: every response that
 * carries note content runs through maskGuests, which swaps each address under
 * the key for `sha256:<16 hex>`. Saving a masked list back keeps the guests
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

/**
 * The guest entries in a note's frontmatter, lowercased: emails and any
 * hashes left by a masked copy. Accepts a list or a comma string. Null when
 * the key is absent.
 */
export function guestsFromContent(content: string | null | undefined): string[] | null {
	let data: Record<string, unknown>;
	try {
		data = matter(content || '').data ?? {};
	} catch {
		return null;
	}
	if (!(GUESTS_KEY in data)) return null;
	const raw = data[GUESTS_KEY];
	const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(/[,;\s]+/) : [];
	const out = list
		.map((v) =>
			String(v ?? '')
				.trim()
				.toLowerCase()
		)
		.filter((v) => isEmail(v) || isGuestHash(v));
	return [...new Set(out)];
}

/** Write the guest list as one frontmatter line; an empty list removes the key. */
export function setGuestsInContent(content: string, entries: string[]): string {
	const list = [...new Set(entries.map((e) => e.trim().toLowerCase()).filter(Boolean))];
	return setFrontmatterKey(content, GUESTS_KEY, list.length ? `[${list.join(', ')}]` : null);
}

const KEY_LINE = new RegExp(`${GUESTS_KEY}\\s*:`);
// A block-list item or indented line under the key, also inside a diff (+/-/space prefix).
const CONTINUATION = /^[+\- ]?(\s{2,}\S|\s*-\s)/;
const hashAll = (s: string) => s.replace(EMAIL_RE, (m) => hashEmail(m));

/**
 * Hash the emails on `mdpubs-guests` lines of a text: a note body, an HTML
 * comment, a version, a unified diff. Other emails in the note are left alone.
 */
export function maskGuestText(text: string): string {
	if (!text.includes(GUESTS_KEY)) return text;
	let inBlock = false;
	return text
		.split('\n')
		.map((line) => {
			if (KEY_LINE.test(line)) {
				inBlock = true;
				return hashAll(line);
			}
			if (inBlock && CONTINUATION.test(line)) return hashAll(line);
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

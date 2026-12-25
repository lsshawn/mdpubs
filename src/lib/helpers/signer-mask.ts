/**
 * Signers' emails are for the people who work on a document. A signing link can
 * be opened by anyone who has it, so everyone else gets a hint of each address
 * (enough for the right person to know which of theirs to type) and never the
 * address itself. The stored note, and the hash people sign, are not touched.
 */
import { maskGuestText, maskKeyText } from './guest-frontmatter.ts';
import { hideInternal } from './internal.ts';

const EMAIL = /[^\s@,;<>"'[\]()|]+@[^\s@,;<>"'[\]()|]+\.[^\s@,;<>"'[\]()|]+/g;
const SIGNERS_KEY = 'mdpubs-signers';
// `mdpubs-signers:` in frontmatter, `<!-- mdpubs-signer: … -->` in an HTML pub.
const KEY_LINE = /mdpubs-signers?\s*:/;

/** `kw@example.com` → `k•••@example.com` */
export const emailHint = (email: string) =>
	email.replace(/^\s*([^\s@])[^@]*@/, (_, first: string) => `${first}•••@`);

/** Every address in a piece of text, as a hint. */
export const hideEmails = (s: string) => s.replace(EMAIL, (m) => emailHint(m));

/** `Name <email>` keeps the name only; a bare address becomes its hint. */
const maskEntry = (s: string) =>
	hideEmails(s.replace(/([^\s"'[,:-][^"'[,:<>]*?)\s*<\s*[^<>\s]+@[^<>\s]+\s*>/g, '$1'));

export const maskSignerText = (text: string) =>
	text.includes('mdpubs-signer') ? maskKeyText(text, KEY_LINE, maskEntry) : text;

/**
 * A note's text as this reader may see it. Diffs must be taken between texts that
 * went through this: a finished diff can start halfway down an address list,
 * below the key that marks it, where no mask would recognise it.
 */
export function textFor(reader: { manages: boolean; insider: boolean }): (text: string) => string {
	if (reader.manages) return (t) => t;
	if (reader.insider) return maskGuestText;
	return (t) => maskSignerText(maskGuestText(hideInternal(t)));
}

/** Mask a whole response body: every string, and a parsed `mdpubs-signers` list. */
export function maskSigners<T>(value: T): T {
	const walk = (v: unknown, key?: string): unknown => {
		if (key === SIGNERS_KEY) {
			if (typeof v === 'string') return maskEntry(v);
			if (Array.isArray(v)) return v.map((x) => (typeof x === 'string' ? maskEntry(x) : x));
		}
		if (typeof v === 'string') return maskSignerText(v);
		if (Array.isArray(v)) return v.map((x) => walk(x));
		if (v && typeof v === 'object' && !(v instanceof Date)) {
			return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, k)]));
		}
		return v;
	};
	return walk(value) as T;
}

type MaskableSigner = { name: string; label?: string; email: string; emailHint?: string };

/** Signing state for someone who doesn't work on the note: only their own address is whole. */
export function maskSignState<S extends { signers: MaskableSigner[] }>(
	state: S,
	ownEmail: string | null | undefined
): S {
	const own = (ownEmail ?? '').trim().toLowerCase();
	return {
		...state,
		signers: state.signers.map((s) => {
			if (!s.email || (own && s.email.trim().toLowerCase() === own)) return s;
			return {
				...s,
				name: hideEmails(s.name),
				...(s.label === undefined ? {} : { label: hideEmails(s.label) }),
				email: '',
				emailHint: emailHint(s.email)
			};
		})
	};
}

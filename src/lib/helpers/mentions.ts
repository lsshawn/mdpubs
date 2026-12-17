export type Person = { name: string; email: string };

/** `@name@example.com`: tags someone who is not on the document yet. */
const EMAIL_TAG = /(?:^|\s)@([^\s@,;]+@[^\s@,;]+\.[^\s@,;]*[^\s@,;.!?)])/g;

/**
 * A display name made from an address, so a tag can show a name instead of the
 * email: "john.smith@corp.com" becomes "John Smith".
 */
export function nameFromEmail(email: string): string {
	const words = email
		.split('@')[0]
		.split(/[._+-]+/)
		.filter(Boolean)
		.slice(0, 3)
		.map((w) => w[0].toUpperCase() + w.slice(1).toLowerCase());
	return (words.join(' ') || 'Guest').slice(0, 30);
}

/** `@email` tags in a body swapped for `@Name`, given the name to use for each address. */
export function swapEmailTags(body: string, nameOf: (email: string) => string | null): string {
	let out = '';
	let from = 0;
	for (const [start, end] of emailTagSpans(body)) {
		const name = nameOf(body.slice(start + 1, end).toLowerCase());
		if (!name) continue;
		out += body.slice(from, start) + `@${name}`;
		from = end;
	}
	return out + body.slice(from);
}

/** Addresses tagged in a comment, lowercased, first ones only. */
export function emailTags(body: string, max = 5): string[] {
	const out = new Set<string>();
	for (const m of body.matchAll(EMAIL_TAG)) {
		if (m[1].length <= 200) out.add(m[1].toLowerCase());
		if (out.size >= max) break;
	}
	return [...out];
}

/** Where each `@email` tag starts and ends in the body. */
function emailTagSpans(body: string): [number, number][] {
	return [...body.matchAll(EMAIL_TAG)].map((m) => {
		const end = m.index + m[0].length;
		return [end - m[1].length - 1, end];
	});
}

/**
 * People named as `@Name` in a comment. Longest names are tried first, so
 * "@Ann Lee" finds Ann Lee and not Ann. A name must end at a non-letter:
 * "@Annabel" is not "@Ann".
 */
export function findMentions(body: string, people: Person[]): Person[] {
	const text = body.toLowerCase();
	const found = new Map<string, Person>();
	// An `@email` tag is not also an `@Name` mention of whoever shares its first letters.
	const taken: [number, number][] = emailTagSpans(body);
	for (const p of [...people].sort((a, b) => b.name.length - a.name.length)) {
		const needle = `@${p.name.toLowerCase()}`;
		let at = text.indexOf(needle);
		while (at !== -1) {
			const end = at + needle.length;
			const next = text[end];
			const inside = taken.some(([s, e]) => at >= s && at < e);
			if (!inside && (!next || !/[\p{L}\p{N}_]/u.test(next))) {
				found.set(p.email, p);
				taken.push([at, end]);
				break;
			}
			at = text.indexOf(needle, at + 1);
		}
	}
	return [...found.values()];
}

/** A comment cut into plain text and `@Name` mentions, for showing mentions apart. */
export function splitMentions(body: string, names: string[]): { text: string; mention: boolean }[] {
	if (!body.includes('@')) return [{ text: body, mention: false }];
	const lower = body.toLowerCase();
	const sorted = [...names].sort((a, b) => b.length - a.length).map((n) => n.toLowerCase());
	const out: { text: string; mention: boolean }[] = [];
	const tags = emailTagSpans(body);
	let from = 0;
	let i = body.indexOf('@');
	while (i !== -1) {
		const tag = tags.find(([s]) => s === i);
		if (tag) {
			if (i > from) out.push({ text: body.slice(from, i), mention: false });
			from = tag[1];
			out.push({ text: body.slice(i, from), mention: true });
			i = body.indexOf('@', from);
			continue;
		}
		const hit = sorted.find((n) => {
			if (!lower.startsWith(n, i + 1)) return false;
			const next = lower[i + 1 + n.length];
			return !next || !/[\p{L}\p{N}_]/u.test(next);
		});
		if (hit) {
			if (i > from) out.push({ text: body.slice(from, i), mention: false });
			from = i + 1 + hit.length;
			out.push({ text: body.slice(i, from), mention: true });
			i = body.indexOf('@', from);
		} else {
			i = body.indexOf('@', i + 1);
		}
	}
	if (from < body.length) out.push({ text: body.slice(from), mention: false });
	return out;
}

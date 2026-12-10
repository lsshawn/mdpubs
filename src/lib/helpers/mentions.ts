export type Person = { name: string; email: string };

/**
 * People named as `@Name` in a comment. Longest names are tried first, so
 * "@Ann Lee" finds Ann Lee and not Ann. A name must end at a non-letter:
 * "@Annabel" is not "@Ann".
 */
export function findMentions(body: string, people: Person[]): Person[] {
	const text = body.toLowerCase();
	const found = new Map<string, Person>();
	const taken: [number, number][] = [];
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
	if (!names.length || !body.includes('@')) return [{ text: body, mention: false }];
	const lower = body.toLowerCase();
	const sorted = [...names].sort((a, b) => b.length - a.length).map((n) => n.toLowerCase());
	const out: { text: string; mention: boolean }[] = [];
	let from = 0;
	let i = body.indexOf('@');
	while (i !== -1) {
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

/**
 * Change one frontmatter key in a markdown file without rewriting the rest of
 * it: comments, key order, quoting and the body stay as the author wrote them.
 * The new value is always one line (`key: value`, or a flow list `[a, b]`);
 * an old block value under the key is replaced with it.
 *
 * `value` null removes the key. A new key goes last, which also keeps the rule
 * that frontmatter ends with a one-line key, never a list.
 */
export function setFrontmatterKey(content: string, key: string, value: string | null): string {
	const nl = content.includes('\r\n') ? '\r\n' : '\n';
	const line = value === null ? null : `${key}: ${value}`;
	const lines = content.split(/\r?\n/);

	if (lines[0]?.trim() !== '---') {
		if (line === null) return content;
		return ['---', line, '---', '', content].join(nl);
	}
	const end = lines.findIndex((l, i) => i > 0 && l.trim() === '---');
	if (end < 0) {
		if (line === null) return content;
		return ['---', line, '---', '', content].join(nl);
	}

	const at = lines.findIndex(
		(l, i) => i > 0 && i < end && new RegExp(`^${escape(key)}\\s*:`).test(l)
	);
	if (at >= 0) {
		// A block value (`key:` then `  - item` lines) goes with its key.
		let span = 1;
		while (at + span < end && /^(\s+\S|\s*-\s)/.test(lines[at + span])) span++;
		if (line === null) lines.splice(at, span);
		else lines.splice(at, span, line);
	} else if (line !== null) {
		lines.splice(end, 0, line);
	}
	return lines.join(nl);
}

function escape(s: string): string {
	return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Notes as records: a note's frontmatter fields are its properties, and a view
 * note lists other notes by them, as a board or a table.
 *
 *   ---
 *   title: Sprint board
 *   mdpubs-view: board                  # board | table | calendar
 *   mdpubs-view-from: tag:sprint        # which notes: tag:<tag>, or <field>=<value>; several with commas
 *   mdpubs-view-group: status           # the board's columns come from this field
 *   mdpubs-view-columns: [Todo, Doing, Done]   # optional: fixed column order
 *   mdpubs-view-fields: [assignee, due] # shown on each card, and as table columns
 *   mdpubs-view-date: due               # the calendar's date field (default due)
 *   ---
 *
 * Any view also opens as a calendar (by its date field) and a hill chart (by
 * each card's `hill: 0-100`: under 50 still figuring it out, over 50 doing it).
 *
 * A card is any note the query finds; moving it rewrites one line of its
 * frontmatter (`status: Doing`), so the change syncs to the file like any edit.
 *
 * Pure: no DOM, no server.
 */

export type Prop = { key: string; value: string };

export type ViewFilter = { tag: string } | { key: string; value: string };

export type ViewKind = 'board' | 'table' | 'calendar' | 'hill';
export const VIEW_KINDS: ViewKind[] = ['board', 'table', 'calendar', 'hill'];

export type ViewConfig = {
	kind: ViewKind;
	from: ViewFilter[];
	group: string;
	columns: string[];
	fields: string[];
	date: string;
};

const unquote = (s: string) => s.trim().replace(/^(["'])(.*)\1$/, '$2');
const RESERVED = /^(mdpubs-|title$)/;

function frontmatter(content: string): { lines: string[]; end: number } | null {
	const lines = content.split('\n');
	if (lines[0]?.trim() !== '---') return null;
	for (let i = 1; i < lines.length; i++) if (lines[i].trim() === '---') return { lines, end: i };
	return null;
}

/** Every `key: value` in the frontmatter, lists split into one prop per item. */
export function readAllProps(content: string): Prop[] {
	const fm = frontmatter(content);
	if (!fm) return [];
	const out: Prop[] = [];
	for (let i = 1; i < fm.end; i++) {
		const m = fm.lines[i].match(/^([A-Za-z0-9_][\w.-]*)\s*:\s*(.*?)\s*$/);
		if (!m) continue;
		const key = m[1].toLowerCase();
		let raw = m[2].replace(/\s+#.*$/, '');
		if (raw.startsWith('[') && raw.endsWith(']')) {
			for (const v of raw.slice(1, -1).split(','))
				if (unquote(v)) out.push({ key, value: unquote(v) });
		} else if (raw) {
			out.push({ key, value: unquote(raw) });
		} else {
			// A block list under the key.
			for (let j = i + 1; j < fm.end && /^\s+-\s*/.test(fm.lines[j]); j++) {
				raw = unquote(fm.lines[j].replace(/^\s+-\s*/, ''));
				if (raw) out.push({ key, value: raw });
				i = j;
			}
		}
	}
	return out;
}

/** The note's own fields: everything but mdpubs settings and the title. */
export const readProps = (content: string): Prop[] =>
	readAllProps(content).filter((p) => !RESERVED.test(p.key));

export function propValues(content: string, key: string): string[] {
	const k = key.toLowerCase();
	return readAllProps(content)
		.filter((p) => p.key === k)
		.map((p) => p.value);
}

const needsQuotes = (v: string) =>
	/^[\s[{>|*&!%@`'"#-]|[:#]\s|^\s|\s$|^(true|false|null|yes|no)$/i.test(v);
const yamlValue = (v: string) => (needsQuotes(v) ? JSON.stringify(v) : v);

/**
 * Set one field in the frontmatter, leaving every other line as it was.
 * An empty value removes the field. Adds a frontmatter block if there is none.
 */
export function setProp(content: string, key: string, value: string | string[]): string {
	const values = (Array.isArray(value) ? value : [value]).map((v) => v.trim()).filter(Boolean);
	const line = !values.length
		? null
		: values.length === 1 && !Array.isArray(value)
			? `${key}: ${yamlValue(values[0])}`
			: `${key}: [${values.map(yamlValue).join(', ')}]`;
	const fm = frontmatter(content);
	if (!fm) return line ? `---\n${line}\n---\n\n${content}` : content;
	const lines = [...fm.lines];
	const re = new RegExp(`^${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*:`, 'i');
	for (let i = 1; i < fm.end; i++) {
		if (!re.test(lines[i])) continue;
		// Drop a block list under the old line too.
		let n = 1;
		while (i + n < fm.end && /^\s+-\s*/.test(lines[i + n])) n++;
		lines.splice(i, n, ...(line ? [line] : []));
		return lines.join('\n');
	}
	if (line) lines.splice(fm.end, 0, line);
	return lines.join('\n');
}

export function readView(content: string): ViewConfig | null {
	const all = readAllProps(content);
	const one = (k: string) => all.find((p) => p.key === k)?.value ?? '';
	const many = (k: string) => all.filter((p) => p.key === k).map((p) => p.value);
	const kind = one('mdpubs-view').toLowerCase() as ViewKind;
	if (!VIEW_KINDS.includes(kind)) return null;
	const from: ViewFilter[] = [];
	for (const part of many('mdpubs-view-from').flatMap((v) => v.split(','))) {
		const p = part.trim();
		if (/^tag:/i.test(p)) from.push({ tag: p.slice(4).trim().toLowerCase() });
		else if (p.includes('=')) {
			const [k, ...v] = p.split('=');
			from.push({ key: k.trim().toLowerCase(), value: v.join('=').trim() });
		}
	}
	return {
		kind,
		from,
		group: (one('mdpubs-view-group') || 'status').toLowerCase(),
		columns: many('mdpubs-view-columns'),
		fields: many('mdpubs-view-fields').map((f) => f.toLowerCase()),
		date: (one('mdpubs-view-date') || 'due').toLowerCase()
	};
}

export const isView = (content: string | null | undefined) =>
	!!content && readView(content) !== null;

/** Board columns: the fixed ones in order, then any other value found, then "No <group>". */
export function boardColumns(cfg: ViewConfig, values: string[]): string[] {
	const out = [...cfg.columns];
	const seen = new Set(out.map((c) => c.toLowerCase()));
	for (const v of values)
		if (v && !seen.has(v.toLowerCase())) {
			seen.add(v.toLowerCase());
			out.push(v);
		}
	return out;
}

/** A card's date as a day key (YYYY-MM-DD), or null when it has none. */
export function dayOf(value: string | undefined): string | null {
	const m = value?.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
	return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

/** A card's place on the hill, 0 to 100, or null when it isn't on it. */
export function hillOf(value: string | undefined): number | null {
	if (value === undefined || value.trim() === '') return null;
	const n = Number(value.replace('%', ''));
	return Number.isFinite(n) ? Math.min(100, Math.max(0, Math.round(n))) : null;
}

/** A starter board note. */
export function boardTemplate(opts: { company?: string | null; tag: string }) {
	return [
		'---',
		'title: Team board',
		'mdpubs-view: board',
		`mdpubs-view-from: tag:${opts.tag}`,
		'mdpubs-view-group: status',
		'mdpubs-view-columns: [Todo, Doing, Done]',
		'mdpubs-view-fields: [assignee, due]',
		...(opts.company ? [`mdpubs-company: ${opts.company}`] : []),
		'---',
		'',
		`Every note tagged ${opts.tag} is a card here. Drag a card to change its status, or edit status: in the note itself.`,
		''
	].join('\n');
}

// ------------------------------------------------------------------ links

const ROUTES = new Set([
	'u',
	'login',
	'api',
	'account',
	'orgs',
	'mcp',
	'fill',
	'updates',
	'pricing'
]);

/**
 * Note ids this markdown links to with ordinary links: `[text](/abc123)`,
 * `[text](https://mdpubs.com/abc123#part)`, `/notes/<id>/edit` or a form's
 * `/f/<id>`. Links to other sites, and anything in a code block, don't count.
 */
export function noteLinks(content: string, hosts: string[]): string[] {
	const text = content.replace(/^(```|~~~)[\s\S]*?^\1/gm, '').replace(/`[^`\n]*`/g, '');
	const hostRe = hosts.length
		? `(?:https?://(?:www\\.)?(?:${hosts.map((h) => h.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')}))?`
		: '';
	// Markdown links, and linked blocks (<!-- mdpubs:from /id#... -->).
	const re = new RegExp(`(?:\\]\\(\\s*<?|<!--\\s*mdpubs:from\\s+)${hostRe}/([^)\\s>#?]+)`, 'g');
	const out = new Set<string>();
	for (const m of text.matchAll(re)) {
		const parts = m[1].split('/').filter(Boolean);
		let id = parts[0];
		if (id === 'notes' || id === 'f') id = parts[1];
		if (!id || ROUTES.has(id) || !/^[A-Za-z0-9_-]{4,40}$/.test(id)) continue;
		out.add(id);
	}
	return [...out];
}

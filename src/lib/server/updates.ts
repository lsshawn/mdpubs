import matter from 'gray-matter';

/**
 * The changelog at /updates. One markdown file per update in src/lib/updates/,
 * named <date>-<slug>.md. Each file is also a public mdpubs note: publish it
 * with the mdpubs CLI, which writes `mdpubs: <id>` into its frontmatter.
 * /updates/<slug> shows that note inside the site layout, with its margin
 * comments (developer notes go there as comments). /updates.md is the same
 * list as plain markdown, for an AI to read. A file with no `mdpubs:` id yet
 * is left out.
 */
export type Update = {
	slug: string;
	date: string;
	/** Optional `time: 'HH:MM'` (Malaysia time), orders updates from the same day. */
	time: string;
	title: string;
	summary: string;
	id: string;
	body: string;
};

const files = import.meta.glob('/src/lib/updates/*.md', {
	query: '?raw',
	import: 'default',
	eager: true
}) as Record<string, string>;

function parse(path: string, raw: string): Update {
	const { data, content } = matter(raw);
	const slug = path.split('/').pop()!.replace(/\.md$/, '');
	const date =
		data.date instanceof Date ? data.date.toISOString().slice(0, 10) : String(data.date ?? '');
	return {
		slug,
		date,
		time: String(data.time ?? ''),
		title: String(data.title ?? slug),
		summary: String(data.summary ?? ''),
		id: String(data.mdpubs ?? ''),
		body: content.trim()
	};
}

export const updates: Update[] = Object.entries(files)
	.map(([path, raw]) => parse(path, raw))
	.filter((u) => u.id)
	.sort(
		(a, b) =>
			b.date.localeCompare(a.date) || b.time.localeCompare(a.time) || b.slug.localeCompare(a.slug)
	);

export function updateBySlug(slug: string): Update | null {
	return updates.find((u) => u.slug === slug) ?? null;
}

/** The whole changelog as one markdown file, newest first. */
export function updatesMarkdown(site: string): string {
	const head = [
		'# MdPubs updates',
		'',
		'Newest first. Each update has a date (YYYY-MM-DD); compare it with the date you last caught up.',
		`Web: ${site}/updates`
	];
	const items = updates.map((u) =>
		[
			`## ${u.date}: ${u.title}`,
			'',
			`${u.summary}`,
			'',
			`On the web: ${site}/updates/${u.slug}`,
			'',
			u.body.replace(/^#{1,5} /gm, (h) => `#${h}`)
		].join('\n')
	);
	return [head.join('\n'), ...items].join('\n\n') + '\n';
}

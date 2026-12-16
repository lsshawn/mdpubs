import matter from 'gray-matter';

/**
 * The changelog at /updates. One markdown file per update in src/lib/updates/,
 * named <date>-<slug>.md. Each file is also a public mdpubs note: publish it
 * with `mdpubs publish <file>`, which writes `mdpubs: <id>` into its
 * frontmatter. The list links to that note, so an update renders with the real
 * note page and takes comments (developer notes go there as comments).
 * A file with no `mdpubs:` id yet is left off the list.
 */
export type Update = { slug: string; date: string; title: string; summary: string; id: string };

const files = import.meta.glob('/src/lib/updates/*.md', {
	query: '?raw',
	import: 'default',
	eager: true
}) as Record<string, string>;

function parse(path: string, raw: string): Update {
	const { data } = matter(raw);
	const slug = path.split('/').pop()!.replace(/\.md$/, '');
	const date =
		data.date instanceof Date ? data.date.toISOString().slice(0, 10) : String(data.date ?? '');
	return {
		slug,
		date,
		title: String(data.title ?? slug),
		summary: String(data.summary ?? ''),
		id: String(data.mdpubs ?? '')
	};
}

export const updates: Update[] = Object.entries(files)
	.map(([path, raw]) => parse(path, raw))
	.filter((u) => u.id)
	.sort((a, b) => b.date.localeCompare(a.date) || b.slug.localeCompare(a.slug));

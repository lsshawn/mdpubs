import matter from 'gray-matter';
import { marked } from 'marked';

/**
 * /privacy and /terms. The words live in src/lib/legal/<slug>.md; the
 * frontmatter holds the title, description and the "updated" date.
 */
export type LegalSlug = 'privacy' | 'terms';

const files = import.meta.glob('/src/lib/legal/*.md', {
	query: '?raw',
	import: 'default',
	eager: true
}) as Record<string, string>;

export function legalPage(slug: LegalSlug) {
	const raw = files[`/src/lib/legal/${slug}.md`];
	if (!raw) throw new Error(`missing src/lib/legal/${slug}.md`);
	const { data, content } = matter(raw);
	const updated =
		data.updated instanceof Date ? data.updated.toISOString().slice(0, 10) : String(data.updated);
	return {
		title: String(data.title),
		description: String(data.description),
		updated,
		html: marked.parse(content, { async: false }) as string
	};
}

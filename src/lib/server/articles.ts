import matter from 'gray-matter';
import { marked } from 'marked';
import type { Faq } from './pseo.js';

/**
 * Hand-written comparison and how-to pages: /alternatives/<slug> and
 * /guides/<slug>. One markdown file per page in src/lib/pseo/<section>/, read
 * the same way as the contract templates (see pseo.ts), so the next page is a
 * new .md file and a reviewed PR.
 *
 * Frontmatter holds the SEO fields, the two-sentence answer that opens the
 * page, the comparison table (alternatives only) and the FAQs. The body is
 * plain markdown rendered under the table.
 */

export type Section = 'alternatives' | 'guides';

export type Source = { label: string; url: string };

export type Article = {
	section: Section;
	slug: string;
	/** What the hub lists and the breadcrumb shows, e.g. "DocuSign alternative". */
	name: string;
	title: string;
	description: string;
	h1: string;
	updated: string;
	/** The opening paragraph: answers the query in two sentences. */
	answer: string;
	/** Alternatives only: the competitor's name, used as the table column head. */
	competitor?: string;
	/** Alternatives only: [row label, mdpubs, competitor]. */
	table: [string, string, string][];
	/** "Prices checked 30 Nov 2026" line under the table. */
	checked?: string;
	sources: Source[];
	related: string[];
	faqs: Faq[];
	body: string;
};

const files = import.meta.glob(['/src/lib/pseo/alternatives/*.md', '/src/lib/pseo/guides/*.md'], {
	query: '?raw',
	import: 'default',
	eager: true
}) as Record<string, string>;

function parse(path: string, raw: string): Article {
	const { data, content } = matter(raw);
	const parts = path.split('/');
	const slug = parts.pop()!.replace(/\.md$/, '');
	const section = parts.pop() as Section;
	if (data.slug && data.slug !== slug) throw new Error(`${path}: slug ${data.slug} != filename`);
	const updated =
		data.updated instanceof Date
			? data.updated.toISOString().slice(0, 10)
			: String(data.updated ?? '');
	return {
		section,
		slug,
		name: data.name,
		title: data.title,
		description: data.description,
		h1: data.h1,
		updated,
		answer: data.answer,
		competitor: data.competitor,
		table: data.table ?? [],
		checked: data.checked,
		sources: data.sources ?? [],
		related: data.related ?? [],
		faqs: data.faqs ?? [],
		body: content.trim()
	};
}

const articles: Article[] = Object.entries(files)
	.map(([path, raw]) => parse(path, raw))
	.sort((a, b) => a.name.localeCompare(b.name));

const byKey = new Map(articles.map((a) => [`${a.section}/${a.slug}`, a]));

export function allArticles(section?: Section): Article[] {
	return section ? articles.filter((a) => a.section === section) : articles;
}

export function getArticle(section: Section, slug: string): Article | undefined {
	return byKey.get(`${section}/${slug}`);
}

export function articleHtml(a: Article): string {
	return marked.parse(a.body, { async: false }) as string;
}

export const HUBS: Record<Section, { name: string; path: string }> = {
	alternatives: { name: 'Alternatives', path: '/alternatives' },
	guides: { name: 'Guides', path: '/guides' }
};

/** Everything an article page needs, for the two [slug] loads. */
export function articlePage(section: Section, slug: string, site: string) {
	const a = getArticle(section, slug);
	if (!a) return undefined;
	const related = a.related
		.map((s) => getArticle(section, s))
		.filter((r) => r !== undefined)
		.map((r) => ({ slug: r.slug, name: r.name, h1: r.h1 }));
	return {
		canonical: `${site}/${section}/${a.slug}`,
		hub: { ...HUBS[section], url: `${site}${HUBS[section].path}` },
		article: { ...a, body: undefined },
		html: articleHtml(a),
		related
	};
}

/** The hub list: every page in a section. */
export function hubItems(section: Section) {
	return allArticles(section).map((a) => ({
		slug: a.slug,
		name: a.name,
		h1: a.h1,
		description: a.description
	}));
}

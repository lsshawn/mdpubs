import { allArticles, type Section } from '#lib/server/articles.js';
import { legalPage } from '#lib/server/legal.js';
import { allTemplates, SITE } from '#lib/server/pseo.js';
import { updates } from '#lib/server/updates.js';
import type { RequestHandler } from './$types';

/**
 * Marketing pages only. Published notes are not listed: they are user content,
 * noindex by default (see (public)/[id]/+layout.server.ts), and a sitemap
 * entry for a noindex URL is a contradiction Search Console reports as an error.
 */
export const GET: RequestHandler = () => {
	const latest = allTemplates().reduce((m, t) => (t.updated > m ? t.updated : m), '');
	const urls = [
		{ loc: `${SITE}/`, lastmod: '' },
		// The MCP connect page. Same URL as the MCP transport: a crawler asking for
		// HTML gets the page (see routes/mcp/+page.server.ts).
		{ loc: `${SITE}/mcp`, lastmod: '' },
		{ loc: `${SITE}/privacy`, lastmod: legalPage('privacy').updated },
		{ loc: `${SITE}/terms`, lastmod: legalPage('terms').updated },
		{ loc: `${SITE}/updates`, lastmod: updates[0]?.date ?? '' },
		...updates.map((u) => ({ loc: `${SITE}/updates/${u.slug}`, lastmod: u.date })),
		{ loc: `${SITE}/templates`, lastmod: latest },
		...allTemplates().map((t) => ({ loc: `${SITE}/templates/${t.slug}`, lastmod: t.updated })),
		...(['alternatives', 'guides'] as Section[]).flatMap((section) => {
			const pages = allArticles(section);
			const newest = pages.reduce((m, a) => (a.updated > m ? a.updated : m), '');
			return [
				{ loc: `${SITE}/${section}`, lastmod: newest },
				...pages.map((a) => ({ loc: `${SITE}/${section}/${a.slug}`, lastmod: a.updated }))
			];
		})
	];
	const body =
		'<?xml version="1.0" encoding="UTF-8"?>\n' +
		'<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
		urls
			.map(
				(u) =>
					`  <url><loc>${u.loc}</loc>${u.lastmod ? `<lastmod>${u.lastmod}</lastmod>` : ''}</url>`
			)
			.join('\n') +
		'\n</urlset>\n';
	return new Response(body, {
		headers: { 'content-type': 'application/xml', 'cache-control': 'public, max-age=3600' }
	});
};

import { and, eq, isNull, like, or } from 'drizzle-orm';
import matter from 'gray-matter';
import { db } from '#lib/server/db/index.js';
import { note } from '#lib/server/db/schema.js';
import { isCustomDomainHost } from '#lib/server/host.js';
import { getOrgByDomain } from '#lib/server/org.js';
import { settingById, settingOn } from '#lib/helpers/note-settings.js';
import type { RequestHandler } from './$types';

/**
 * robots.txt, built per request so AI crawlers stay off published notes unless
 * the owner opts in with `mdpubs-allow-ai: true` (or the gear menu switch).
 * Training crawlers such as GPTBot and Google-Extended read only robots.txt,
 * not the per-page X-Robots-Tag, so the opt-in has to be listed here.
 *
 * Search engines may crawl notes: each note sends its own noindex unless
 * `mdpubs-allow-indexing` is on, and a crawler has to fetch the page to see that.
 */

// Training and AI-search crawlers. Fetchers a person triggers by pasting a link
// into ChatGPT or Claude (ChatGPT-User, Claude-User, Perplexity-User) are left
// out on purpose: they read for someone who already has the link.
const AI_BOTS = [
	'GPTBot',
	'OAI-SearchBot',
	'ClaudeBot',
	'Claude-SearchBot',
	'anthropic-ai',
	'PerplexityBot',
	'Google-Extended',
	'Applebot-Extended',
	'CCBot',
	'Bytespider',
	'meta-externalagent',
	'Amazonbot',
	'cohere-ai'
];

// Marketing pages AI assistants may read on mdpubs.com, so they can describe it.
// /mcp is the page an assistant needs most: it is the connector URL people are
// sent to from directory listings and llms.txt.
const MARKETING = ['/$', '/mcp$', '/templates', '/guides', '/alternatives', '/llms.txt'];

const MAIN = `# Search engines: the landing page, /mcp, /templates, /guides and /alternatives.
# Published notes are crawlable but send noindex unless the owner turns on
# mdpubs-allow-indexing. Profile and org listings stay out.
# NOTE: Cloudflare's "managed robots.txt" (AI Crawl Control) replaces this file
# when it is on. Keep it off for the mdpubs.com zone.
User-agent: *
Allow: /
Disallow: /api/
Disallow: /og/
Disallow: /u/
Disallow: /o/
Disallow: /notes
Disallow: /account
Disallow: /orgs
Disallow: /device
Disallow: /oauth/
Disallow: /login

# Social crawlers fetch any shared link for its preview card.
User-agent: facebookexternalhit/*
Allow: /

User-agent: Twitterbot
Allow: /

User-agent: LinkedInBot
Allow: /
`;

const CUSTOM = `User-agent: *
Allow: /
Disallow: /api/
Disallow: /login
`;

/** Public ids of live, public notes whose owner turned on mdpubs-allow-ai. */
async function aiAllowedIds(orgId: string | null): Promise<string[]> {
	const ai = settingById('ai');
	const rows = await db
		.select({ publicId: note.publicId, content: note.content })
		.from(note)
		.where(
			and(
				isNull(note.deletedAt),
				or(isNull(note.isPrivate), eq(note.isPrivate, false)),
				like(note.content, `%${ai.key}%`),
				orgId ? eq(note.orgId, orgId) : undefined
			)
		);
	return rows
		.filter((r) => {
			try {
				return settingOn(ai, matter(r.content ?? '').data);
			} catch {
				return false;
			}
		})
		.map((r) => r.publicId);
}

export const GET: RequestHandler = async ({ url }) => {
	const custom = isCustomDomainHost(url.host);
	const org = custom ? await getOrgByDomain(url.host) : null;
	const allowed = custom && !org ? [] : await aiAllowedIds(org?.id ?? null);

	const ai = [
		'# AI crawlers: published notes are off unless the owner sets mdpubs-allow-ai.',
		...AI_BOTS.map((b) => `User-agent: ${b}`),
		...(custom ? [] : MARKETING.map((p) => `Allow: ${p}`)),
		...allowed.map((id) => `Allow: /${id}$`),
		'Disallow: /'
	].join('\n');

	const body = [custom ? CUSTOM : MAIN, ai, custom ? '' : 'Sitemap: https://mdpubs.com/sitemap.xml']
		.join('\n')
		.trimEnd();

	return new Response(body + '\n', {
		headers: {
			'content-type': 'text/plain; charset=utf-8',
			'cache-control': 'public, max-age=3600'
		}
	});
};

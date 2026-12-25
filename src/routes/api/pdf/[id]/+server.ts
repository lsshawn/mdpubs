/**
 * /api/pdf/<publicId>?s=<print settings> — the note as an A4 PDF, made by a
 * headless Chrome (Cloudflare Browser Run). A phone's own print dialog lays the
 * page out however it likes; this gives every device the same pages as desktop
 * Chrome, page numbers included.
 *
 * Who sees what: a public note is rendered as an anonymous visitor and cached at
 * the edge per version, so a reader's login never leaks into a shared copy. A
 * private note is rendered with the reader's own session cookie (the browser
 * sees exactly what they see, a login gate included) and is never cached. A
 * reader inside an embed has no login: their token goes to the page, which checks
 * it the same way as when they opened the document.
 */
import { limited } from '#lib/server/limit.js';
import { error } from '@sveltejs/kit';
import { env, waitUntil } from 'cloudflare:workers';
import { and, eq, isNull } from 'drizzle-orm';
import { db } from '#lib/server/db/index.js';
import { note as noteTable } from '#lib/server/db/schema.js';
import { sessionCookieName } from '#lib/server/auth.js';
import { blockStamp } from '#lib/server/api/note-cache.js';
import { readEmbedGrant } from '#lib/server/embed.js';
import { canReadPrivateNote } from '#lib/server/org.js';
import type { RequestHandler } from './$types';

/** One 0/1 per print-menu switch, in PrintMenu's order. Anything else: defaults. */
const SETTINGS = /^[01]{6}$/;

function edgeCache(): Cache | null {
	const c = (globalThis as { caches?: { default?: Cache } }).caches;
	return c?.default ?? null;
}

function fileName(title: string): string {
	const base = title
		.replace(/[^\p{L}\p{N} ._-]+/gu, '')
		.trim()
		.slice(0, 80);
	return `${base || 'document'}.pdf`;
}

export const GET: RequestHandler = async (event) => {
	const { params, url, cookies, locals } = event;
	if (!env.BROWSER) error(503, 'PDF download is not set up');

	const [row] = await db
		.select({
			title: noteTable.title,
			version: noteTable.version,
			updatedAt: noteTable.updatedAt,
			isPrivate: noteTable.isPrivate,
			id: noteTable.id,
			userId: noteTable.userId,
			orgId: noteTable.orgId
		})
		.from(noteTable)
		.where(and(eq(noteTable.publicId, params.id), isNull(noteTable.deletedAt)));
	if (!row) error(404, 'Not found');

	// Anything but a real setting is the default, so made-up values can't dodge the cache.
	const asked = url.searchParams.get('s') ?? '';
	const s = SETTINGS.test(asked) ? asked : '';
	const page = new URL(`/${params.id}`, url.origin);
	if (s) page.searchParams.set('print', s);

	const embed = url.searchParams.get('embed');
	if (row.isPrivate && embed) page.searchParams.set('embed', embed);

	const session = cookies.get(sessionCookieName);
	// A company block or stylesheet edit changes the pages without a new version.
	const blocks = row.isPrivate ? null : await blockStamp(row.orgId);
	const cacheable = blocks !== null;
	const cacheKey = `${url.origin}/api/pdf/${params.id}?s=${s}&v=${row.version}-${+(row.updatedAt ?? 0)}${blocks}`;
	const cache = cacheable ? edgeCache() : null;
	const hit = await cache?.match(cacheKey);
	if (hit) {
		const fresh = new Response(hit.body, hit);
		fresh.headers.set('Cache-Control', 'private, no-store');
		return fresh;
	}

	const over = await limited(event, 'COSTLY_LIMIT');
	if (over) return over;
	const res = await env.BROWSER.quickAction('pdf', {
		url: page.href,
		cookies:
			row.isPrivate && session
				? [{ name: sessionCookieName, value: session, url: url.origin }]
				: undefined,
		gotoOptions: { waitUntil: 'networkidle2', timeout: 30000 },
		pdfOptions: { format: 'a4', printBackground: true, preferCSSPageSize: true }
	});
	if (!res.ok) {
		console.error('pdf render failed', res.status, await res.text().catch(() => ''));
		error(502, 'Could not make the PDF. Try again, or use Print from the menu.');
	}
	console.log('pdf rendered', params.id, 'browser ms', res.headers.get('X-Browser-Ms-Used'));

	const pdf = await res.arrayBuffer();
	// A private note's title goes in the file name only for someone who may read it.
	const named =
		!row.isPrivate ||
		(!!locals.user && (await canReadPrivateNote(row, locals.user.id))) ||
		(await readEmbedGrant(embed, params.id))?.o === row.userId;
	const headers = {
		'Content-Type': 'application/pdf',
		'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(named ? fileName(row.title) : 'document.pdf')}`
	};
	// The edge copy is keyed by version, so it can live a day. The reader's
	// browser must not keep the unversioned URL, or an edit wouldn't show.
	if (cache) {
		const stored = new Response(pdf, {
			headers: { ...headers, 'Cache-Control': 'public, max-age=86400' }
		});
		waitUntil(cache.put(cacheKey, stored));
	}
	return new Response(pdf, { headers: { ...headers, 'Cache-Control': 'private, no-store' } });
};

/**
 * Edge cache for a public note's rendered JSON (GET /api/notes/[id]).
 *
 * The note row can be 2 MB and rendering its markdown costs CPU, so a public
 * note is rendered once per change and then served from Cloudflare's cache.
 * The key holds the note's version and updatedAt, read with one small query
 * on every request, so a save is visible on the very next load: no purge, no
 * stale window. A company note's key also counts its company's block saves,
 * since a block edit changes how the note renders. Private and deleted notes
 * never touch the cache, and the response is the same for every reader of a
 * public note, so it is safe to share across viewers.
 */
import { eq, sql } from 'drizzle-orm';
import { db } from '#lib/server/db/index.js';
import { note, orgBlock } from '#lib/server/db/schema.js';
import { later } from '#lib/server/notify.js';

/** Query parameters that change the response; everything else is ignored. */
const SHAPE = ['parse', 'format', 'only'] as const;

function edgeCache(): Cache | null {
	try {
		return (globalThis.caches as unknown as { default?: Cache })?.default ?? null;
	} catch {
		return null;
	}
}

/**
 * Changes whenever one of the company's blocks (or stylesheets) is saved or
 * deleted, since that changes how its notes render. Null when the read failed.
 */
export async function blockStamp(orgId: string | null): Promise<string | null> {
	if (!orgId) return '';
	const b = await db
		.select({
			n: sql<number>`count(*)`,
			saves: sql<number>`coalesce(sum(${orgBlock.version}), 0)`,
			gone: sql<number>`count(${orgBlock.deletedAt})`
		})
		.from(orgBlock)
		.where(eq(orgBlock.orgId, orgId))
		.then(([r]) => r)
		.catch(() => null);
	if (!b) return null;
	return b.n ? `-b${b.n}.${b.saves}.${b.gone}` : '';
}

/** The cache key for this public note as it is now, or null when it must not be cached. */
export async function noteCacheKey(publicId: string, url: URL): Promise<Request | null> {
	if (!edgeCache()) return null;
	const [row] = await db
		.select({
			version: note.version,
			updatedAt: note.updatedAt,
			isPrivate: note.isPrivate,
			deletedAt: note.deletedAt,
			orgId: note.orgId
		})
		.from(note)
		.where(eq(note.publicId, publicId))
		.limit(1);
	if (!row || row.isPrivate || row.deletedAt) return null;
	const shape = SHAPE.map((k) => `${k}=${url.searchParams.get(k) ?? ''}`).join('&');
	let stamp = `${row.version ?? 1}-${row.updatedAt?.getTime() ?? 0}`;
	// A company note may pull in company blocks: a block edit must show too.
	if (row.orgId) {
		// On a failed read, skip the cache rather than serve a stale render.
		const b = await blockStamp(row.orgId);
		if (b === null) return null;
		stamp += b;
	}
	return new Request(
		`https://mdpubs.com/__note-cache/${encodeURIComponent(publicId)}/${stamp}?${shape}`
	);
}

export async function cachedNote(key: Request): Promise<Response | null> {
	try {
		const hit = await edgeCache()?.match(key);
		if (!hit) return null;
		return new Response(hit.body, {
			headers: { 'content-type': 'application/json', 'x-note-cache': 'hit' }
		});
	} catch {
		return null;
	}
}

/** Store a copy; the original goes to the reader. */
export function storeNote(key: Request, res: Response): Response {
	if (!res.ok) return res;
	const copy = new Response(res.clone().body, {
		headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=604800' }
	});
	const put = edgeCache()?.put(key, copy);
	if (put) later(put, 'Note cache put');
	return res;
}

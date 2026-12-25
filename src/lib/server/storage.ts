/**
 * Note image/asset storage on Cloudflare R2 (native binding).
 *
 * Replaces the old mdpubs-api `r2.ts`, which used the S3 API (`@aws-sdk`) +
 * `sharp` on a VPS. Here:
 *   - Storage is the R2 binding `env.BUCKET` — no access keys, no S3 SDK.
 *   - Images are NOT compressed at write time (no `sharp`). Originals are stored
 *     as-is; resize/WebP happens on DELIVERY via Cloudflare Images URL
 *     transforms (see `imageUrl`).
 *   - `imageMap` stores PLAIN PUBLIC URLs (`${PUBLIC_IMG_BASE}/<key>`), so note
 *     reads need no per-image presigning. The R2 bucket `neonote` must be
 *     connected to PUBLIC_IMG_BASE as a public custom domain.
 *
 * Every function takes the `R2Bucket` explicitly (callers pass `env.BUCKET`
 * from `cloudflare:workers`).
 */
import { PUBLIC_IMG_BASE } from '$app/env/public';
import { createHash } from 'node:crypto';
import type { R2Bucket } from '@cloudflare/workers-types';

/** Max upload size, mirrors the old config.limits.fileSize (200MB). */
export const MAX_FILE_BYTES = 200 * 1024 * 1024;

export class FileTooLargeError extends Error {
	constructor(nameOrMsg: string) {
		super(nameOrMsg);
		this.name = 'FileTooLargeError';
	}
}

function imgBase(): string {
	// `||`, not `??`: a var that is present but EMPTY ('') must also fall back.
	// An empty base produced relative `imageMap` values (`users/…/x.webp`), which
	// resolve against the note's own URL and 404 instead of hitting the img host.
	return (PUBLIC_IMG_BASE || 'https://img.mdpubs.com').replace(/\/$/, '');
}

/**
 * Object key for a note asset: users/<userId>/notes/<noteId>/<sha256(name)[:12]>-<sha256(body)[:12]><ext>.
 *
 * The image host serves assets `immutable, max-age=1y`, so a key must never get
 * new bytes. Keyed by filename alone (the old scheme), re-uploading a changed
 * `chart.png` overwrote the object in place and every browser and edge cache
 * kept the old image for a year. Hashing the body too gives changed content a
 * new URL; the old object is dropped as an orphan by the note update. Existing
 * name-only keys stay valid because imageMap stores full URLs.
 */
export function fileKey(
	userId: string,
	noteId: number,
	originalName: string,
	body: ArrayBuffer | Uint8Array
): string {
	const lastDot = originalName.lastIndexOf('.');
	const extension = lastDot !== -1 ? originalName.substring(lastDot) : '';
	const nameToHash = lastDot !== -1 ? originalName.substring(0, lastDot) : originalName;
	const nameHash = createHash('sha256').update(nameToHash).digest('hex').substring(0, 12);
	const bytes = body instanceof Uint8Array ? body : new Uint8Array(body);
	const bodyHash = createHash('sha256').update(bytes).digest('hex').substring(0, 12);
	return `users/${userId}/notes/${noteId}/${nameHash}-${bodyHash}${extension}`;
}

/** The plain public URL stored in imageMap for a key. */
export function publicUrl(key: string): string {
	return `${imgBase()}/${key}`;
}

/**
 * Normalise a stored asset value to an absolute public URL.
 *
 * Values written while PUBLIC_IMG_BASE was empty (and rows migrated from the
 * pre-Cloudflare system) hold a BARE R2 key, which renders as a relative URL
 * against the note's own origin and 404s. Re-prefix those; already-absolute
 * values pass through untouched. This is the read-time counterpart to
 * `publicUrl`, mirroring what `withSignatureImageUrls` does for signatures.
 */
export function toPublicUrl(value: string): string {
	if (/^(https?:)?\/\//i.test(value) || value.startsWith('data:')) return value;
	return publicUrl(value.replace(/^\/+/, ''));
}

/** Normalise every value of an imageMap to an absolute public URL. */
export function normalizeImageMap<T extends Record<string, string>>(
	map: T | null | undefined
): Record<string, string> | null | undefined {
	if (!map) return map;
	const out: Record<string, string> = {};
	for (const [k, v] of Object.entries(map)) {
		out[k] = typeof v === 'string' ? toPublicUrl(v) : v;
	}
	return out;
}

/** Given a stored image URL (or key), the R2 key. */
export function keyFromUrl(url: string): string {
	const base = imgBase();
	if (url.startsWith(base + '/')) return url.slice(base.length + 1);
	return url; // already a key
}

/**
 * A delivery URL that resizes/reformats via Cloudflare Images URL transforms.
 * The stored imageMap keeps the plain original URL; callers that want a resized
 * variant (e.g. in-page <img>) can wrap it. Defaults match the old sharp config
 * (max 1200px, WebP).
 */
export function imageUrl(
	urlOrKey: string,
	opts: { width?: number; height?: number; quality?: number; format?: string } = {}
): string {
	const src = urlOrKey.startsWith('http') ? urlOrKey : publicUrl(urlOrKey);
	const { width = 1200, quality = 75, format = 'auto', height } = opts;
	const parts = [`width=${width}`, `quality=${quality}`, `format=${format}`, 'fit=scale-down'];
	if (height) parts.push(`height=${height}`);
	// Cloudflare Images URL form: /cdn-cgi/image/<opts>/<absolute-src>
	return `${imgBase()}/cdn-cgi/image/${parts.join(',')}/${src}`;
}

export type UploadResult = {
	success: boolean;
	url: string; // plain public URL (goes into imageMap)
	size: number;
	error?: string;
};

/**
 * Upload one asset to R2. The key includes a hash of the bytes, so an existing
 * object at the key already holds this exact content and the write is skipped.
 * No compression — originals are stored; delivery transforms handle sizing.
 */
export async function uploadFile(
	bucket: R2Bucket,
	userId: string,
	noteId: number,
	originalName: string,
	body: ArrayBuffer,
	contentType: string
): Promise<UploadResult> {
	const size = body.byteLength;
	if (size > MAX_FILE_BYTES) {
		const mb = (size / (1024 * 1024)).toFixed(2);
		return {
			success: false,
			url: '',
			size,
			error: `File "${originalName}" is too large (${mb}MB). Max ${MAX_FILE_BYTES / (1024 * 1024)}MB.`
		};
	}

	const key = fileKey(userId, noteId, originalName, body);
	try {
		const existing = await bucket.head(key);
		if (existing) {
			return { success: true, url: publicUrl(key), size };
		}
		await bucket.put(key, body, { httpMetadata: { contentType } });
		return { success: true, url: publicUrl(key), size };
	} catch (e) {
		return {
			success: false,
			url: '',
			size,
			error: e instanceof Error ? e.message : 'Upload failed'
		};
	}
}

/**
 * Of these stored URLs, the ones this note may delete: files under its own
 * folder. The list comes from `imageMap`, which the author writes by hand in
 * the frontmatter, so without this a note could name another person's image
 * and have it deleted. Form uploads live there too and are never note images.
 */
export function ownFiles(urls: string[], userId: string, noteId: number): string[] {
	const folder = `users/${userId}/notes/${noteId}/`;
	return urls.filter((u) => {
		if (typeof u !== 'string') return false;
		const key = keyFromUrl(u);
		return key.startsWith(folder) && !key.startsWith(`${folder}forms/`);
	});
}

/** A respondent's upload to a form: only the form's managers may download it. */
export const isFormUpload = (key: string) => /^users\/[^/]+\/notes\/[^/]+\/forms\//.test(key);

/** Delete objects by their stored URLs (or keys). Best-effort, batched. */
export async function deleteFiles(bucket: R2Bucket, urls: string[]): Promise<void> {
	if (!urls?.length) return;
	const keys = urls.map(keyFromUrl);
	// R2 binding delete accepts an array of keys.
	await bucket.delete(keys);
}

/** Delete every object under a prefix (e.g. a whole note or user). Paginates. */
export async function deleteFolder(bucket: R2Bucket, prefix: string): Promise<number> {
	let deleted = 0;
	let cursor: string | undefined;
	do {
		const listed = await bucket.list({ prefix, cursor });
		const keys = listed.objects.map((o) => o.key);
		if (keys.length) {
			await bucket.delete(keys);
			deleted += keys.length;
		}
		cursor = listed.truncated ? listed.cursor : undefined;
	} while (cursor);
	return deleted;
}

/**
 * A company's own fonts, for its stylesheets (doc-css.ts). They sit in R2 under
 * the company's id and are served from the asset host with the bytes hashed into
 * the name, so a url never changes what it shows and a signed document keeps the
 * font it was signed with.
 *
 * WOFF2 only: every browser reads it and it is the smallest. The first bytes are
 * checked, so the asset host can't be used to host something else.
 */
import { createHash } from 'node:crypto';
import type { R2Bucket } from '@cloudflare/workers-types';
import { publicUrl } from '#lib/server/storage.js';

export const MAX_FONT_BYTES = 1024 * 1024;
export const MAX_FONTS = 40;

export type OrgFont = { name: string; url: string; size: number };

export class FontInputError extends Error {}

const prefix = (orgId: string) => `org-fonts/${orgId}/`;

export async function listFonts(bucket: R2Bucket, orgId: string): Promise<OrgFont[]> {
	const { objects } = await bucket.list({ prefix: prefix(orgId), limit: 1000 });
	return objects.map((o) => ({
		name: o.key.slice(prefix(orgId).length).replace(/-[0-9a-f]{12}\.woff2$/, ''),
		url: publicUrl(o.key),
		size: o.size
	}));
}

export async function addFont(
	bucket: R2Bucket,
	orgId: string,
	fileName: string,
	body: ArrayBuffer
): Promise<OrgFont> {
	const bytes = new Uint8Array(body);
	if (new TextDecoder().decode(bytes.subarray(0, 4)) !== 'wOF2') {
		throw new FontInputError('That is not a WOFF2 font. Convert it first, then upload the .woff2.');
	}
	if (bytes.length > MAX_FONT_BYTES) {
		throw new FontInputError(`A font is at most ${MAX_FONT_BYTES / 1024 / 1024} MB.`);
	}
	const name =
		fileName
			.replace(/\.[^.]*$/, '')
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, '-')
			.replace(/^-+|-+$/g, '')
			.slice(0, 60) || 'font';
	const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 12);
	const key = `${prefix(orgId)}${name}-${hash}.woff2`;
	if (!(await bucket.head(key))) {
		if ((await listFonts(bucket, orgId)).length >= MAX_FONTS) {
			throw new FontInputError(`A company can keep ${MAX_FONTS} fonts.`);
		}
		await bucket.put(key, body, { httpMetadata: { contentType: 'font/woff2' } });
	}
	return { name, url: publicUrl(key), size: bytes.length };
}

/** The rule to paste into a stylesheet. The family name is the file's; rename it freely. */
export function fontFace(font: OrgFont): string {
	return (
		`@font-face {\n\tfont-family: "${font.name}";\n\tsrc: url("${font.url}") format("woff2");\n` +
		`\tfont-weight: 100 900;\n\tfont-display: swap;\n}\n`
	);
}

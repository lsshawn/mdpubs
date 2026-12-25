/**
 * Loads the company blocks a note uses (markers and rendering:
 * src/lib/helpers/block-markers.ts).
 *
 * Freezing: once a note's signing has started, its blocks render as they stood
 * then (org_block_versions), so a block edit never changes a signed document.
 */
import matter from 'gray-matter';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { db } from '#lib/server/db/index.js';
import { orgBlock, orgBlockVersion, signatureRequest } from '#lib/server/db/schema.js';
import { blockNames } from '#lib/helpers/block-markers.js';
import { styleBlockNames } from '#lib/server/doc-css.js';

export { BLOCK_NAME } from '#lib/helpers/block-markers.js';

/** The stylesheets a note asks for (`mdpubs-style`), as block names. */
function stylesOf(content: string): string[] {
	if (!content.includes('mdpubs-style')) return [];
	try {
		return styleBlockNames(matter(content).data);
	} catch {
		return []; // Half-written frontmatter: the renderer reports it.
	}
}

/**
 * The blocks a note uses, stylesheets included, by name, as its renderer should see them: the live
 * content for a draft, or the content as of the start of signing for a note
 * with a signature request. Undefined when the note uses none.
 */
export async function loadNoteBlocks(note: {
	id?: number | null;
	orgId?: string | null;
	content?: string | null;
}): Promise<Map<string, string> | undefined> {
	const content = note.content || '';
	const names = [...new Set([...blockNames(content), ...stylesOf(content)])];
	if (!names.length) return undefined;
	const found = new Map<string, string>();
	if (!note.orgId) return found;

	const [req] = note.id
		? await db
				.select({ at: sql<string>`${signatureRequest.createdAt}` })
				.from(signatureRequest)
				.where(eq(signatureRequest.noteId, note.id))
				.limit(1)
		: [];

	if (req?.at) {
		// Frozen: the newest version saved at or before signing started. Deleted
		// blocks still count; they were part of the document then.
		const rows = await db
			.select({ name: orgBlock.name, content: orgBlockVersion.content })
			.from(orgBlockVersion)
			.innerJoin(orgBlock, eq(orgBlock.id, orgBlockVersion.blockId))
			.where(
				and(
					eq(orgBlock.orgId, note.orgId),
					inArray(orgBlock.name, names),
					sql`${orgBlockVersion.createdAt} <= ${req.at}`
				)
			)
			.orderBy(desc(orgBlockVersion.version));
		for (const r of rows) if (!found.has(r.name)) found.set(r.name, r.content);
		return found;
	}

	const rows = await db
		.select({ name: orgBlock.name, content: orgBlock.content })
		.from(orgBlock)
		.where(
			and(eq(orgBlock.orgId, note.orgId), inArray(orgBlock.name, names), isNull(orgBlock.deletedAt))
		);
	for (const r of rows) found.set(r.name, r.content);
	return found;
}

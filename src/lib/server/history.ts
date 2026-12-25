/**
 * Who may read a note's old versions. The page shows history only when the
 * note opts in (`mdpubs-history: public`), to an embed that allows it, or to
 * someone who manages the note; the API follows the same rule, so an old
 * price can't be pulled from /versions when the page hides it. The author and
 * the note's company (who can edit it anyway) always may.
 */
import matter from 'gray-matter';
import { and, eq, isNull } from 'drizzle-orm';
import { db } from '#lib/server/db/index.js';
import { note as noteTable } from '#lib/server/db/schema.js';
import { canEditNote, canManageNote } from '#lib/server/org.js';
import { readEmbedGrant, embedTokenOf } from '#lib/server/embed.js';

export async function historyOpen(
	request: Request,
	url: URL,
	publicId: string,
	userId: string | null | undefined,
	isAdmin = false
): Promise<boolean> {
	if (isAdmin) return true;
	const [n] = await db
		.select({ userId: noteTable.userId, orgId: noteTable.orgId, content: noteTable.content })
		.from(noteTable)
		.where(and(eq(noteTable.publicId, publicId), isNull(noteTable.deletedAt)))
		.limit(1);
	if (!n) return false;
	let setting: unknown;
	try {
		setting = matter(n.content ?? '').data['mdpubs-history'];
	} catch {
		setting = undefined;
	}
	if (setting === 'public' || setting === true) return true;
	if ((await readEmbedGrant(embedTokenOf(request, url), publicId))?.h) return true;
	if (!userId) return false;
	return (await canManageNote(n, userId)) || (await canEditNote(n, userId));
}

export const historyClosed = () =>
	Response.json(
		{ error: 'This document keeps its history private.', code: 'history_private' },
		{ status: 403 }
	);

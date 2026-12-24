/** Rebuild a note's note_links rows from the links in its markdown. */
import { eq } from 'drizzle-orm';
import { config } from '#lib/config.js';
import { db } from '#lib/server/db/index.js';
import { noteLink } from '#lib/server/db/schema.js';
import { noteLinks } from '#lib/records.js';

export const linkHosts = () => [config.domain || 'mdpubs.com'];

export async function syncLinks(n: { id: number; publicId: string; content: string | null }) {
	const ids = noteLinks(n.content ?? '', linkHosts())
		.filter((id) => id !== n.publicId)
		.slice(0, 200);
	await db.delete(noteLink).where(eq(noteLink.fromNoteId, n.id));
	if (ids.length)
		await db.insert(noteLink).values(ids.map((toPublicId) => ({ fromNoteId: n.id, toPublicId })));
}

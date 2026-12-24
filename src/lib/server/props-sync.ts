/**
 * Rebuild a note's note_props rows from its frontmatter. Runs on every save
 * that sends content, next to the guest sync, so boards and tables can find
 * notes by field without parsing every note.
 */
import { eq } from 'drizzle-orm';
import { db } from '#lib/server/db/index.js';
import { noteProp } from '#lib/server/db/schema.js';
import { readProps } from '#lib/records.js';

export async function syncProps(n: { id: number; content: string | null }): Promise<void> {
	const props = readProps(n.content ?? '')
		.slice(0, 200)
		.map((p) => ({
			noteId: n.id,
			key: p.key.slice(0, 100),
			value: p.value.slice(0, 500),
			norm: p.value.slice(0, 500).toLowerCase()
		}));
	await db.delete(noteProp).where(eq(noteProp.noteId, n.id));
	if (props.length) await db.insert(noteProp).values(props);
}

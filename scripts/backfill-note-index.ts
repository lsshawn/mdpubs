/**
 * Fill note_props and note_links for notes saved before those tables existed.
 * Boards and tables find notes through note_props, and "Linked from" reads
 * note_links; both are otherwise rebuilt on each save.
 *
 * Dry-run by default; pass --apply to write.
 *
 *   DATABASE_URL=... DATABASE_AUTH_TOKEN=... pnpm tsx scripts/backfill-note-index.ts [--apply]
 */
import { createClient } from '@libsql/client';
import { noteLinks, readProps } from '../src/lib/records.ts';

const APPLY = process.argv.includes('--apply');
const url = process.env.DATABASE_URL;
if (!url) throw new Error('Set DATABASE_URL (and DATABASE_AUTH_TOKEN for Turso).');
const db = createClient({ url, authToken: process.env.DATABASE_AUTH_TOKEN });

const notes = await db.execute(
	`select id, public_id, content from notes where deleted_at is null`
);
const hosts = [process.env.PUBLIC_DOMAIN || 'mdpubs.com'];
let withProps = 0;
let rows = 0;
let links = 0;
for (const n of notes.rows) {
	const content = String(n.content ?? '');
	const props = readProps(content).slice(0, 200);
	const to = noteLinks(content, hosts).filter((id) => id !== n.public_id).slice(0, 200);
	if (!props.length && !to.length) continue;
	if (props.length) withProps++;
	rows += props.length;
	links += to.length;
	if (!APPLY) continue;
	await db.batch(
		[
			{ sql: 'delete from note_props where note_id = ?', args: [n.id] },
			{ sql: 'delete from note_links where from_note_id = ?', args: [n.id] },
			...to.map((id) => ({
				sql: 'insert into note_links (from_note_id, to_public_id) values (?, ?)',
				args: [n.id, id]
			})),
			...props.map((p) => ({
				sql: 'insert into note_props (note_id, key, value, norm) values (?, ?, ?, ?)',
				args: [n.id, p.key.slice(0, 100), p.value.slice(0, 500), p.value.slice(0, 500).toLowerCase()]
			}))
		],
		'write'
	);
}
console.log(
	`${notes.rows.length} notes, ${withProps} with fields (${rows} rows), ${links} links.` +
		(APPLY ? ' Written.' : ' Dry run: pass --apply to write.')
);

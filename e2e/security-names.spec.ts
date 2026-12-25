/**
 * Two leftovers of the December 2026 security review: a slot signed twice at
 * the same instant, and names made from an email address.
 */
import { test, expect, type APIRequestContext } from '@playwright/test';
import { createClient } from '@libsql/client';
import { deflateSync } from 'node:zlib';
import { BASE_URL, DB_URL, MEMBER, OWNER } from './fixtures.ts';

const db = createClient({ url: DB_URL });
const MARK = 'e2e-sn';
const asOwner = { Authorization: `Bearer ${OWNER.session}` };
const asMember = { Authorization: `Bearer ${MEMBER.session}` };

async function cleanup() {
	await db.execute('pragma busy_timeout = 5000');
	const mine = `select id from notes where title like '${MARK}%'`;
	for (const t of [
		'signature_events',
		'signatures',
		'signature_requests',
		'note_comments',
		'note_guests',
		'note_versions',
		'note_props',
		'note_links'
	])
		await db.execute(`delete from ${t} where note_id in (${mine})`).catch(() => {});
	await db.execute(`delete from notes where title like '${MARK}%'`);
	await db.execute({
		sql: `update users set name = ? where id = ?`,
		args: [MEMBER.name, MEMBER.id]
	});
}
test.beforeEach(cleanup);
test.afterAll(cleanup);

async function note(request: APIRequestContext, title: string, content: string) {
	const res = await request.post('/api/notes', {
		headers: asOwner,
		data: { title: `${MARK} ${title}`, content, file_extension: 'md' }
	});
	expect(res.status(), await res.text()).toBeLessThan(300);
	return String((await res.json()).publicId);
}

/** A PNG with a black square in it: a drawn mark, as far as the server can tell. */
function mark(): Buffer {
	const crcOf = (b: Buffer) => {
		let c = ~0;
		for (const x of b) {
			c ^= x;
			for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
		}
		return ~c >>> 0;
	};
	const chunk = (type: string, data: Buffer) => {
		const body = Buffer.concat([Buffer.from(type), data]);
		const out = Buffer.alloc(body.length + 8);
		out.writeUInt32BE(data.length, 0);
		body.copy(out, 4);
		out.writeUInt32BE(crcOf(body), body.length + 4);
		return out;
	};
	const size = 40;
	const head = Buffer.alloc(13);
	head.writeUInt32BE(size, 0);
	head.writeUInt32BE(size, 4);
	head.set([8, 6, 0, 0, 0], 8);
	const rows = Buffer.alloc(size * (1 + size * 4));
	for (let y = 10; y < 30; y++)
		for (let x = 10; x < 30; x++) rows[y * (1 + size * 4) + 1 + x * 4 + 3] = 255;
	return Buffer.concat([
		Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
		chunk('IHDR', head),
		chunk('IDAT', deflateSync(rows)),
		chunk('IEND', Buffer.alloc(0))
	]);
}
const sign = (request: APIRequestContext, id: string, fields: Record<string, string>, ip: string) =>
	request.post(`/api/notes/${id}/sign`, {
		headers: { origin: BASE_URL, 'cf-connecting-ip': ip },
		multipart: { ...fields, signature: { name: 's.png', mimeType: 'image/png', buffer: mark() } }
	});

test('two people signing the same slot at once: one lands', async ({ request }) => {
	const id = await note(
		request,
		'race',
		'---\nmdpubs-sign: true\nmdpubs-signers-open:\n  - Client\n  - Witness\nmdpubs-signer-fields:\n  - Title?\n---\n\nWe agree.\n'
	);
	const tries = await Promise.all(
		Array.from({ length: 6 }, (_, i) =>
			sign(
				request,
				id,
				{ name: `Person ${i}`, signerIndex: '0', 'field:Title': 'Partner' },
				`192.0.2.${60 + i}`
			)
		)
	);
	expect(tries.map((r) => r.status()).sort()).toEqual([200, 409, 409, 409, 409, 409]);
	const count = async (table: string, extra = '') =>
		(
			await db.execute({
				sql: `select 1 from ${table} where note_id = (select id from notes where public_id = ?) ${extra}`,
				args: [id]
			})
		).rows.length;
	expect(await count('signatures')).toBe(1);
	expect(await count('signature_requests')).toBe(1);
	expect(await count('signature_events', `and action = 'request_created'`)).toBe(1);
	expect(await count('signature_events', `and action = 'signed'`)).toBe(1);

	// What was saved reads back as before: the text, the time and the fields.
	const state = await (await request.get(`/api/notes/${id}/sign`, { headers: asOwner })).json();
	expect(state.contentMatches).toBe(true);
	expect(state.signers[0].signedAt).toBeGreaterThan(Date.now() - 60_000);
	expect(state.signers[0].fields).toEqual({ Title: 'Partner' });
	const next = await sign(request, id, { name: 'Wit', signerIndex: '1' }, '192.0.2.70');
	expect(next.status(), await next.text()).toBe(200);
	expect((await next.json()).complete).toBe(true);
});

test('no part of an email stands in for a missing name', async ({ request }) => {
	const id = await note(
		request,
		'names',
		'---\nmdpubs-comments: true\nmdpubs-guests: [hidden.person@example.test, "Kim Named <kim@example.test>"]\n---\n\nPublic line here.\n'
	);
	await db.execute(`update users set name = null where id = '${MEMBER.id}'`);
	const res = await request.post(`/api/notes/${id}/comments`, {
		headers: asMember,
		data: {
			body: 'new one',
			anchor: {
				kind: 'text',
				tag: 'p',
				index: 0,
				text: 'Public line here.',
				quote: 'Public line here.'
			}
		}
	});
	expect(res.status(), await res.text()).toBe(201);
	const made = await res.json();
	expect(made.authorName).toMatch(/^Reader \d{4}$/);
	// One saved before this rule, with the first part of the email as its name.
	await db.execute({
		sql: `update note_comments set author_name = ? where id = ?`,
		args: [MEMBER.email.split('@')[0], made.id]
	});
	const read = async (headers = {}) =>
		(await request.get(`/api/notes/${id}/comments`, { headers })).json();
	const namesOf = (s: { people: { name: string }[] }) => s.people.map((p) => p.name);

	const seen = await read();
	expect(seen.comments[0].authorName).toBe(made.authorName);
	expect(namesOf(seen)).toContain(made.authorName);
	expect(namesOf(seen)).toContain('Kim Named');
	expect(namesOf(seen)).not.toContain('Hidden Person');
	expect(namesOf(await read(asOwner))).toContain('Hidden Person');
});

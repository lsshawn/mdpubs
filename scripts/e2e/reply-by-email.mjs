// End-to-end test for reply by email. Run: pnpm e2e:reply
//
// Starts the app (`vite dev`, which talks to the real database, like every dev run),
// makes a throwaway note, posts a comment on it, then sends raw emails to
// /api/internal/inbound the way the Worker's email() handler does. Checks which
// become comments and which are refused. The note is deleted at the end, even
// if a check fails. Uses the login in ~/.config/mdpubs.
import { spawn } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import assert from 'node:assert/strict';

const PORT = 5199;
const BASE = `http://localhost:${PORT}`;
// The app reads this as LIVE_SECRET; the test signs reply addresses with the same one.
const SECRET = 'e2e-reply-secret';
const DOMAIN = 'mdpubs.com';
const auth = readFileSync(`${homedir()}/.config/mdpubs/auth-header`, 'utf8')
	.trim()
	.replace(/^Authorization:\s*/i, '');

const sig = (thread, email) =>
	createHmac('sha256', SECRET)
		.update(`reply:${thread.toLowerCase()}:${email.toLowerCase()}`)
		.digest('hex')
		.slice(0, 16);
const addressFor = (thread, email) => `r.${thread}.${sig(thread, email)}@${DOMAIN}`;
// Some mail systems lowercase the address; it must still work.
const lowered = (a) => a.toLowerCase();

async function api(path, init = {}) {
	const res = await fetch(BASE + path, {
		...init,
		headers: { Authorization: auth, ...init.headers }
	});
	const text = await res.text();
	let body;
	try {
		body = JSON.parse(text);
	} catch {
		body = text;
	}
	return { status: res.status, body };
}

function mime({ from, to, subject = 'Re: thread', text, html, extra = '' }) {
	const lines = [
		`From: ${from}`,
		`To: ${to}`,
		`Subject: ${subject}`,
		'Message-ID: <e2e@test>',
		'MIME-Version: 1.0',
		extra
	];
	if (html && !text) lines.push('Content-Type: text/html; charset=utf-8');
	else lines.push('Content-Type: text/plain; charset=utf-8');
	return lines.filter(Boolean).join('\r\n') + '\r\n\r\n' + (text ?? html);
}

const inbound = (to, raw) =>
	fetch(`${BASE}/api/internal/inbound`, {
		method: 'POST',
		headers: { 'content-type': 'application/octet-stream', 'x-mail-to': to },
		body: raw
	}).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));

const server = spawn('pnpm', ['exec', 'vite', 'dev', '--port', String(PORT), '--strictPort'], {
	env: { ...process.env, LIVE_SECRET: SECRET },
	stdio: 'ignore'
});
let noteId = null;
let failed = false;
const ok = (name) => console.log(`ok   ${name}`);

try {
	for (let i = 0; ; i++) {
		if (i > 90) throw new Error('the dev server did not start');
		if (
			await fetch(BASE + '/robots.txt').then(
				(r) => r.ok,
				() => false
			)
		)
			break;
		await new Promise((r) => setTimeout(r, 1000));
	}

	const form = new FormData();
	form.set('title', 'e2e reply-by-email (throwaway)');
	form.set('file_extension', 'md');
	form.set(
		'content',
		'---\ntitle: e2e reply-by-email (throwaway)\nmdpubs-comments: true\n---\n\nHello from the e2e test.\n'
	);
	const made = await api('/api/notes', { method: 'POST', body: form });
	assert.equal(made.status, 201, `create note: ${JSON.stringify(made.body)}`);
	noteId = made.body.publicId;

	const posted = await api(`/api/notes/${noteId}/comments`, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({
			body: 'Can you check this paragraph?',
			anchor: { v: 1, kind: 'block', tag: 'p', index: 0, text: 'Hello from the e2e test.' }
		})
	});
	assert.equal(posted.status, 201, `post comment: ${JSON.stringify(posted.body)}`);
	const thread = posted.body.id;
	const comments = async () => (await api(`/api/notes/${noteId}/comments`)).body.comments;
	const tester = 'e2e-tester@example.invalid';
	const to = addressFor(thread, tester);

	// 1. A real reply becomes a comment, without the quoted message.
	let r = await inbound(
		to,
		mime({
			from: `Ana Tester <${tester}>`,
			to,
			text: 'Looks fine to me.\r\n\r\nOn Tue, 1 Dec 2026 at 10:00, Owner <owner@x.com> wrote:\r\n> Can you check this paragraph?\r\n'
		})
	);
	assert.equal(r.status, 200, JSON.stringify(r));
	assert.equal(r.body.ok, true, JSON.stringify(r.body));
	let list = await comments();
	const reply = list.find((c) => c.parentId === thread);
	assert.ok(reply, 'the reply is in the thread');
	assert.equal(reply.body, 'Looks fine to me.');
	assert.equal(reply.authorName, 'Ana Tester');
	assert.equal(reply.authorEmail, tester);
	ok('a signed reply becomes a comment, quote stripped');

	// 2. An HTML-only reply works.
	r = await inbound(
		to,
		mime({ from: tester, to, html: '<div>From <b>HTML</b></div><blockquote>old</blockquote>' })
	);
	assert.equal(r.body.ok, true, JSON.stringify(r.body));
	assert.ok(
		(await comments()).some((c) => c.body === 'From HTML'),
		'html reply text'
	);
	ok('an HTML-only reply is read as text');

	// 2b. A lowercased address (Tutanota did this) still lands in the thread.
	r = await inbound(lowered(to), mime({ from: tester, to: lowered(to), text: 'Lowercase works' }));
	assert.equal(r.status, 200, JSON.stringify(r));
	assert.equal(r.body.ok, true, JSON.stringify(r.body));
	assert.ok(
		(await comments()).some((c) => c.body === 'Lowercase works' && c.parentId === thread),
		'lowercased address reply is in the right thread'
	);
	ok('a lowercased address still works');

	const before = (await comments()).length;

	// 3. A wrong signature is refused.
	r = await inbound(
		`r.${thread}.AAAAAAAAAAAAAAAA@${DOMAIN}`,
		mime({ from: tester, to, text: 'forged' })
	);
	assert.equal(r.status, 422);
	// 4. The address belongs to one person: another sender can't use it.
	r = await inbound(to, mime({ from: 'someone-else@example.invalid', to, text: 'forged sender' }));
	assert.equal(r.status, 422);
	// 5. An address with no thread behind it is refused.
	r = await inbound(
		addressFor('nonexistent_thread_id', tester),
		mime({ from: tester, to, text: 'x' })
	);
	assert.equal(r.status, 422);
	ok('wrong signature, other sender and unknown thread are refused');

	// 6. An auto-reply is dropped, not posted.
	r = await inbound(
		to,
		mime({ from: tester, to, text: 'Out of office', extra: 'Auto-Submitted: auto-replied' })
	);
	assert.equal(r.status, 200);
	assert.equal(r.body.ok, false);
	// 7. An empty reply (only a quote) is dropped.
	r = await inbound(to, mime({ from: tester, to, text: '> only a quote' }));
	assert.equal(r.body.ok, false);
	assert.equal((await comments()).length, before, 'nothing was posted by refused or dropped mail');
	ok('auto-replies and empty replies are dropped');

	// 8. A resolved thread takes no more replies.
	const res = await api(`/api/notes/${noteId}/comments/${thread}`, {
		method: 'PATCH',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ resolved: true })
	});
	assert.equal(res.status, 200);
	r = await inbound(to, mime({ from: tester, to, text: 'too late' }));
	assert.equal(r.body.ok, false);
	assert.equal((await comments()).length, before);
	ok('a resolved thread takes no replies');
} catch (error) {
	failed = true;
	console.error('FAIL', error.message);
} finally {
	if (noteId) {
		const d = await api(`/api/notes/${noteId}`, { method: 'DELETE' });
		console.log(
			d.status === 200
				? 'cleaned up the throwaway note'
				: `could not delete note ${noteId}: ${d.status}`
		);
	}
	server.kill('SIGTERM');
	process.exit(failed ? 1 : 0);
}

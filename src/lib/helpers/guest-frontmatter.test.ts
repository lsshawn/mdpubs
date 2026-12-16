import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
	guestsFromContent,
	hashEmail,
	maskGuests,
	maskGuestText,
	setGuestsInContent,
	splitGuestText
} from './guest-frontmatter.ts';

const emails = (c: string) => guestsFromContent(c)?.map((g) => g.email) ?? null;

const doc =
	'---\ntitle: x\nmdpubs-guests: [Ana@acme.com, ben@acme.com]\n---\nMail me at me@site.com';

test('reads a flow list, a block list and a comma string', () => {
	assert.deepEqual(emails(doc), ['ana@acme.com', 'ben@acme.com']);
	assert.deepEqual(emails('---\nmdpubs-guests:\n  - a@x.com\n  - b@y.com\n---\n'), [
		'a@x.com',
		'b@y.com'
	]);
	assert.deepEqual(emails('---\nmdpubs-guests: a@x.com, b@y.com\n---\n'), ['a@x.com', 'b@y.com']);
	assert.equal(guestsFromContent('---\ntitle: x\n---\n'), null);
});

test('keeps hashes, drops junk', () => {
	const h = hashEmail('a@x.com');
	assert.deepEqual(emails(`---\nmdpubs-guests: [${h}, nope, b@y.com]\n---\n`), [h, 'b@y.com']);
});

test('hash is stable and case-blind', () => {
	assert.equal(hashEmail('A@X.com'), hashEmail('a@x.com'));
	assert.match(hashEmail('a@x.com'), /^sha256:[0-9a-f]{16}$/);
});

test('writes one line, removes the key when empty', () => {
	assert.match(
		setGuestsInContent(doc, [{ email: 'c@z.com', name: null }]),
		/mdpubs-guests: \[c@z.com\]\n---/
	);
	assert.doesNotMatch(setGuestsInContent(doc, []), /mdpubs-guests/);
});

test('masks guest lines only', () => {
	const out = maskGuestText(doc);
	assert.doesNotMatch(out, /acme\.com/);
	assert.match(out, new RegExp(hashEmail('ana@acme.com')));
	assert.match(out, /me@site\.com/);
});

test('leaves example guest lines in code alone', () => {
	const md =
		doc + '\n\n```yaml\nmdpubs-guests: [ex@demo.com]\n```\nSay `mdpubs-guests: [in@line.com]`.';
	const out = maskGuestText(md);
	assert.doesNotMatch(out, /acme\.com/);
	assert.match(out, /ex@demo\.com/);
	assert.match(out, /in@line\.com/);
	const html =
		'<pre><code class="language-yaml">mdpubs-guests: [&quot;Ana &lt;ex@demo.com&gt;&quot;]\n</code></pre>\n<!-- mdpubs-guests: [real@acme.com] -->';
	const h = maskGuestText(html);
	assert.match(h, /ex@demo\.com/);
	assert.doesNotMatch(h, /real@acme\.com/);
	const multi =
		'<pre><code>title: x\nmdpubs-guests: [ex@demo.com]\n</code></pre>\nmdpubs-guests: [r@acme.com]';
	const m = maskGuestText(multi);
	assert.match(m, /ex@demo\.com/);
	assert.doesNotMatch(m, /r@acme\.com/);
});

test('masks block lists and diff lines', () => {
	const diff =
		' title: x\n-mdpubs-guests:\n-  - a@x.com\n+mdpubs-guests: [b@y.com]\n other: c@z.com';
	const out = maskGuestText(diff);
	assert.doesNotMatch(out, /a@x\.com|b@y\.com/);
	assert.match(out, /c@z\.com/);
});

test('masks a whole note response', () => {
	const res = maskGuests({
		content: doc,
		frontmatter: { title: 'x', 'mdpubs-guests': ['ana@acme.com'] },
		versions: [{ content: doc }]
	});
	assert.doesNotMatch(JSON.stringify(res), /acme\.com/);
	assert.equal(res.frontmatter['mdpubs-guests'][0], hashEmail('ana@acme.com'));
});

test('names round-trip and are masked with the email', () => {
	const out = setGuestsInContent(doc, [
		{ email: 'ana@acme.com', name: 'Ana Lee' },
		{ email: 'b@y.com', name: null }
	]);
	assert.match(out, /mdpubs-guests: \["Ana Lee <ana@acme.com>", b@y.com\]/);
	assert.deepEqual(guestsFromContent(out), [
		{ email: 'ana@acme.com', name: 'Ana Lee' },
		{ email: 'b@y.com', name: null }
	]);
	const masked = maskGuestText(out);
	assert.doesNotMatch(masked, /Ana|acme|b@y/);
	const res = maskGuests({ fm: { 'mdpubs-guests': ['Ana Lee <ana@acme.com>'] } });
	assert.equal(res.fm['mdpubs-guests'][0], hashEmail('ana@acme.com'));
	assert.doesNotMatch(maskGuestText('---\nmdpubs-guests:\n  - Ana Lee <a@x.com>\n---'), /Ana/);
});

test('splits pasted text without breaking names', () => {
	assert.deepEqual(splitGuestText('Ana Lee <a@x.com>, b@y.com c@z.com\nd@w.com'), [
		'Ana Lee <a@x.com>',
		'b@y.com',
		'c@z.com',
		'd@w.com'
	]);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
	guestsFromContent,
	hashEmail,
	maskGuests,
	maskGuestText,
	setGuestsInContent
} from './guest-frontmatter.ts';

const doc =
	'---\ntitle: x\nmdpubs-guests: [Ana@acme.com, ben@acme.com]\n---\nMail me at me@site.com';

test('reads a flow list, a block list and a comma string', () => {
	assert.deepEqual(guestsFromContent(doc), ['ana@acme.com', 'ben@acme.com']);
	assert.deepEqual(guestsFromContent('---\nmdpubs-guests:\n  - a@x.com\n  - b@y.com\n---\n'), [
		'a@x.com',
		'b@y.com'
	]);
	assert.deepEqual(guestsFromContent('---\nmdpubs-guests: a@x.com, b@y.com\n---\n'), [
		'a@x.com',
		'b@y.com'
	]);
	assert.equal(guestsFromContent('---\ntitle: x\n---\n'), null);
});

test('keeps hashes, drops junk', () => {
	const h = hashEmail('a@x.com');
	assert.deepEqual(guestsFromContent(`---\nmdpubs-guests: [${h}, nope, b@y.com]\n---\n`), [
		h,
		'b@y.com'
	]);
});

test('hash is stable and case-blind', () => {
	assert.equal(hashEmail('A@X.com'), hashEmail('a@x.com'));
	assert.match(hashEmail('a@x.com'), /^sha256:[0-9a-f]{16}$/);
});

test('writes one line, removes the key when empty', () => {
	assert.match(setGuestsInContent(doc, ['c@z.com']), /mdpubs-guests: \[c@z.com\]\n---/);
	assert.doesNotMatch(setGuestsInContent(doc, []), /mdpubs-guests/);
});

test('masks guest lines only', () => {
	const out = maskGuestText(doc);
	assert.doesNotMatch(out, /acme\.com/);
	assert.match(out, new RegExp(hashEmail('ana@acme.com')));
	assert.match(out, /me@site\.com/);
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

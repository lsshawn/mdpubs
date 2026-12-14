import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setFrontmatterKey } from './frontmatter-edit.ts';

const doc = '---\ntitle: "A: b"\n# a comment\nmdpubs-is-private: false\n---\n\nBody: here\n';

test('replaces a key in place and leaves the rest alone', () => {
	assert.equal(
		setFrontmatterKey(doc, 'mdpubs-is-private', 'true'),
		'---\ntitle: "A: b"\n# a comment\nmdpubs-is-private: true\n---\n\nBody: here\n'
	);
});

test('adds a missing key last, and removes one', () => {
	const added = setFrontmatterKey(doc, 'mdpubs-live', 'true');
	assert.match(added, /mdpubs-is-private: false\nmdpubs-live: true\n---\n/);
	assert.equal(setFrontmatterKey(added, 'mdpubs-live', null), doc);
});

test('never touches the body', () => {
	assert.equal(setFrontmatterKey(doc, 'Body', null), doc);
});

test('a note without frontmatter gets some', () => {
	assert.equal(
		setFrontmatterKey('Hello', 'mdpubs-live', 'true'),
		'---\nmdpubs-live: true\n---\n\nHello'
	);
	assert.equal(setFrontmatterKey('Hello', 'mdpubs-live', null), 'Hello');
});

test('keeps Windows line endings', () => {
	assert.equal(
		setFrontmatterKey('---\r\ntitle: x\r\n---\r\nhi', 'mdpubs-live', 'true'),
		'---\r\ntitle: x\r\nmdpubs-live: true\r\n---\r\nhi'
	);
});

test('replaces a block list under the key with one line', () => {
	const block =
		'---\ntitle: x\nmdpubs-guests:\n  - a@x.com\n  - b@y.com\nmdpubs-live: true\n---\nBody';
	assert.equal(
		setFrontmatterKey(block, 'mdpubs-guests', '[c@z.com]'),
		'---\ntitle: x\nmdpubs-guests: [c@z.com]\nmdpubs-live: true\n---\nBody'
	);
	assert.equal(
		setFrontmatterKey(block, 'mdpubs-guests', null),
		'---\ntitle: x\nmdpubs-live: true\n---\nBody'
	);
});

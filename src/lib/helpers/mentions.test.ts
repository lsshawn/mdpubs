import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findMentions, splitMentions } from './mentions.ts';

const people = [
	{ name: 'Ann', email: 'ann@x.com' },
	{ name: 'Ann Lee', email: 'lee@x.com' },
	{ name: 'Bob', email: 'bob@x.com' }
];
const emails = (body: string) =>
	findMentions(body, people)
		.map((p) => p.email)
		.sort();

test('finds a mention', () => assert.deepEqual(emails('thanks @Bob!'), ['bob@x.com']));
test('longest name wins', () => assert.deepEqual(emails('cc @Ann Lee please'), ['lee@x.com']));
test('both when both are named', () =>
	assert.deepEqual(emails('@Ann and @Ann Lee'), ['ann@x.com', 'lee@x.com']));
test('not a prefix of a longer word', () => assert.deepEqual(emails('@Annabel hi'), []));
test('case does not matter', () => assert.deepEqual(emails('@bob'), ['bob@x.com']));
test('no @, no mention', () => assert.deepEqual(emails('Bob said'), []));

test('splitMentions marks names', () => {
	const parts = splitMentions('hi @Ann Lee and @Bob, not @Zed', ['Ann', 'Ann Lee', 'Bob']);
	assert.deepEqual(
		parts.filter((p) => p.mention).map((p) => p.text),
		['@Ann Lee', '@Bob']
	);
	assert.equal(parts.map((p) => p.text).join(''), 'hi @Ann Lee and @Bob, not @Zed');
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
	emailTags,
	findMentions,
	nameFromEmail,
	splitMentions,
	swapEmailTags
} from './mentions.ts';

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

test('emailTags finds tagged addresses', () => {
	assert.deepEqual(emailTags('hi @New.Person@Corp.com, see this @bob@x.com.'), [
		'new.person@corp.com',
		'bob@x.com'
	]);
	assert.deepEqual(emailTags('mail me at a@b.com'), []);
});

test('an @email tag is not an @Name mention', () => {
	assert.deepEqual(emails('ping @ann@other.com'), []);
});

test('splitMentions marks email tags', () => {
	const parts = splitMentions('cc @new@corp.com now', []);
	assert.deepEqual(
		parts.filter((p) => p.mention).map((p) => p.text),
		['@new@corp.com']
	);
});

test('nameFromEmail makes a name', () => {
	assert.equal(nameFromEmail('john.smith@corp.com'), 'John Smith');
	assert.equal(nameFromEmail('jsmith@corp.com'), 'Jsmith');
});

test('swapEmailTags hides the address', () => {
	const out = swapEmailTags('hi @john.smith@corp.com, and @x@y.com ok', (e) =>
		e === 'john.smith@corp.com' ? 'John Smith' : null
	);
	assert.equal(out, 'hi @John Smith, and @x@y.com ok');
});

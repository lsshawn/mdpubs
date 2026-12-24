import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFrontmatterList } from './frontmatter-list.ts';

test('a list followed by another key stops at that key', () => {
	const block = 'mdpubs-signers:\n  - Dana Owner\n  - "Pat Client"\ntitle: Contract';
	assert.deepEqual(readFrontmatterList(block, 'mdpubs-signers'), ['Dana Owner', 'Pat Client']);
});

test('a list that is the last key is read to the end of the block', () => {
	// The bug: this returned nothing, so the note had no signers.
	const block =
		'title: Contract\nmdpubs-sign: true\nmdpubs-signers:\n  - Dana Owner\n  - Pat Client';
	assert.deepEqual(readFrontmatterList(block, 'mdpubs-signers'), ['Dana Owner', 'Pat Client']);
});

test('keys that share a prefix are told apart', () => {
	const block = 'mdpubs-signers:\n  - Dana\nmdpubs-signers-open:\n  - Witness';
	assert.deepEqual(readFrontmatterList(block, 'mdpubs-signers'), ['Dana']);
	assert.deepEqual(readFrontmatterList(block, 'mdpubs-signers-open'), ['Witness']);
});

test('a missing key gives nothing, and a Z in a value is just a letter', () => {
	assert.deepEqual(readFrontmatterList('title: x', 'mdpubs-signers'), []);
	// The old `\Z` matched a literal Z.
	const block = 'mdpubs-signers:\n  - Zoe\n  - Pat';
	assert.deepEqual(readFrontmatterList(block, 'mdpubs-signers'), ['Zoe', 'Pat']);
});

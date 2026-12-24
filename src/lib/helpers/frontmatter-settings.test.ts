import { test } from 'node:test';
import assert from 'node:assert/strict';
import { settingsFromFrontmatter } from './frontmatter-settings.ts';

test('reads mdpubs-is-private as a boolean', () => {
	assert.equal(settingsFromFrontmatter('---\nmdpubs-is-private: false\n---\nhi').isPrivate, false);
	assert.equal(settingsFromFrontmatter('---\nmdpubs-is-private: true\n---\nhi').isPrivate, true);
	assert.equal(settingsFromFrontmatter('---\nmdpubs-is-private: "TRUE"\n---\nhi').isPrivate, true);
});

test('ignores a missing or odd privacy value', () => {
	assert.equal(settingsFromFrontmatter('---\ntitle: x\n---\nhi').isPrivate, undefined);
	assert.equal(
		settingsFromFrontmatter('---\nmdpubs-is-private: maybe\n---\n').isPrivate,
		undefined
	);
	assert.deepEqual(settingsFromFrontmatter('no frontmatter'), {});
});

test('reads tags as a list or a comma string', () => {
	assert.deepEqual(settingsFromFrontmatter('---\ntags:\n  - a\n  - b\n---\n').tags, ['a', 'b']);
	assert.deepEqual(settingsFromFrontmatter('---\nmdpubs-tags: a, b\n---\n').tags, ['a', 'b']);
	assert.deepEqual(settingsFromFrontmatter('---\ntags: []\n---\n').tags, []);
	assert.equal(settingsFromFrontmatter('---\ntitle: x\n---\n').tags, undefined);
});

test('malformed frontmatter returns nothing', () => {
	assert.deepEqual(settingsFromFrontmatter('---\n: : [\n---\n'), {});
});

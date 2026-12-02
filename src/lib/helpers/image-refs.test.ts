import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keepReferencedImages } from './image-refs.ts';

const A = 'https://img.example/users/1/a.webp';
const B = 'https://img.example/users/1/b.webp';

test('web paste: URL in the body but not in frontmatter is kept, not deleted', () => {
	const old = { 'a.png': A };
	const content = `# Note\n\n![a](${A})\n`;
	const r = keepReferencedImages(old, undefined, content);
	assert.deepEqual(r.orphans, []);
	assert.deepEqual(r.imageMap, { 'a.png': A });
});

test('web paste kept alongside frontmatter-listed images', () => {
	const old = { 'a.png': A, 'b.png': B };
	const newMap = { 'b.png': B };
	const content = `---\nimageMap:\n  b.png: ${B}\n---\n\n![a](${A})\n`;
	const r = keepReferencedImages(old, newMap, content);
	assert.deepEqual(r.orphans, []);
	assert.deepEqual(r.imageMap, { 'b.png': B, 'a.png': A });
});

test('an image nothing references any more is deleted', () => {
	const old = { 'a.png': A, 'b.png': B };
	const content = `# Note\n\n![b](${B})\n`;
	const r = keepReferencedImages(old, { 'b.png': B }, content);
	assert.deepEqual(r.orphans, [A]);
	assert.deepEqual(r.imageMap, { 'b.png': B });
});

test('no images anywhere returns the frontmatter map unchanged', () => {
	const r = keepReferencedImages({}, undefined, '# Note\n');
	assert.deepEqual(r.orphans, []);
	assert.equal(r.imageMap, undefined);
});

test('removing the last image from both body and map deletes it', () => {
	const r = keepReferencedImages({ 'a.png': A }, undefined, '# Note\n');
	assert.deepEqual(r.orphans, [A]);
	assert.equal(r.imageMap, undefined);
});

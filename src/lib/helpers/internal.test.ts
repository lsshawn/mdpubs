import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hasInternal, hideInternal, showInternal } from './internal.ts';

const doc = [
	'The proposal is RM40,000.',
	'',
	'<!-- mdpubs-internal -->',
	'Our cost is RM24,000.',
	'<!-- /mdpubs-internal -->',
	'',
	'Payment in 14 days.'
].join('\n');

test('guests lose the section, the company sees it wrapped', () => {
	assert.equal(hasInternal(doc), true);
	const out = hideInternal(doc);
	assert.doesNotMatch(out, /RM24,000|mdpubs-internal/);
	assert.match(out, /RM40,000[\s\S]*Payment in 14 days/);
	const shown = showInternal(doc);
	assert.match(
		shown,
		/<div class="mdpubs-internal" data-internal="">\n\nOur cost is RM24,000.\n\n<\/div>/
	);
});

test('an open section hides the rest', () => {
	const out = hideInternal('Public.\n<!-- mdpubs-internal -->\nSecret.\nAlso secret.');
	assert.equal(out, 'Public.');
});

test('markers in code blocks or inside a line do not count', () => {
	const md = [
		'```md',
		'<!-- mdpubs-internal -->',
		'Example only.',
		'<!-- /mdpubs-internal -->',
		'```',
		'Text with <!-- mdpubs-internal --> inline.'
	].join('\n');
	assert.equal(hasInternal(md), false);
	assert.equal(hideInternal(md), md);
});

test('several sections, and nothing to do without markers', () => {
	const md =
		'A\n<!-- mdpubs-internal -->\nx\n<!-- /mdpubs-internal -->\nB\n<!--mdpubs-internal-->\ny\n<!--/mdpubs-internal-->\nC';
	assert.equal(hideInternal(md), 'A\nB\nC');
	assert.equal(hideInternal('plain'), 'plain');
	assert.equal(hideInternal(null), null);
});

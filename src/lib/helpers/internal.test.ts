import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hasInternal, hideInternal, quotesInternal, showInternal } from './internal.ts';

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

test('fences follow markdown: an indented or inline-backtick line is not a fence', () => {
	// Four spaces is a code line, not a fence, so the section after it is still hidden.
	const indented = 'a\n    ```\n<!-- mdpubs-internal -->\nsecret\n<!-- /mdpubs-internal -->\nb';
	assert.ok(!hideInternal(indented).includes('secret'));
	// ```x``` is inline code, not a fence.
	const inline = 'a\n```x```\n<!-- mdpubs-internal -->\nsecret\n<!-- /mdpubs-internal -->\nb';
	assert.ok(!hideInternal(inline).includes('secret'));
	// A longer fence is closed only by one at least as long.
	const long = '````\n```\n<!-- mdpubs-internal -->\n````\nshown';
	assert.equal(hideInternal(long), long);
	// An indented close marker is a code line: the section stays open and hidden.
	const close = '<!-- mdpubs-internal -->\nsecret\n    <!-- /mdpubs-internal -->\nmore';
	assert.ok(!hideInternal(close).includes('more'));
});

test('a quote from an internal section is told apart from one in the visible text', () => {
	const doc =
		'The price is **RM40,000**.\n\n<!-- mdpubs-internal -->\nOur cost is RM24,000.\n<!-- /mdpubs-internal -->';
	assert.equal(quotesInternal(doc, 'cost is RM24,000'), true);
	assert.equal(quotesInternal(doc, 'price is RM40,000'), false);
	assert.equal(quotesInternal(doc, 'is'), false);
	assert.equal(quotesInternal('no sections', 'cost'), false);
});

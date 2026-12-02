import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseLineNumbers, renderNumberedCode } from './code-lines.ts';

test('no flag means no numbering', () => {
	assert.equal(parseLineNumbers('ts'), null);
	assert.equal(parseLineNumbers(undefined), null);
	assert.equal(renderNumberedCode('a', 'ts'), null);
});

test('flag alone starts at 1, with a value starts there', () => {
	assert.equal(parseLineNumbers('ts showLineNumbers'), 1);
	assert.equal(parseLineNumbers('ts showLineNumbers=1323'), 1323);
	assert.equal(parseLineNumbers('showLineNumbers=7'), 7);
});

test('a word that only contains the flag does not count', () => {
	assert.equal(parseLineNumbers('ts noshowLineNumbers'), null);
});

test('renders one span per line, escaped, counter set to start - 1', () => {
	const html = renderNumberedCode('if (a < b) {\n\treturn "x";\n}\n', 'ts showLineNumbers=1323')!;
	assert.match(html, /class="language-ts"/);
	assert.match(html, /counter-reset:line 1322/);
	assert.match(html, /--ln-width:4ch/);
	assert.equal((html.match(/class="code-line"/g) ?? []).length, 3);
	assert.match(html, /a &lt; b/);
	assert.match(html, /&quot;x&quot;/);
});

test('no language class when the flag is the only word', () => {
	assert.doesNotMatch(renderNumberedCode('x', 'showLineNumbers')!, /language-/);
});

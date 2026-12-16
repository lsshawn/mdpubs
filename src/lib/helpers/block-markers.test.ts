import { test } from 'node:test';
import assert from 'node:assert/strict';
import { marked } from 'marked';
import { blockNames, fillBlock, planBlocks } from './block-markers.ts';
import { sanitizeNoteHtml } from '../server/sanitize.ts';

const render = (md: string) => sanitizeNoteHtml(marked(md, { gfm: true, breaks: true }) as string);

function renderWith(md: string, blocks: Record<string, string>, showMissing = false) {
	const plan = planBlocks(md, new Map(Object.entries(blocks)), render, { showMissing });
	return plan.swap(render(plan.markdown));
}

test('finds markers on their own line, not in code or inline', () => {
	const md = [
		'<!-- mdpubs-block: letterhead -->',
		'text <!-- mdpubs-block: inline --> text',
		'```md',
		'<!-- mdpubs-block: in-code -->',
		'```',
		'   <!-- mdpubs-block: terms tone="x" -->',
		'    <!-- mdpubs-block: indented-code -->'
	].join('\n');
	assert.deepEqual(blockNames(md), ['letterhead', 'terms']);
});

test('swaps a block in where its marker was, wrapped and sanitized', () => {
	const html = renderWith('# Hi\n\n<!-- mdpubs-block: callout -->\n\nAfter', {
		callout: '<div style="color:red;position:fixed">**bold**</div><script>alert(1)</script>'
	});
	assert.match(html, /<h1[^>]*>Hi<\/h1>\s*<div class="mdpubs-block" data-block="callout">/);
	assert.doesNotMatch(html, /script|fixed|MDPUBSBLOCK/);
	assert.match(html, /After/);
});

test('parameters are escaped text, with defaults', () => {
	const out = fillBlock('<b>{{title|Note}}</b> {{text}} {{gone}}', {
		text: '<img src=x onerror=alert(1)>'
	});
	assert.equal(out, '<b>Note</b> &lt;img src=x onerror=alert(1)&gt; ');
	const html = renderWith('<!-- mdpubs-block: c title="A &quot; B" text="<i>x</i>" -->', {
		c: '<div>{{title}}: {{text}}</div>'
	});
	assert.doesNotMatch(html, /<i>/);
	assert.match(html, /&lt;i&gt;x&lt;\/i&gt;/);
});

test('a block cannot include another block', () => {
	const html = renderWith('<!-- mdpubs-block: a -->', {
		a: 'A\n\n<!-- mdpubs-block: a -->\n<!-- mdpubs-block: b -->',
		b: 'SHOULD-NOT-APPEAR'
	});
	assert.match(html, /A/);
	assert.doesNotMatch(html, /SHOULD-NOT-APPEAR/);
	assert.equal((html.match(/data-block/g) || []).length, 1);
});

test('missing blocks: nothing for readers, a notice for authors', () => {
	assert.doesNotMatch(renderWith('x\n\n<!-- mdpubs-block: nope -->', {}), /nope|MDPUBS/);
	assert.match(
		renderWith('<!-- mdpubs-block: nope -->', {}, true),
		/Missing block: <code>nope<\/code>/
	);
});

test('a note cannot forge a placeholder', () => {
	const html = renderWith('MDPUBSBLOCKdeadbeefX0X\n\n<!-- mdpubs-block: a -->', { a: 'real' });
	assert.match(html, /MDPUBSBLOCKdeadbeefX0X/);
	assert.equal((html.match(/data-block/g) || []).length, 1);
});

test('\\n in a value or default is a line break, still escaped', () => {
	assert.equal(
		fillBlock('{{to}} | {{by|A\\nB}}', { to: 'Acme<b>\\nKL' }),
		'Acme&lt;b&gt;<br />KL | A<br />B'
	);
});

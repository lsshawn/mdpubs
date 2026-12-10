import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanStyle, sanitizeNoteHtml } from './sanitize.ts';
import { parseCustomComponentsInHtml, parseEmbeds } from '../helpers/custom-components-parser.ts';
import { embedHeight } from '../helpers/embed-frames.ts';

const clean = sanitizeNoteHtml;

test('drops scripts, handlers, javascript: urls and forms', () => {
	const out = clean(
		'<p onclick="x()">Hi<script>alert(1)</script></p><img src="x" onerror="alert(1)">' +
			'<a href="javascript:alert(1)">a</a><form action="/x"><input type="text" name="pw"></form>' +
			'<style>body{display:none}</style><object data="x"></object><base href="https://evil.test/">'
	);
	assert.doesNotMatch(
		out,
		/script|onclick|onerror|javascript:|<form|<style|<object|<base|type="text"/i
	);
	assert.match(out, /<p>Hi<\/p>/);
	assert.match(out, /<img src="x" \/>|<img src="x">/);
});

test('keeps document markup: chat bubbles, mark, details, tables, task lists', () => {
	const bubble =
		'<div style="display:flex;justify-content:flex-end;margin:0.75rem 0"><div style="max-width:85%;background:#e0f2fe;border-radius:1.1rem">Hello</div></div>';
	assert.equal(clean(bubble), bubble);
	assert.equal(
		clean('<div style="color:red;background:url(https://evil.test/x);position:fixed">a</div>'),
		'<div style="color:red">a</div>'
	);
	assert.equal(clean('<p><mark>new</mark> text</p>'), '<p><mark>new</mark> text</p>');
	assert.equal(
		clean('<details open><summary>More</summary><p>x</p></details>'),
		'<details open><summary>More</summary><p>x</p></details>'
	);
	assert.match(clean('<td align="right" colspan="2">5</td>'), /align="right"/);
	assert.match(
		clean('<li><input type="checkbox" checked> done</li>'),
		/type="checkbox" checked disabled/
	);
});

test('styles: nothing that loads a url or pins itself over the page', () => {
	assert.equal(cleanStyle('color:red;background:url(https://evil.test/x)'), 'color:red');
	assert.equal(cleanStyle('position:fixed;inset:0;z-index:9'), 'inset:0; z-index:9');
	assert.equal(cleanStyle('position:relative;top:-2.5em'), 'position:relative; top:-2.5em');
	assert.equal(cleanStyle('background:\\75 rl(x)'), '');
	assert.equal(cleanStyle('width:expression(alert(1))'), '');
	assert.equal(
		cleanStyle('--ln-width:3ch;counter-reset:line 4'),
		'--ln-width:3ch; counter-reset:line 4'
	);
});

test('iframes: known embed hosts only', () => {
	assert.match(
		clean('<iframe src="https://www.youtube-nocookie.com/embed/x"></iframe>'),
		/<iframe src="https:\/\/www.youtube-nocookie.com/
	);
	assert.equal(clean('<iframe src="https://evil.test/x"></iframe>'), '<iframe></iframe>');
	assert.doesNotMatch(clean('<iframe srcdoc="<script>x</script>"></iframe>'), /srcdoc/);
});

test('KaTeX output survives (svg keeps viewBox)', () => {
	const svg =
		'<span class="katex"><svg xmlns="http://www.w3.org/2000/svg" width="400em" height="1.08em" viewBox="0 0 400000 1080" preserveAspectRatio="xMinYMin slice"><path d="M95,702"></path></svg></span>';
	assert.equal(clean(svg), svg);
});

test('keeps the sign-here and embed markers, nothing that poses as one', () => {
	assert.equal(
		clean(
			'<p>x</p><!-- mdpubs-sign-here: Client --><!-- a private note --><!-- mdpubs-embed: abc123 -->'
		),
		'<p>x</p><!-- mdpubs-sign-here: Client --><!-- mdpubs-embed: abc123 -->'
	);
	assert.equal(clean('<mdpubs-kept-marker data-i="0"></mdpubs-kept-marker><p>y</p>'), '<p>y</p>');
	// A marker can't close early and carry markup past the allowlist.
	assert.doesNotMatch(
		clean('<!-- mdpubs-sign-here: a --><img src=x onerror=alert(1)> -->'),
		/onerror/
	);
});

test('escaped text stays text after the page decodes entities', () => {
	const out = parseCustomComponentsInHtml('<p>&lt;img src=x onerror=alert(1)&gt;</p>');
	assert.doesNotMatch(out, /onerror/);
});

test('embeds become a sandboxed frame, only for a plain id', () => {
	const out = parseEmbeds('<!-- mdpubs-embed: Ab_c-12345 -->', 'https://mdpubs.com/api');
	assert.match(out, /src="https:\/\/mdpubs.com\/api\/notes\/Ab_c-12345\/raw\?frame=embed"/);
	assert.match(out, /sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"/);
	assert.doesNotMatch(out, /allow-same-origin/);
	assert.equal(
		parseEmbeds('<!-- mdpubs-embed: "x" onload=1 -->', 'https://a'),
		'<!-- mdpubs-embed: "x" onload=1 -->'
	);
	const page = parseCustomComponentsInHtml('<p>a</p><!-- mdpubs-embed: abc123 -->', {
		apiUrl: 'https://a'
	});
	assert.match(page, /<iframe src="https:\/\/a\/notes\/abc123\/raw\?frame=embed"/);
});

test('embed heights are clamped numbers', () => {
	assert.equal(embedHeight({ mdpubsEmbedHeight: 612.2 }), 613);
	assert.equal(embedHeight({ mdpubsEmbedHeight: 1e9 }), 20000);
	assert.equal(embedHeight({ mdpubsEmbedHeight: 'x' }), null);
	assert.equal(embedHeight(null), null);
});

test('SVG charts keep text, defs, markers, gradients and images', () => {
	const chart =
		'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 200">' +
		'<defs><marker id="arrow" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#333"></path></marker>' +
		'<linearGradient id="g1" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#4f46e5"></stop><stop offset="100%" stop-color="#a5b4fc"></stop></linearGradient></defs>' +
		'<rect x="10" y="40" width="40" height="120" fill="url(#g1)"></rect>' +
		'<line x1="0" y1="180" x2="380" y2="180" stroke="#333" marker-end="url(#arrow)"></line>' +
		'<text x="30" y="195" text-anchor="middle" font-size="12">Q1 <tspan font-weight="bold">$40k</tspan></text>' +
		'<image href="https://example.com/logo.png" x="300" y="10" width="80" height="40"></image>' +
		'<use href="#arrow"></use></svg>';
	assert.equal(clean(chart), chart);
});

test('SVG refs stay inside the document', () => {
	const out = clean(
		'<svg><rect fill="url(https://evil.test/x.svg#a)"></rect><path marker-end="url(#ok)"></path>' +
			'<use href="https://evil.test/x.svg#a"></use><use xlink:href="javascript:alert(1)"></use>' +
			'<image href="javascript:alert(1)"></image><image href="data:image/svg+xml;base64,AA"></image>' +
			'<animate attributeName="href" to="javascript:alert(1)"></animate><set to="x"></set>' +
			'<foreignObject><div>x</div></foreignObject><style>*{}</style><script>alert(1)</script></svg>'
	);
	assert.doesNotMatch(out, /evil|javascript|svg\+xml|animate|<set|foreignObject|<style|<script/i);
	assert.match(out, /marker-end="url\(#ok\)"/);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanDocCss, styleBlockNames } from './doc-css.ts';

const BASE = 'https://img.mdpubs.com';
const css = (s: string) => cleanDocCss(s, BASE).css.replace(/\s+/g, ' ');
const dropped = (s: string) => cleanDocCss(s, BASE).dropped;

test('names: one, a list, with or without -css', () => {
	assert.deepEqual(styleBlockNames({ 'mdpubs-style': 'report' }), ['report-css']);
	assert.deepEqual(styleBlockNames({ 'mdpubs-style': ['a', 'b-css', 'a'] }), ['a-css', 'b-css']);
	assert.deepEqual(styleBlockNames({ 'mdpubs-style': '../x' }), []);
	assert.deepEqual(styleBlockNames({}), []);
});

test('every selector is scoped to the document', () => {
	assert.match(css('h1, .a > b{color:red}'), /^\.mdpubs-doc h1,\s?\.mdpubs-doc \.a > b/);
	assert.match(
		css(':root{--g:#123} body{color:var(--g)}'),
		/\.mdpubs-doc\s?\{--g:#123;? ?\} ?\.mdpubs-doc\s?\{color/
	);
	assert.match(css('body > .x{color:red}'), /^\.mdpubs-doc > \.x/);
	assert.match(css(':is(a, b) c{color:red}'), /^\.mdpubs-doc :is\(a, b\) c/);
	assert.match(
		css('@media (width < 600px){p{color:red}}'),
		/@media \(width < 600px\)\s?\{ ?\.mdpubs-doc p/
	);
});

test('selectors that could reach past the document are dropped', () => {
	for (const s of [
		'+ .x',
		'~ div',
		'body + div',
		'html ~ *',
		':root:has(input)',
		'a, ~ b',
		'& + b',
		'a:is(',
		'a)',
		'.a\\,b',
		'[x="a,b',
		'p/**/+ q{}'.slice(0, 4) + '<'
	])
		assert.equal(css(`${s}{color:red}`).includes('red'), false, s);
	assert.equal(css('.a{ + .b{color:red} }').includes('red'), false);
	assert.equal(css('.a{ & ~ .b{color:red} }').includes('red'), false);
});

test('only our own host may be loaded from', () => {
	assert.match(css(`a{background:url(${BASE}/x/y.png)}`), /url\(/);
	assert.match(css('a{fill:url(#g)}'), /url\(#g\)/);
	for (const v of [
		'url(https://evil.com/x)',
		'url("//evil.com")',
		`url(${BASE}.evil.com/x)`,
		'URL(http://e.com)',
		`url(${BASE}/a) , url(https://evil.com/b)`,
		'image-set("https://evil.com/x" 1x)',
		'u\\72l(https://evil.com)',
		'url(data:image/svg+xml,x)',
		'src("https://evil.com")',
		`url(${BASE}/../x)`,
		'url (https://evil.com)',
		'image("https://evil.com/x")'
	]) {
		assert.equal(css(`a{background:${v}}`).includes('background'), false, v);
		assert.equal(css(`a{--x:${v}}`).includes('--x'), false, `--x ${v}`);
	}
	assert.equal(css('@import "https://evil.com/x.css"; @import url(https://evil.com);'), '');
});

test('fonts: woff2 from our host', () => {
	const face = (u: string) =>
		css(`@font-face{font-family:"DM Sans";src:url(${u}) format("woff2")}`);
	assert.match(face(`"${BASE}/org-fonts/a/x.woff2"`), /src:/);
	assert.doesNotMatch(face('https://fonts.gstatic.com/x.woff2'), /src:/);
	assert.doesNotMatch(face(`${BASE}/x.svg`), /src:/);
});

test('nothing pins itself over the page or closes the style tag', () => {
	for (const v of ['fixed', 'sticky', 'var(--p)', 'FIXED', '-webkit-sticky'])
		assert.equal(css(`a{position:${v}}`).includes('position'), false, v);
	assert.match(css('a{position:absolute}'), /absolute/);
	assert.doesNotMatch(css('a{content:"</style><script>x"}'), /<|script/);
	assert.doesNotMatch(css('a[title="</style>"]{color:red}'), /</);
	assert.doesNotMatch(css('@media (x </style>){a{color:red}}'), /<\//);
	assert.doesNotMatch(css('@page </style>{margin:0}'), /<|style/);
	assert.doesNotMatch(css('a{color:red/*</style>*/}'), /<|\*/);
});

test('page rules, with margin boxes', () => {
	const out = css(
		'@page{margin:16mm 0;@bottom-right{content:counter(page)}} @page bleed{margin:0} .c{page:bleed}'
	);
	assert.match(out, /@page\s?\{ ?margin:16mm 0;? ?@bottom-right ?\{ ?content:counter\(page\)/);
	assert.match(out, /@page bleed ?\{ ?margin:0/);
	assert.match(out, /\.mdpubs-doc \.c ?\{ ?page:bleed/);
	assert.equal(css('@page{@import{content:url(https://evil.com)}}').includes('evil'), false);
	assert.equal(css('@page{@top-left{content:url(https://evil.com)}}').includes('evil'), false);
});

test('says what it dropped, and survives broken CSS', () => {
	assert.match(dropped('a{position:fixed}')[0], /position: fixed: position can be/);
	assert.match(dropped('@keyframes x{from{top:0}}')[0], /@keyframes x: not supported/);
	assert.match(dropped('a{color:red')[0], /line 1/);
	assert.equal(css('a{color:red'), '');
	assert.deepEqual(dropped('a{color:red}'), []);
});

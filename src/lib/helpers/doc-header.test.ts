import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
	initials,
	letterheadFrom,
	mediumHeaderFrom,
	readingMinutes,
	safeColor,
	safeUrl
} from './doc-header.ts';

test('urls: http(s) and site paths only', () => {
	assert.equal(safeUrl('https://img.mdpubs.com/a.png'), 'https://img.mdpubs.com/a.png');
	assert.equal(safeUrl('/favicon.png'), '/favicon.png');
	assert.equal(safeUrl('javascript:alert(1)'), null);
	assert.equal(safeUrl('data:image/svg+xml,<svg>'), null);
	assert.equal(safeUrl('//evil.test/x.png'), null);
	assert.equal(safeUrl(42), null);
});

test('colours: plain values only, nothing that breaks out of a style', () => {
	for (const c of ['#0f766e', '#fff', 'teal', 'rgb(1, 2, 3)', 'oklch(70% 0.1 200)'])
		assert.equal(safeColor(c), c);
	for (const c of ['red; background:url(x)', 'url(https://x)', 'expression(alert(1))', '#ggg'])
		assert.equal(safeColor(c), null);
});

test('letterhead: the long form, with limits', () => {
	const lh = letterheadFrom({
		'mdpubs-letterhead': {
			name: '108 Labs Sdn. Bhd.',
			logo: 'https://img.mdpubs.com/logo.png',
			lines: ['Company No. 1', '', 'hello@108labs.ai'],
			color: '#0f766e',
			align: 'center',
			'logo-height': 500
		}
	});
	assert.deepEqual(lh, {
		name: '108 Labs Sdn. Bhd.',
		logo: 'https://img.mdpubs.com/logo.png',
		logoHeight: 120,
		tagline: null,
		lines: ['Company No. 1', 'hello@108labs.ai'],
		color: '#0f766e',
		align: 'center'
	});
});

test('letterhead: off, empty or a bad logo', () => {
	assert.equal(letterheadFrom({}), null);
	assert.equal(letterheadFrom({ 'mdpubs-letterhead': false }), null);
	assert.equal(letterheadFrom({ 'mdpubs-letterhead': { color: 'red' } }), null);
	const lh = letterheadFrom({
		'mdpubs-letterhead': { name: 'Acme', logo: 'javascript:x', align: 'up' }
	});
	assert.equal(lh?.logo, null);
	assert.equal(lh?.align, 'split');
	assert.equal(lh?.logoHeight, 48);
});

test('medium header: short form takes the top-level author', () => {
	const h = mediumHeaderFrom({ 'mdpubs-header': 'medium', author: 'Shawn Lee' });
	assert.equal(h?.author, 'Shawn Lee');
	assert.equal(h?.initials, 'SL');
	assert.equal(h?.readingTime, true);
	assert.equal(mediumHeaderFrom({ 'mdpubs-header': 'default' }), null);
	assert.equal(mediumHeaderFrom({}), null);
});

test('medium header: long form', () => {
	const h = mediumHeaderFrom({
		author: 'Ignored',
		'mdpubs-header': {
			style: 'medium',
			author: 'Dana Owner',
			avatar: 'https://img.mdpubs.com/me.jpg',
			byline: 'Founder',
			cover: 'https://img.mdpubs.com/cover.jpg',
			caption: 'Kuala Lumpur',
			accent: '#0ea5e9',
			'reading-time': false
		}
	});
	assert.deepEqual(h, {
		author: 'Dana Owner',
		avatar: 'https://img.mdpubs.com/me.jpg',
		initials: 'DO',
		byline: 'Founder',
		cover: 'https://img.mdpubs.com/cover.jpg',
		caption: 'Kuala Lumpur',
		accent: '#0ea5e9',
		readingTime: false
	});
});

test('initials and reading time', () => {
	assert.equal(initials('mira'), 'M');
	assert.equal(initials(null), '');
	assert.equal(readingMinutes('<p>hi</p>'), 1);
	assert.equal(
		readingMinutes(`<p>${'word '.repeat(1150)}</p><script>${'x '.repeat(999)}</script>`),
		5
	);
});

test('print page: header, footer, page numbers and a cover', async () => {
	const { printPageFrom, printPageCss } = await import('./doc-header.ts');
	assert.deepEqual(printPageFrom(null), {
		header: null,
		headerRight: null,
		footer: null,
		pageNumbers: '{page} of {pages}',
		cover: false,
		coverBackground: null,
		margin: null
	});
	const p = printPageFrom({
		'mdpubs-print': {
			header: 'Acme ESG',
			footer: 'Confidential',
			'page-numbers': 'Page {page} of {pages}',
			cover: true,
			'cover-background': '#23452F'
		}
	});
	const css = printPageCss(p);
	assert.match(css, /@top-left\{content:"Acme ESG"/);
	assert.match(css, /@bottom-left\{content:"Confidential"/);
	assert.match(css, /@bottom-right\{content:"Page " counter\(page\) " of " counter\(pages\)/);
	assert.match(css, /@page:first\{background:#23452F;@top-left\{content:none\}/);
	assert.equal(printPageFrom({ 'mdpubs-print': { 'page-numbers': false } }).pageNumbers, null);
});

test('print page text cannot break out of the style', async () => {
	const { printPageFrom, printPageCss } = await import('./doc-header.ts');
	const css = printPageCss(
		printPageFrom({
			'mdpubs-print': { header: 'a"}</style><script>x</script>\\', 'page-numbers': false }
		})
	);
	assert.doesNotMatch(css, /<|>|"\}/);
	assert.equal(css.split('"').length, 3);
});

test('print margin: checked, and the running lines only where they fit', async () => {
	const { printPageFrom, printPageCss } = await import('./doc-header.ts');
	const css = (margin: unknown) =>
		printPageCss(printPageFrom({ 'mdpubs-print': { header: 'H', footer: 'F', margin } }));
	assert.match(css(undefined), /@page\{margin:16mm 16mm 18mm;/);
	assert.match(css(0), /@page\{margin:0;/);
	assert.doesNotMatch(css(0), /content:"[HF]"/);
	assert.match(css('16mm 0 18mm'), /@top-left\{content:"H"[^}]*;padding-left:16mm\}/);
	assert.match(css('0 0 10mm'), /content:"F"/);
	assert.doesNotMatch(css('0 0 10mm'), /content:"H"/);
	for (const bad of ['10', '-5mm', '100mm', '1mm 2mm 3mm 4mm 5mm', '0;}</style>', 'calc(1mm)', {}])
		assert.match(css(bad), /@page\{margin:16mm 16mm 18mm;/, String(bad));
});

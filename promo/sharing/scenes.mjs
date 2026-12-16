// Scenes for the "share with guests" update video (promo-video skill).
// Films the real app from a local dev server on a throwaway demo database:
//   DATABASE_URL=file:<scratch>/demo.db pnpm dev --port 5199
// PROMO_SID is the demo user's session id, PROMO_NOTE the demo quote's id.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const BASE = process.env.PROMO_BASE ?? 'http://localhost:5199';
const SID = process.env.PROMO_SID;
const NOTE = process.env.PROMO_NOTE;
const SHOWN = `https://mdpubs.com/${NOTE}`;

async function settle(page) {
	await page.waitForLoadState('networkidle');
	await page.evaluate(() => document.fonts.ready);
}

export default {
	viewport: { width: 1280, height: 720 },

	async setup({ chromium, viewport, deviceScaleFactor, stage }) {
		if (!SID || !NOTE) throw new Error('Set PROMO_SID and PROMO_NOTE');
		// Start every take from the quote with no guests.
		const md = fs.readFileSync(path.join(here, 'quote.md'), 'utf8');
		const form = new FormData();
		form.set('title', 'Quote for Acme, new booking site');
		form.set('content', md);
		const res = await fetch(`${BASE}/api/notes/${NOTE}`, {
			method: 'PUT',
			headers: { authorization: `Bearer ${SID}` },
			body: form
		});
		if (!res.ok) throw new Error(`reset failed: ${res.status} ${await res.text()}`);

		const browser = await chromium.launch({ headless: true });
		const ctx = await browser.newContext({ viewport, deviceScaleFactor });
		await ctx.addCookies([{ name: 'auth-session', value: SID, domain: 'localhost', path: '/' }]);
		const page = await ctx.newPage();
		await page.goto(`${BASE}/${NOTE}`);
		await settle(page);
		await stage.use(page, { url: SHOWN, title: 'Quote for Acme, new booking site' });
		await stage.move({ x: 640, y: 400 }, { ms: 10 });
		return { browser, ctx, page };
	},

	scenes: {
		async hook(s) {
			await s.wait(900);
			await s.scroll(220, 1800);
			await s.move({ x: 330, y: 330 }, { ms: 900 });
			await s.wait(1500);
		},

		async share(s, { page }) {
			await s.scroll(-260, 900);
			await s.click(page.getByRole('button', { name: 'Note settings' }));
			await s.wait(450);
			await s.click(page.getByText('Share', { exact: true }));
			await page.getByPlaceholder('Email').waitFor();
			await s.wait(300);
			await s.focus(page.locator('.modal-box'), { scale: 1.5, pad: 30 });
			await s.click(page.getByPlaceholder('Name (optional)'));
			await page.keyboard.type('Ana Lee', { delay: 70 });
			await s.click(page.getByPlaceholder('Email'));
			await page.keyboard.type('ana@acme.example', { delay: 55 });
			await s.wait(300);
		},

		async invite(s, { page }) {
			await s.click(page.getByRole('button', { name: 'Invite' }));
			await page.locator('.modal-box li').filter({ hasText: 'Ana Lee' }).waitFor();
			await s.wait(400);
			await s.move(page.locator('.modal-box li').filter({ hasText: 'Ana Lee' }), { ms: 700 });
			await s.wait(900);
		},

		async gate(s, state) {
			s.unfocus();
			const anon = await state.browser.newContext({
				viewport: { width: 1280, height: 720 },
				deviceScaleFactor: 2
			});
			const p = await anon.newPage();
			await p.goto(`${BASE}/${NOTE}`);
			await settle(p);
			// The lock emoji has no font on this box; real browsers draw it.
			await p.addStyleTag({ content: '.text-6xl{visibility:hidden}' });
			s.pos = { x: 900, y: 560 };
			await s.use(p, { url: SHOWN, title: 'Private note' });
			await s.wait(500);
			await s.focus(p.locator('h1'), { scale: 1.4, pad: 120 });
			await s.move(p.getByRole('link', { name: /Log in/ }), { ms: 900 });
			await s.wait(800);
			state.anon = anon;
		},

		async frontmatter(s, state) {
			s.unfocus();
			const page = state.page;
			await page.goto(`${BASE}/notes/${NOTE}/edit`);
			await settle(page);
			await page.bringToFront();
			s.pos = { x: 700, y: 400 };
			await s.use(page, { url: `https://mdpubs.com/notes/${NOTE}/edit`, title: 'Edit · MdPubs' });
			const ta = page.locator('textarea');
			await s.wait(400);
			await s.focus({ x: 320, y: 130, width: 470, height: 150 }, { scale: 1.7, pad: 10 });
			await s.wait(600);
			// Put the caret just before the closing ] of the guests line, then type Ben in.
			await ta.evaluate((el) => {
				const v = el.value;
				const line = v.indexOf('mdpubs-guests:');
				const close = v.indexOf(']', line);
				el.focus();
				el.setSelectionRange(close, close);
			});
			await s.move(ta, { ms: 500 });
			await page.keyboard.type(', Ben Ong <ben@acme.example>', { delay: 55 });
			await s.wait(400);
			await s.wait(500);
			s.unfocus();
			await s.click(page.getByRole('button', { name: 'Save version' }));
			await s.wait(400);
			await ta.evaluate((el) => (el.scrollTop = 0));
			await s.wait(1200);
		},

		async guests(s, state) {
			const page = state.page;
			await page.goto(`${BASE}/account/guests`);
			await settle(page);
			s.pos = { x: 700, y: 300 };
			await s.use(page, { url: 'https://mdpubs.com/account/guests', title: 'Guests · MdPubs' });
			await s.wait(500);
			await s.move(page.getByText('ana@acme.example').first(), { ms: 800 });
			await s.wait(400);
			await s.move(page.getByText('ben@acme.example').first(), { ms: 600 });
			await s.wait(700);
		}
	},

	async teardown({ browser }) {
		await browser.close();
	}
};

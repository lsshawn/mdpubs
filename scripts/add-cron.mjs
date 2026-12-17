// Adds a cron handler (and a one-click-unsubscribe fix) to the built Worker. Runs after `vite build`.
//
// adapter-cloudflare's _worker.js exports only `fetch`. This turns its default
// export into `app` and exports `{ fetch, scheduled }`. The cron calls back into
// SvelteKit at /api/internal/notify with a token made fresh for each run and
// shared through globalThis, so the route only answers a call from inside this
// isolate, never one from the internet. Cron schedule: wrangler.jsonc triggers.
import fs from 'node:fs';

const file = '.svelte-kit/cloudflare/_worker.js';
const src = fs.readFileSync(file, 'utf8');
if (src.includes('__mdpubsCronToken')) process.exit(0);
const marker = 'export default {';
if (src.split(marker).length !== 2) {
	throw new Error(`add-cron: expected one "${marker}" in ${file}; the adapter changed its output`);
}

const tail = `
export default {
	// Mail apps POST one-click unsubscribes (RFC 8058) as a form with no Origin,
	// which SvelteKit's CSRF check refuses before any hook runs. The body is
	// unused, so drop the form content type for that one path.
	fetch(req, env, ctx) {
		if (req.method === 'POST' && new URL(req.url).pathname === '/api/notifications/unsubscribe') {
			const headers = new Headers(req.headers);
			headers.set('content-type', 'application/octet-stream');
			req = new Request(req.url, { method: 'POST', headers });
		}
		return app.fetch(req, env, ctx);
	},
	// Mail for REPLY_DOMAIN (Cloudflare Email Routing): a reply to a comment email.
	// Posted to /api/internal/inbound with the same one-run token as the cron.
	async email(message, env, ctx) {
		const token = crypto.randomUUID();
		globalThis.__mdpubsCronToken = token;
		const raw = await new Response(message.raw).arrayBuffer();
		const req = new Request('https://' + (env.PUBLIC_DOMAIN || 'mdpubs.com') + '/api/internal/inbound', {
			method: 'POST',
			headers: { 'x-cron-token': token, 'x-mail-to': message.to, 'content-type': 'application/octet-stream' },
			body: raw
		});
		const res = await app.fetch(req, env, ctx);
		if (res.status === 422) message.setReject('This address does not take replies.');
		else if (!res.ok) console.error('Inbound mail failed:', res.status, await res.text());
	},
	async scheduled(_controller, env, ctx) {
		const token = crypto.randomUUID();
		globalThis.__mdpubsCronToken = token;
		const req = new Request('https://' + (env.PUBLIC_DOMAIN || 'mdpubs.com') + '/api/internal/notify', {
			method: 'POST',
			// JSON, not a form: SvelteKit's CSRF check refuses a form POST with no Origin.
			headers: { 'x-cron-token': token, 'content-type': 'application/json' }
		});
		ctx.waitUntil(
			Promise.resolve(app.fetch(req, env, ctx)).then(async (res) => {
				if (!res.ok) console.error('Notify cron failed:', res.status, await res.text());
			})
		);
	}
};
`;
fs.writeFileSync(file, src.replace(marker, 'const app = {') + tail);
console.log('add-cron: scheduled and email handlers added to', file);

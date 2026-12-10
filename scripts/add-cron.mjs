// Adds a cron handler to the built Worker. Runs after `vite build`.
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
	fetch: app.fetch,
	async scheduled(_controller, env, ctx) {
		const token = crypto.randomUUID();
		globalThis.__mdpubsCronToken = token;
		const req = new Request('https://' + (env.PUBLIC_DOMAIN || 'mdpubs.com') + '/api/internal/notify', {
			method: 'POST',
			headers: { 'x-cron-token': token }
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
console.log('add-cron: scheduled handler added to', file);

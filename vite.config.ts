import adapter from '@sveltejs/adapter-cloudflare';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import tailwindcss from '@tailwindcss/vite';
import devtoolsJson from 'vite-plugin-devtools-json';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig, loadEnv } from 'vite';
import { useLocalDev } from './scripts/local-dev.ts';

export default defineConfig(({ command, mode, isPreview }) => {
	const devServer = command === 'serve' && !isPreview;
	// E2E brings its own database and settings (playwright.config.ts).
	if (devServer && !process.env.E2E_LOCAL_BINDINGS) useLocalDev(loadEnv(mode, process.cwd(), ''));
	return {
		plugins: [
			tailwindcss(),
			sveltekit({
				preprocess: vitePreprocess(),
				inspector: { toggleKeyCombo: 'alt-g' },
				// Dev and E2E run on local bindings. The bucket is `remote` in wrangler.jsonc,
				// so without this a note saved in dev would write to production storage.
				adapter: adapter(
					devServer
						? {
								platformProxy: {
									remoteBindings: false,
									persist: {
										path: process.env.E2E_LOCAL_BINDINGS ? 'e2e/.tmp/wrangler' : '.dev/wrangler'
									}
								}
							}
						: undefined
				),
				// CSRF is enforced in hooks.server.ts (handleCsrf), which exempts API-key
				// requests from the CLI and Neovim plugin.
				csrf: { trustedOrigins: ['*'] }
			}),
			devtoolsJson()
		],
		// E2E runs on vite dev, so it switches on the CSRF check dev otherwise skips
		// (hooks.server.ts handleCsrf): the security specs must test the real thing.
		define: { __CSRF_IN_DEV__: JSON.stringify(!!process.env.E2E_LOCAL_BINDINGS) },
		server: {
			// Bind to all interfaces so the dev server is reachable over the LAN /
			// Tailscale (e.g. http://beelink:5173), not just localhost.
			host: true,
			// SvelteKit/Vite rejects requests whose Host header isn't localhost; allow
			// the Tailscale hostname so beelink:5173 isn't blocked as an invalid host.
			// E2E also asks for the asset host by name, to test its headers.
			allowedHosts: ['beelink', ...(process.env.E2E_LOCAL_BINDINGS ? ['img.mdpubs.com'] : [])]
		}
	};
});

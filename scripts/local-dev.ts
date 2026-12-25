/**
 * `pnpm dev` never touches production. The .env files can hold production's
 * database, Stripe and Cloudflare keys, so the dev server replaces them before
 * anything reads them: local SQLite files in .dev/ (made on the first run by
 * dev-db.ts), local file storage, and no key that could change something real.
 * Called from vite.config.ts for the dev server only, never for a build.
 */
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';

/** Reads as unset: a blank in process.env wins over the .env files. */
const OFF = [
	'DATABASE_AUTH_TOKEN',
	'FEEDBACK_DATABASE_AUTH_TOKEN',
	'ADMIN_API_KEY',
	'CF_SAAS_API_TOKEN',
	'CF_ZONE_ID',
	'HERMES_WEBHOOK_URL',
	'HERMES_WEBHOOK_SECRET',
	'HERMES_APP_TOKEN',
	'STRIPE_WEBHOOK_SECRET'
];
const FILES = { DATABASE_URL: 'file:.dev/main.db', FEEDBACK_DATABASE_URL: 'file:.dev/feedback.db' };

export function useLocalDev(fromFiles: Record<string, string>): void {
	const env = process.env;
	for (const [key, file] of Object.entries(FILES)) {
		if (!env[key]?.startsWith('file:.dev/')) env[key] = file;
	}
	for (const key of OFF) env[key] = '';
	const stripe = env.STRIPE_SECRET_KEY ?? fromFiles.STRIPE_SECRET_KEY ?? '';
	env.STRIPE_SECRET_KEY = stripe.startsWith('sk_test_') ? stripe : '';
	env.LIVE_SECRET ||= 'local-dev-only';

	const missing = Object.keys(FILES).some((k) => !existsSync(env[k]!.slice('file:'.length)));
	if (missing) execFileSync('node', ['scripts/dev-db.ts'], { stdio: 'inherit' });
}

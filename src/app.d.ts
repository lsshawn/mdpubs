// See https://svelte.dev/docs/kit/types#app
// for information about these interfaces
declare global {
	// Bindings read via `import { env } from 'cloudflare:workers'` (see wrangler.jsonc).
	namespace Cloudflare {
		interface Env {
			// Cloudflare Email Sending binding.
			EMAIL: import('@cloudflare/workers-types').SendEmail;
			// Workers AI: turns an uploaded spreadsheet into a form's grid (src/lib/server/form-import.ts).
			// Absent in e2e (local bindings), where only the rule-based match runs.
			AI?: { run(model: string, input: Record<string, unknown>): Promise<unknown> };
			// R2 bucket for note images/assets.
			BUCKET: import('@cloudflare/workers-types').R2Bucket;
			// Cloudflare Images binding (resize/format transforms).
			IMAGES: import('@cloudflare/workers-types').ImagesBinding;
			// Static assets (static/), e.g. the TTF fonts the OG cards read.
			ASSETS: import('@cloudflare/workers-types').Fetcher;
			// Browser Run: headless Chrome that renders notes to PDF (/api/pdf).
			BROWSER?: import('@cloudflare/workers-types').BrowserRun;
			// Limits by IP (src/lib/server/limit.ts). Absent: no limit.
			LOGIN_LIMIT?: import('@cloudflare/workers-types').RateLimit;
			COSTLY_LIMIT?: import('@cloudflare/workers-types').RateLimit;
			WRITE_LIMIT?: import('@cloudflare/workers-types').RateLimit;
			// The mdpubs-live Worker (live/): presence rooms, one per note.
			LIVE?: { notify(noteId: string, msg: unknown): Promise<void> };
			// Domain check token from platform.openai.com/plugins (served at
			// /.well-known/openai-apps-challenge). Set with `wrangler secret put`.
			OPENAI_APPS_CHALLENGE?: string;
			// Domain whose mail goes to this Worker's email() handler, e.g. reply.mdpubs.com.
			// Unset: comment emails carry no reply-by-email address.
			REPLY_DOMAIN?: string;
		}
	}

	namespace App {
		interface Locals {
			user: import('#lib/server/auth').SessionValidationResult['user'];
			session: import('#lib/server/auth').SessionValidationResult['session'];
		}
	}
}

export {};

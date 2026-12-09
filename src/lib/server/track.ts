/**
 * Server-side Umami events, for the steps the browser never sees: an account
 * made at first login, a Stripe subscription starting or ending. The browser
 * script (src/app.html) covers visits and CTA clicks; these close the funnel so
 * Umami alone answers "how many visitors became paying users this week".
 *
 * Never throws and gives up after 2s: a tracking hiccup must not fail a login
 * or make Stripe retry a webhook. No email or name goes to Umami, only the
 * event and a few non-personal fields.
 */
import { dev } from '$app/environment';
import { waitUntil } from 'cloudflare:workers';

const UMAMI_URL = 'https://umami.sshawn.com/api/send';
const WEBSITE_ID = 'fee1e720-a196-4aa2-ace1-eebbde93bea8';

// agent_*: which AI agent installs and drives mdpubs (Claude Code, Codex,
// Gemini...). See trackAgent below.
export type ServerEvent =
	| 'signup'
	| 'subscribed'
	| 'churned'
	| 'agent_install'
	| 'agent_mcp'
	| 'agent_cli';

/** A short, safe label for an agent or client name: "Claude Code" -> "claude-code". */
export function label(v: string | null | undefined, fallback = 'unknown'): string {
	const s = (v ?? '')
		.toLowerCase()
		.replace(/[^a-z0-9._-]+/g, '-')
		.replace(/^-+|-+$/g, '')
		.slice(0, 40);
	return s || fallback;
}

/** Send after the response, so tracking never slows a request. */
export function trackLater(
	name: ServerEvent,
	data: Record<string, string | number | boolean> = {},
	path = '/'
): void {
	// Dev servers and e2e runs would fill Umami with test traffic.
	if (dev) return;
	waitUntil(trackServer(name, data, path));
}

export async function trackServer(
	name: ServerEvent,
	data: Record<string, string | number | boolean> = {},
	path = '/'
): Promise<void> {
	try {
		await fetch(UMAMI_URL, {
			method: 'POST',
			headers: {
				'content-type': 'application/json',
				// Umami answers {"beep":"boop"} and stores nothing for any user agent
				// its bot check flags, a custom token like "mdpubs-server" included
				// (tested 2026-11-30). So: a plain browser string.
				'user-agent':
					'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36'
			},
			body: JSON.stringify({
				type: 'event',
				payload: {
					website: WEBSITE_ID,
					hostname: 'mdpubs.com',
					url: path,
					language: 'en',
					name,
					data
				}
			}),
			signal: AbortSignal.timeout(2000)
		});
	} catch (e) {
		console.error(`umami ${name} event not sent:`, e);
	}
}

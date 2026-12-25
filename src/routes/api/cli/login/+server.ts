/**
 * POST /api/cli/login — start a device login for the `mdpubs` CLI.
 *
 * Replies in `key=value` lines rather than JSON so the shell CLI can read them
 * with `sed`, with no jq dependency. See src/lib/server/device.ts.
 */
import { limited } from '#lib/server/limit.js';
import { deviceOrigin, startDeviceLogin } from '#lib/server/device.js';
import type { RequestEvent } from './$types';

export async function POST(event: RequestEvent): Promise<Response> {
	const over = await limited(event, 'LOGIN_LIMIT');
	if (over) return over;
	const { url } = event;
	const { device, code, expiresIn } = await startDeviceLogin();
	const from = deviceOrigin(code, event.request, event.getClientAddress);
	const body = [
		`device=${device}`,
		`code=${code}`,
		`url=${url.origin}/device?code=${code}${from ? `&from=${from}` : ''}`,
		'interval=3',
		`expires_in=${expiresIn}`
	].join('\n');
	return new Response(body + '\n', { headers: { 'content-type': 'text/plain; charset=utf-8' } });
}

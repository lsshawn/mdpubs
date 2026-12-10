/**
 * One-click unsubscribe (RFC 8058): mail apps POST here from the
 * List-Unsubscribe header. Turns off every comment email for the address.
 * A person who opens the link lands on the settings page instead.
 */
import { redirect, type RequestEvent } from '@sveltejs/kit';
import { prefByToken, setLevel } from '#lib/server/notify.js';

export async function POST({ url }: RequestEvent): Promise<Response> {
	const pref = await prefByToken(url.searchParams.get('t') ?? '');
	if (pref) await setLevel(pref.email, 'off');
	return new Response(null, { status: 204 });
}

export function GET({ url }: RequestEvent): never {
	redirect(303, `/notifications/${encodeURIComponent(url.searchParams.get('t') ?? '')}?off=1`);
}

import { isLocalPath } from '#lib/helpers/local-path.js';
import { google } from '#lib/server/oauth.js';
import { generateCodeVerifier, generateState } from 'arctic';

import type { RequestEvent } from './$types';

export function GET(event: RequestEvent): Response {
	const state = generateState();
	const codeVerifier = generateCodeVerifier();
	const url = google.createAuthorizationURL(state, codeVerifier, ['openid', 'profile', 'email']);

	event.cookies.set('google_oauth_state', state, {
		httpOnly: true,
		maxAge: 60 * 10,
		secure: import.meta.env.PROD,
		path: '/',
		sameSite: 'lax'
	});
	event.cookies.set('google_code_verifier', codeVerifier, {
		httpOnly: true,
		maxAge: 60 * 10,
		secure: import.meta.env.PROD,
		path: '/',
		sameSite: 'lax'
	});

	// Carry the post-login destination across the OAuth round-trip, as GitHub's
	// login does. Only same-site absolute paths are stored.
	const redirectTo = event.url.searchParams.get('redirectTo');
	if (isLocalPath(redirectTo)) {
		event.cookies.set('google_oauth_redirect', redirectTo, {
			httpOnly: true,
			maxAge: 60 * 10,
			secure: import.meta.env.PROD,
			path: '/',
			sameSite: 'lax'
		});
	}

	return new Response(null, {
		status: 302,
		headers: {
			Location: url.toString()
		}
	});
}

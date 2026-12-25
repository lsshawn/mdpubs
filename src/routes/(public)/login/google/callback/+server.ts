import { isLocalPath } from '#lib/helpers/local-path.js';
import { google } from '#lib/server/oauth.js';
import { ObjectParser } from '@pilcrowjs/object-parser';
import { createUser, getUserFromGoogleId } from '#lib/server/user.js';
import { createSession, setSessionTokenCookie } from '#lib/server/auth.js';
import { decodeIdToken } from 'arctic';

import type { RequestEvent } from './$types';
import type { OAuth2Tokens } from 'arctic';

export async function GET(event: RequestEvent): Promise<Response> {
	const storedState = event.cookies.get('google_oauth_state') ?? null;
	const codeVerifier = event.cookies.get('google_code_verifier') ?? null;
	const code = event.url.searchParams.get('code');
	const state = event.url.searchParams.get('state');

	if (storedState === null || codeVerifier === null || code === null || state === null) {
		return new Response('Please restart the process.', {
			status: 400
		});
	}
	if (storedState !== state) {
		return new Response('Please restart the process.', {
			status: 400
		});
	}

	let tokens: OAuth2Tokens;
	try {
		tokens = await google.validateAuthorizationCode(code, codeVerifier);
	} catch {
		return new Response('Please restart the process.', {
			status: 400
		});
	}

	const claims = decodeIdToken(tokens.idToken());
	const claimsParser = new ObjectParser(claims);

	const googleId = claimsParser.getString('sub');
	const name = claimsParser.getString('name');
	const picture = claimsParser.getString('picture');
	const email = claimsParser.getString('email');
	// An address Google hasn't checked could be someone else's.
	if (!claimsParser.getBoolean('email_verified'))
		return new Response('Verify your email with Google first.', { status: 400 });

	// Destination set when login started (see /login/google), re-validated here.
	const storedRedirect = event.cookies.get('google_oauth_redirect') ?? null;
	const redirectTo = isLocalPath(storedRedirect) ? storedRedirect : '/';
	event.cookies.delete('google_oauth_redirect', { path: '/' });

	const existingUser = await getUserFromGoogleId(googleId);
	if (existingUser) {
		const session = await createSession(existingUser.id);
		setSessionTokenCookie(event, session.id, session.expiresAt);
		return new Response(null, {
			status: 302,
			headers: {
				Location: redirectTo
			}
		});
	}

	const user = await createUser({ googleId, email, name, picture });
	const session = await createSession(user.id);
	setSessionTokenCookie(event, session.id, session.expiresAt);
	return new Response(null, {
		status: 302,
		headers: {
			Location: redirectTo
		}
	});
}

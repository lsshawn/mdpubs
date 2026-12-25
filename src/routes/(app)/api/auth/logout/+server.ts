import { deleteSessionTokenCookie, invalidateSession } from '#lib/server/auth.js';

import type { RequestEvent } from './$types';

export async function POST(event: RequestEvent) {
	if (event.locals.session === null) {
		return Response.json({ success: false }, { status: 401 });
	}
	// Awaited: the Worker may stop once it answers, and the session must be gone.
	await invalidateSession(event.locals.session.id);
	deleteSessionTokenCookie(event);
	return Response.json({ success: true });
}

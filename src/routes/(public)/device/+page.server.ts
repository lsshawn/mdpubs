/**
 * /device?code=XXXX-XXXX — approve a CLI login started by `mdpubs login`.
 * See src/lib/server/device.ts for the flow.
 */
import { fail, redirect } from '@sveltejs/kit';
import {
	decideDeviceLogin,
	normaliseUserCode,
	pendingDeviceLogin,
	readDeviceOrigin
} from '#lib/server/device.js';
import { billing, requireUser } from '#lib/server/tool-gate.js';
import { isPaid } from '#lib/server/tokens.js';
import type { Actions, PageServerLoad, RequestEvent } from './$types';

/** Where the login in this link was started, seen from whoever has the page open. */
const originOf = (event: RequestEvent, code: string) =>
	readDeviceOrigin(code, event.url.searchParams.get('from'), event.request, event.getClientAddress);

export const load: PageServerLoad = async (event) => {
	const u = requireUser(event);
	const code = normaliseUserCode(event.url.searchParams.get('code'));
	const login = code ? await pendingDeviceLogin(code) : null;
	const origin = code && login ? originOf(event, code) : null;
	return {
		// Not sent when it has to be typed: the page must not give the answer away.
		code: origin?.same ? code : null,
		mustType: !!origin && !origin.same,
		place: origin?.place ?? null,
		found: !!login,
		done: event.url.searchParams.get('done'),
		...billing(u)
	};
};

async function decide(event: RequestEvent, approve: boolean) {
	const u = requireUser(event);
	const form = await event.request.formData();
	const linked = normaliseUserCode(event.url.searchParams.get('code'));
	const code = approve ? normaliseUserCode(String(form.get('code') ?? '')) : linked;
	if (approve && linked && code !== linked) {
		return fail(400, {
			error:
				'That code doesn’t match this link. Type the one your own terminal shows, or click Cancel.'
		});
	}
	const login = code ? await pendingDeviceLogin(code) : null;
	if (!login) return fail(410, { error: 'This code has expired. Run `mdpubs login` again.' });
	if (approve && !isPaid(u)) return fail(402, { error: 'Subscribe first.' });
	// Posting the form skips the page, so the rule is checked here too.
	if (approve && !originOf(event, login.userCode).same && form.get('typed') !== '1') {
		return fail(400, { error: 'Type the code your terminal shows.' });
	}
	await decideDeviceLogin(login.id, u.id, approve);
	redirect(303, `/device?done=${approve ? 'allowed' : 'denied'}`);
}

export const actions: Actions = {
	allow: (event) => decide(event, true),
	deny: (event) => decide(event, false)
};

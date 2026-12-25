/** POST /api/invites { inviteId, accept }: answer a company's invite to you. */
import { error } from '@sveltejs/kit';
import { z } from 'zod';
import { answerInvite } from '#lib/server/org.js';
import type { RequestEvent } from './$types';

const schema = z.object({ inviteId: z.string().min(1), accept: z.boolean() });

export async function POST(event: RequestEvent) {
	const user = event.locals.user;
	if (!user) throw error(401, 'Unauthorized');
	const parsed = schema.safeParse(await event.request.json().catch(() => null));
	if (!parsed.success) {
		return Response.json({ success: false, message: 'Say which invite.' }, { status: 400 });
	}
	if (!(await answerInvite(user, parsed.data.inviteId, parsed.data.accept))) {
		return Response.json(
			{ success: false, message: 'That invite was withdrawn.' },
			{ status: 404 }
		);
	}
	return Response.json({ success: true });
}

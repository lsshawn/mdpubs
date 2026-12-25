import { limited } from '#lib/server/limit.js';
import type { RequestEvent } from './$types';
import { feedbackDb } from '#lib/server/db/index.js';
import { feedback } from '#lib/server/db/feedback.schema.js';
import { config } from '#lib/config.js';
import { z } from 'zod';

const feedbackSchema = z.object({
	message: z.string().max(10_000).optional(),
	email: z.string().email(),
	page: z.string().max(2000).optional(),
	metadata: z.record(z.string(), z.any()).optional()
});

export async function POST(event: RequestEvent) {
	const over = await limited(event, 'WRITE_LIMIT');
	if (over) return over;
	const body = await event.request.json().catch(() => null);

	const validation = feedbackSchema.safeParse(body);
	if (!validation.success) {
		return Response.json(
			{ error: 'Invalid input', details: validation.error.flatten() },
			{ status: 400 }
		);
	}

	const { message, email, page, metadata } = validation.data;
	const origin = event.request.headers.get('origin');

	// Insert feedback
	await feedbackDb.insert(feedback).values({
		userId: event.locals.user?.id,
		projectId: config.feedbackProjectId,
		message,
		email,
		page,
		userAgent: event.request.headers.get('user-agent'),
		ipAddress: event.getClientAddress(),
		metadata
	});

	const headers: Record<string, string> = {};
	if (origin) {
		headers['Access-Control-Allow-Origin'] = origin;
	}

	return Response.json(
		{ success: true },
		{
			headers
		}
	);
}

export async function OPTIONS() {
	return new Response(null, {
		headers: {
			'Access-Control-Allow-Origin': '*',
			'Access-Control-Allow-Methods': 'POST, OPTIONS',
			'Access-Control-Allow-Headers': 'Content-Type'
		}
	});
}

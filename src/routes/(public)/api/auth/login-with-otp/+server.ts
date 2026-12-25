import { type RequestEvent } from '@sveltejs/kit';
import { OtpRefusedError, validateOtp } from '#lib/server/otp.js';
import { limited } from '#lib/server/limit.js';
import { db } from '#lib/server/db/index.js';
import * as table from '#lib/server/db/schema.js';
import { eq } from 'drizzle-orm';
import { createSession, setSessionTokenCookie } from '#lib/server/auth.js';

export async function POST(event: RequestEvent) {
	const over = await limited(event, 'LOGIN_LIMIT');
	if (over) return over;
	const { email, otp } = (await event.request.json().catch(() => null)) ?? {};

	try {
		const user = await validateOtp(otp, email);
		if (!user) {
			return Response.json({ success: false, errorMessage: 'Invalid OTP' });
		}

		// reset all otp
		await db
			.update(table.user)
			.set({ otp: null, otpExpiry: null, otpAttempts: 0 })
			.where(eq(table.user.id, user.id));

		// TODO: if is a new month for tier user, reset AI chat credit

		const session = await createSession(user.id, event.url.host);
		setSessionTokenCookie(event, session.id, session.expiresAt);

		return Response.json({ success: true });
	} catch (error) {
		if (error instanceof OtpRefusedError)
			return Response.json({ success: false, errorMessage: error.message });
		console.error('Login with a code failed:', error instanceof Error ? error.name : 'unknown');
		return Response.json(
			{ success: false, errorMessage: 'Something went wrong. Try again.' },
			{ status: 500 }
		);
	}
}

import dayjs from 'dayjs';
import { db } from './db';
import * as table from './db/schema';
import { eq, sql } from 'drizzle-orm';
import { dev } from '$app/env';
import { serverConfig } from './config';

function generateRandomNumber(): string {
	// A cryptographic random number, never Math.random.
	const [n] = crypto.getRandomValues(new Uint32Array(1));
	return String(100000 + (n % 900000));
}

/** Wrong guesses allowed per code; after that only a new code works. */
export const OTP_MAX_ATTEMPTS = 5;
/** How soon the same address may ask for another code. */
export const OTP_RESEND_SECONDS = 60;

export class OtpTooSoonError extends Error {}

export const generateOTP = async (email: string) => {
	const updateObj = {
		otp: dev && email === 'l@sshawn.com' ? '888888' : generateRandomNumber(),
		otpExpiry: dayjs().add(serverConfig.otp.expirationMinutes, 'minute').toDate(),
		otpAttempts: 0
	};

	const existingUser = await db.select().from(table.user).where(eq(table.user.email, email));
	// One code a minute per address, so nobody can flood an inbox or cycle
	// through fresh codes to get more guesses.
	const lastExpiry = existingUser?.[0]?.otpExpiry?.getTime();
	const issuedAt = lastExpiry ? lastExpiry - serverConfig.otp.expirationMinutes * 60_000 : 0;
	if (issuedAt && Date.now() - issuedAt < OTP_RESEND_SECONDS * 1000) {
		throw new OtpTooSoonError('Wait a minute before asking for another code.');
	}
	if (existingUser?.length) {
		await db.update(table.user).set(updateObj).where(eq(table.user.email, email));
	} else {
		await db.insert(table.user).values({ email, ...updateObj });
	}

	return updateObj;
};

export const validateOtp = async (otp: string, email: string) => {
	const user = (
		await db
			.select({
				id: table.user.id,
				otp: table.user.otp,
				otpExpiry: table.user.otpExpiry,
				email: table.user.email,
				otpAttempts: table.user.otpAttempts
			})
			.from(table.user)
			.where(eq(table.user.email, email))
	)[0];

	if (!user) throw new Error('User not found');

	// Check the limit before the code, and count every wrong guess, so a code
	// can't be found by trying all 900,000 of them.
	if ((user.otpAttempts ?? 0) >= OTP_MAX_ATTEMPTS)
		throw new Error('Too many attempts. Ask for a new code.');
	if (!user.otpExpiry || user.otpExpiry.getTime() < Date.now()) throw new Error('OTP expired');
	if (!user.otp || typeof otp !== 'string' || !timingSafeEqual(user.otp, otp)) {
		await db
			.update(table.user)
			.set({ otpAttempts: sql`coalesce(${table.user.otpAttempts}, 0) + 1` })
			.where(eq(table.user.id, user.id));
		throw new Error('Invalid OTP');
	}

	return user;
};

function timingSafeEqual(a: string, b: string): boolean {
	if (a.length !== b.length) return false;
	let diff = 0;
	for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
	return diff === 0;
}

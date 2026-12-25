import { createHash } from 'node:crypto';
import dayjs from 'dayjs';
import { db } from './db';
import * as table from './db/schema';
import { and, eq, lt, sql } from 'drizzle-orm';
import { dev } from '$app/env';
import { serverConfig } from './config';

function generateRandomNumber(): string {
	// A cryptographic random number, never Math.random.
	const [n] = crypto.getRandomValues(new Uint32Array(1));
	return String(100000 + (n % 900000));
}

/**
 * What the database keeps instead of the code, so a copy of it holds no working
 * code. Six digits are quick to guess from a hash; the short expiry covers that.
 */
const otpHash = (email: string, otp: string) =>
	createHash('sha256').update(`otp:${email}:${otp}`).digest('hex');

/** Wrong guesses allowed per code; after that only a new code works. */
export const OTP_MAX_ATTEMPTS = 5;
/** How soon the same address may ask for another code. */
export const OTP_RESEND_SECONDS = 60;

export class OtpTooSoonError extends Error {}

export const generateOTP = async (email: string) => {
	const otp = dev && email === 'l@sshawn.com' ? '888888' : generateRandomNumber();
	const updateObj = {
		otp: otpHash(email, otp),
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

	return { ...updateObj, otp };
};

/** One message for a wrong code, an unknown address and an old code, so a guess says nothing about who has an account. */
export class OtpRefusedError extends Error {}
const REFUSED = 'That code is wrong or has expired. Ask for a new one if it keeps failing.';

export const validateOtp = async (otp: unknown, email: unknown) => {
	if (typeof otp !== 'string' || typeof email !== 'string') throw new OtpRefusedError(REFUSED);

	// Count the try and read the code in one statement: guesses sent at the same
	// moment each use one up, so they can't all slip past the limit together.
	const tries = sql<number>`coalesce(${table.user.otpAttempts}, 0)`;
	const [user] = await db
		.update(table.user)
		.set({ otpAttempts: sql`${tries} + 1` })
		.where(and(eq(table.user.email, email), lt(tries, OTP_MAX_ATTEMPTS)))
		.returning({
			id: table.user.id,
			otp: table.user.otp,
			otpExpiry: table.user.otpExpiry,
			email: table.user.email
		});
	if (
		!user?.otp ||
		!user.otpExpiry ||
		user.otpExpiry.getTime() < Date.now() ||
		!timingSafeEqual(user.otp, otpHash(user.email, otp))
	)
		throw new OtpRefusedError(REFUSED);

	return user;
};

function timingSafeEqual(a: string, b: string): boolean {
	if (a.length !== b.length) return false;
	let diff = 0;
	for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
	return diff === 0;
}

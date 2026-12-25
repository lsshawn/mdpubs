import { limited } from '#lib/server/limit.js';
import { type RequestEvent } from '@sveltejs/kit';
import { generateOTP, OtpTooSoonError } from '#lib/server/otp.js';
import { sendEmail } from '#lib/server/email.js';
import { config } from '#lib/config.js';
import { serverConfig } from '#lib/server/config.js';
import { dev } from '$app/env';

const testEmails = ['l@sshawn.com'];

export async function POST(event: RequestEvent) {
	const over = await limited(event, 'LOGIN_LIMIT');
	if (over) return over;
	const title = config.name;
	const { email } = (await event.request.json().catch(() => null)) ?? {};
	const otpConfig = serverConfig.otp;

	if (
		typeof email !== 'string' ||
		!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
		email.length > 254
	) {
		return Response.json({ success: false, errorMessage: 'Enter a valid email.' }, { status: 400 });
	}
	let otpObj: Awaited<ReturnType<typeof generateOTP>>;
	try {
		otpObj = await generateOTP(email);
	} catch (e) {
		if (e instanceof OtpTooSoonError)
			return Response.json({ success: false, errorMessage: e.message }, { status: 429 });
		throw e;
	}
	// don't send email to test emails
	if (dev && testEmails.includes(email)) {
		return Response.json({ success: true });
	}

	const subject = `Your ${config.name} Login OTP is ${otpObj.otp}`;

	const text = `<html>
        <body style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
          <div style="text-align: center; margin-bottom: 30px;">
            <h1 style="color: #333; margin-bottom: 10px;">${title}</h1>
            <p style="color: #666; margin: 0;">Login</p>
          </div>
          
          <div style="background-color: #f8f9fa; padding: 30px; border-radius: 8px; text-align: center; margin-bottom: 30px;">
            <h2 style="color: #333; margin-bottom: 15px;">Your One-Time Password</h2>
            <div style="background-color: #007bff; color: white; font-size: 32px; font-weight: bold; padding: 20px; border-radius: 8px; letter-spacing: 4px; margin: 20px 0;">
              ${otpObj.otp}
            </div>
            <p style="color: #666; margin: 0;">Enter this code to log in to your ${title} account</p>
          </div>
          
          <div style="color: #666; font-size: 14px; line-height: 1.5;">
            <p><strong>Important:</strong></p>
            <ul style="margin: 10px 0; padding-left: 20px;">
              <li>This code will expire in <strong>${otpConfig.expirationMinutes} minutes</strong></li>
              <li>Use this code only on the ${title} website</li>
              <li>If you didn't request this code, please ignore this email</li>
            </ul>
          </div>
          
          <div style="border-top: 1px solid #eee; padding-top: 20px; margin-top: 30px; text-align: center; color: #999; font-size: 12px;">
            <p>This is an automated message from ${title}. Please do not reply to this email.</p>
          </div>
        </body>
      </html>`;

	try {
		await sendEmail(email, subject, text, true);
		return Response.json({ success: true });
	} catch (err) {
		console.error('Failed to send OTP email', err);
		return Response.json({ success: false }, { status: 502 });
	}
}

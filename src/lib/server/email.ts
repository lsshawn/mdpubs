import { serverConfig } from '#lib/server/config.js';
import { env } from 'cloudflare:workers';

/**
 * Send a transactional email via the Cloudflare Email Sending binding.
 *
 * The `EMAIL` binding comes from `cloudflare:workers`. The `from` address
 * must use a domain onboarded to Email Sending (see wrangler.jsonc).
 *
 * On success the binding resolves; on failure it throws an Error with a `.code`
 * (e.g. E_SENDER_NOT_VERIFIED). Returns true when the send was accepted.
 */
export async function sendEmail(
	to: string,
	subject: string,
	body: string,
	isHtml = false
): Promise<boolean> {
	return sendMail({ to, subject, ...(isHtml ? { html: body } : { text: body }) });
}

export type MailInput = {
	to: string;
	subject: string;
	text?: string;
	html?: string;
	/** Display name beside the address. The address itself is always ours. */
	fromName?: string;
	/** Where a reply goes, when it should not be to the From address. */
	replyTo?: string;
	headers?: Record<string, string>;
};

/** sendEmail with a display name, both bodies and extra headers. */
export async function sendMail(m: MailInput): Promise<boolean> {
	const email = env.EMAIL;
	if (!email) {
		throw new Error('EMAIL binding is not configured (wrangler.jsonc send_email)');
	}
	await email.send({
		from: { email: serverConfig.email.from, name: m.fromName || serverConfig.email.fromName },
		to: m.to,
		subject: m.subject,
		...(m.text ? { text: m.text } : {}),
		...(m.html ? { html: m.html } : {}),
		...(m.replyTo ? { replyTo: m.replyTo } : {}),
		...(m.headers ? { headers: m.headers } : {})
	});
	return true;
}

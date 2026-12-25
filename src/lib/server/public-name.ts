/**
 * What other people see for an account. Many accounts have no name (an email code
 * is enough to log in), and part of an email address is still part of an email
 * address, so those get a number that stays the same for that person.
 */
import { sha256Hex } from '#lib/server/tokens.js';

type Account = { id: string; name?: string | null; username?: string | null };

export function publicName(u: Account): string {
	const n = parseInt(sha256Hex(`name:${u.id}`).slice(0, 8), 16);
	return u.name || u.username || `Reader ${1000 + (n % 9000)}`;
}

/** A name saved with a comment. Older ones may be the first part of the writer's email. */
export function savedName(saved: string, account: (Account & { email: string }) | null): string {
	return account && saved === account.email.split('@')[0] ? publicName(account) : saved;
}

/**
 * Make the local databases `pnpm dev` uses: the current Drizzle schema, one paid
 * user and one note. Never opens a real database.
 *
 *   pnpm db:dev            make them if they don't exist (pnpm dev does this too)
 *   pnpm db:dev --reset    start again from empty, after a schema change say
 *
 * Log in as dev@example.test with the code 888888 (dev only, see otp.ts).
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname } from 'node:path';
import { createClient } from '@libsql/client';

/** Refuse anything that isn't a file in .dev/, so a production URL can't reach this script. */
function localUrl(name: string, fallback: string): string {
	const url = process.env[name] || fallback;
	if (!url.startsWith('file:.dev/')) {
		console.error(`${name} must start with file:.dev/, or not be set.`);
		process.exit(1);
	}
	return url;
}

const main = localUrl('DATABASE_URL', 'file:.dev/main.db');
const feedback = localUrl('FEEDBACK_DATABASE_URL', 'file:.dev/feedback.db');

/** True when the file was made now. */
async function make(url: string, config: string): Promise<boolean> {
	const file = url.slice('file:'.length);
	if (process.argv.includes('--reset')) {
		for (const suffix of ['', '-wal', '-shm']) rmSync(file + suffix, { force: true });
	}
	if (existsSync(file)) {
		console.log(`${file} is already there`);
		return false;
	}
	mkdirSync(dirname(file), { recursive: true });
	// `export` prints the schema as SQL; it does not connect to a database.
	const schema = execFileSync(
		'node_modules/.bin/drizzle-kit',
		['export', '--sql', `--config=${config}`],
		{
			// drizzle-kit reads .env by itself; these win, so it never sees production.
			env: { ...process.env, DATABASE_URL: main, FEEDBACK_DATABASE_URL: feedback },
			encoding: 'utf8',
			stdio: ['ignore', 'pipe', 'inherit']
		}
	);
	const db = createClient({ url });
	await db.execute('PRAGMA journal_mode = WAL');
	await db.executeMultiple(schema);
	db.close();
	console.log(`made ${file}`);
	return true;
}

if (await make(main, 'drizzle.config.ts')) {
	const now = Math.floor(Date.now() / 1000);
	const db = createClient({ url: main });
	await db.execute({
		sql: `insert into users (id, email, name, plan, is_verified, created_at) values ('dev', 'dev@example.test', 'Dev', 'paid', 1, ?)`,
		args: [now]
	});
	await db.execute({
		sql: `insert into notes (public_id, user_id, title, content, file_extension, version, created_at, updated_at, tags, is_private)
		      values ('dev-note', 'dev', 'Hello', ?, 'md', 1, ?, ?, '[]', 0)`,
		args: ['# Hello\n\nThis note is in the local database.\n', now, now]
	});
	db.close();
}
await make(feedback, 'drizzle.feedback.config.ts');

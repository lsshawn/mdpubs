import { dev } from '$app/env';
import { getRequestEvent } from '$app/server';
import { drizzle } from 'drizzle-orm/libsql';
import { createClient } from '@libsql/client';
import * as schema from './schema';
import * as feedbackSchema from './feedback.schema';

import {
	DATABASE_URL,
	DATABASE_AUTH_TOKEN,
	FEEDBACK_DATABASE_URL,
	FEEDBACK_DATABASE_AUTH_TOKEN
} from '$app/env/private';

// The DB clients are created LAZILY, on first access — not at module load.
// SvelteKit's postbuild `analyse` step imports every server module in the build
// container (which has no DATABASE_URL), so any top-level env read / client
// creation would throw and fail the build. Deferring to first use means the
// connection is only established at request time, where the Worker env has the
// vars. `db` / `feedbackDb` remain importable values via getters.

type DB = ReturnType<typeof drizzle<typeof schema>>;
type FeedbackDB = ReturnType<typeof drizzle<typeof feedbackSchema>>;

// One client PER REQUEST, not one per isolate. A Worker must not share I/O
// between requests: @libsql/client queues queries through a shared limiter, so a
// query from one request could wait on a promise or fetch owned by another (or by
// one already cancelled) and never settle. That hung random page loads for
// 25s+ (524s on custom domains) while CPU stayed near zero. A libsql HTTP client
// holds no connection, so making one per request is cheap.
const perRequest = new WeakMap<object, DB>();
let _db: DB | undefined;
let _feedbackDb: FeedbackDB | undefined;

/** Logs database calls slower than 3s, so a stall shows in `wrangler tail`. */
async function timedFetch(input: Request | string | URL, init?: RequestInit): Promise<Response> {
	const started = Date.now();
	const slow = setTimeout(() => console.warn('[db] still waiting after 3s'), 3000);
	try {
		const res = await fetch(input, init);
		const ms = Date.now() - started;
		if (ms > 3000) console.warn(`[db] slow: ${ms}ms status ${res.status}`);
		return res;
	} catch (error) {
		console.warn(`[db] failed after ${Date.now() - started}ms:`, error);
		throw error;
	} finally {
		clearTimeout(slow);
	}
}

function makeDb(): DB {
	if (!DATABASE_URL) throw new Error('DATABASE_URL is not set');
	if (!dev && !DATABASE_AUTH_TOKEN) throw new Error('DATABASE_AUTH_TOKEN is not set');
	return drizzle(
		createClient({ url: DATABASE_URL, authToken: DATABASE_AUTH_TOKEN, fetch: timedFetch }),
		{ schema }
	);
}

function currentEvent(): object | null {
	try {
		return getRequestEvent();
	} catch {
		return null;
	}
}

function getDb(): DB {
	const event = currentEvent();
	if (!event) return (_db ??= makeDb());
	let client = perRequest.get(event);
	if (!client) {
		client = makeDb();
		perRequest.set(event, client);
	}
	return client;
}

function getFeedbackDb(): FeedbackDB {
	if (!_feedbackDb) {
		if (!FEEDBACK_DATABASE_URL) throw new Error('FEEDBACK_DATABASE_URL is not set');
		if (!dev && !FEEDBACK_DATABASE_AUTH_TOKEN)
			throw new Error('FEEDBACK_DATABASE_AUTH_TOKEN is not set');

		_feedbackDb = drizzle(
			createClient({
				url: FEEDBACK_DATABASE_URL,
				authToken: FEEDBACK_DATABASE_AUTH_TOKEN
			}),
			{ schema: feedbackSchema }
		);
	}
	return _feedbackDb;
}

// Exported as proxies so existing `import { db }` / `db.select(...)` call sites
// work unchanged, but the client is only built on first property access. Methods
// are bound to the real instance so Drizzle's internal `this` is preserved.
function lazyProxy<T extends object>(resolve: () => T): T {
	return new Proxy({} as T, {
		get(_t, prop) {
			const target = resolve() as Record<string | symbol, unknown>;
			const value = target[prop];
			return typeof value === 'function' ? value.bind(target) : value;
		}
	});
}

export const db: DB = lazyProxy(getDb);
export const feedbackDb: FeedbackDB = lazyProxy(getFeedbackDb);

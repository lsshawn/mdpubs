/**
 * /api/webhooks — your personal webhooks: GET lists them, POST adds one.
 * They hear your notes that are not filed under a company; a company's notes go
 * to its own hooks (/api/orgs/[slug]/webhooks).
 *
 * POST { url, events?: string[], tag?: string }. No events means all of them;
 * a tag narrows it to notes with that tag. Returns the hook with its `secret`,
 * shown this once: the receiver checks `x-mdpubs-signature` with it
 * (src/lib/helpers/webhook.ts says how).
 */
import { handlers, personal } from './shared.js';

const h = handlers(personal);
export const GET = h.list;
export const POST = h.add;

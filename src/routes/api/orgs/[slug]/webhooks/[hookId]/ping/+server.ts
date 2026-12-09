/** POST /api/orgs/[slug]/webhooks/[hookId]/ping — send the hook a `ping` now and return the answer. */
import { company, handlers } from '../../../../../webhooks/shared.js';

export const POST = handlers(company).ping;

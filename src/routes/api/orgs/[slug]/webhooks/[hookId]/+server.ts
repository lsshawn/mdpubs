/** DELETE /api/orgs/[slug]/webhooks/[hookId] — remove one of the company's webhooks. */
import { company, handlers } from '../../../../webhooks/shared.js';

export const DELETE = handlers(company).remove;

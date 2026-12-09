/**
 * /api/orgs/[slug]/webhooks — a company's webhooks: GET lists them, POST adds
 * one. They hear every note filed under the company (`mdpubs-company: <slug>`),
 * whoever published it. For the company's owners and admins, and for a key
 * limited to this company. Body and answer as /api/webhooks.
 */
import { company, handlers } from '../../../webhooks/shared.js';

const h = handlers(company);
export const GET = h.list;
export const POST = h.add;

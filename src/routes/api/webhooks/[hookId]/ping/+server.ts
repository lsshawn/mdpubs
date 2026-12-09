/** POST /api/webhooks/[hookId]/ping — send the hook a `ping` now and return what its receiver answered. */
import { handlers, personal } from '../../shared.js';

export const POST = handlers(personal).ping;

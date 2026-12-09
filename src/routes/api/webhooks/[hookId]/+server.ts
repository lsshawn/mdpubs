/** DELETE /api/webhooks/[hookId] — remove one of your personal webhooks. */
import { handlers, personal } from '../shared.js';

export const DELETE = handlers(personal).remove;

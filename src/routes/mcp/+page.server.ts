import { tools } from '#lib/server/mcp/tools.js';
import { SITE } from '#lib/server/pseo.js';
import type { PageServerLoad } from './$types';

/**
 * The human half of /mcp. The same URL is the MCP transport for a client that
 * POSTs JSON (see +server.ts); a browser or crawler sending `accept: text/html`
 * gets this page instead, because SvelteKit renders the page when the endpoint
 * exports no handler for the method (runtime/server/respond.js).
 *
 * It exists because every MCP directory listing, the /llms.txt connect line and
 * the guides all point at https://mdpubs.com/mcp. Before this, that URL answered
 * 405 Method Not Allowed to anyone who opened it.
 *
 * The tool list is read from the server's own definitions, so a tool added or
 * renamed in tools.ts can't leave this page describing something that is gone.
 */
/**
 * publish_document's description carries the whole writing guide for the model,
 * so take the first sentence only: the page wants one readable line per tool.
 */
const firstSentence = (s: string) => (s.split('\n')[0].match(/^.*?\.(?=\s|$)/)?.[0] ?? s).trim();

export const load: PageServerLoad = async () => ({
	canonical: `${SITE}/mcp`,
	tools: tools.map((t) => ({
		name: t.name,
		title: t.title,
		description: firstSentence(t.description)
	}))
});

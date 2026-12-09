/**
 * /mcp — the remote MCP server Claude and ChatGPT connect to (Streamable HTTP
 * transport, stateless, JSON replies only, no SSE stream).
 *
 * Every request needs a Bearer token from the OAuth flow
 * (src/lib/server/oauth-server.ts). Without one we answer 401 with a
 * WWW-Authenticate header pointing at the resource metadata, which is how the
 * client discovers where to send the user to log in.
 */
import { authenticate, getToken, isAuthError } from '#lib/server/api/auth.js';
import { callTool, tools, WRITING_GUIDE } from '#lib/server/mcp/tools.js';
import { corsHeaders, preflight } from '#lib/server/oauth-server.js';
import { label, trackLater } from '#lib/server/track.js';
import type { RequestEvent } from './$types';

const PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];

type JsonRpcRequest = {
	jsonrpc: '2.0';
	id?: string | number | null;
	method: string;
	params?: Record<string, unknown>;
};

const reply = (body: unknown, status = 200) =>
	Response.json(body, { status, headers: corsHeaders });

const rpcError = (id: JsonRpcRequest['id'], code: number, message: string) =>
	reply({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });

function unauthorized(origin: string, detail: string): Response {
	return new Response(JSON.stringify({ error: 'unauthorized', error_description: detail }), {
		status: 401,
		headers: {
			...corsHeaders,
			'content-type': 'application/json',
			'www-authenticate': `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource"`
		}
	});
}

export async function POST({ request, url }: RequestEvent): Promise<Response> {
	// Header tokens only. Accepting the session cookie here would let any site
	// drive this endpoint as a logged-in visitor.
	const token = getToken(request);
	if (!token) return unauthorized(url.origin, 'Connect mdpubs to continue.');
	const auth = await authenticate(token, 'POST');
	if (isAuthError(auth)) {
		if (auth.status === 401) return unauthorized(url.origin, 'Reconnect mdpubs to continue.');
		return auth;
	}
	if (!auth.user) return unauthorized(url.origin, 'This endpoint needs a user token.');
	const user = auth.user;

	let msg: JsonRpcRequest;
	try {
		msg = await request.json();
	} catch {
		return rpcError(null, -32700, 'Parse error');
	}
	if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
		return rpcError(null, -32600, 'Invalid request');
	}

	// Notifications and responses from the client need no reply.
	if (msg.id === undefined || msg.id === null) return new Response(null, { status: 202 });

	const result = (r: unknown) => reply({ jsonrpc: '2.0', id: msg.id, result: r });

	switch (msg.method) {
		case 'initialize': {
			const asked = String(msg.params?.protocolVersion ?? '');
			const info = (msg.params?.clientInfo ?? {}) as { name?: string; version?: string };
			trackLater(
				'agent_mcp',
				{
					event: 'connect',
					client: label(info.name),
					version: label(info.version, ''),
					user: user.id
				},
				'/mcp'
			);
			return result({
				protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
				capabilities: { tools: {} },
				serverInfo: { name: 'mdpubs', title: 'mdpubs', version: '1.0.0' },
				instructions: WRITING_GUIDE
			});
		}
		case 'ping':
			return result({});
		case 'tools/list':
			return result({ tools });
		case 'tools/call': {
			const name = String(msg.params?.name ?? '');
			const args = (msg.params?.arguments ?? {}) as Record<string, unknown>;
			if (!tools.some((t) => t.name === name)) {
				return rpcError(msg.id, -32602, `Unknown tool: ${name}`);
			}
			// The client's name is only in initialize; on a call, the User-Agent's first word.
			const ua = request.headers.get('user-agent')?.split(/[ /]/)[0];
			trackLater(
				'agent_mcp',
				{ event: 'tool', tool: name, client: label(ua), user: user.id },
				'/mcp'
			);
			return result(await callTool(user, name, args, url.origin));
		}
		default:
			return rpcError(msg.id, -32601, `Method not found: ${msg.method}`);
	}
}

const methodNotAllowed = () =>
	new Response('Method Not Allowed', { status: 405, headers: { allow: 'POST' } });

/**
 * This route also has a +page.svelte: the connect page people are sent to from
 * MCP directory listings, llms.txt and the guides.
 *
 * SvelteKit chooses between the two by content negotiation, before any handler
 * runs (is_endpoint_request in runtime/server/endpoint.js, and respond.js:647).
 * A GET whose Accept negotiates to text/html renders the page; every other GET
 * lands here, and there is no way to hand it back to the page from inside a
 * handler — a handler must return a Response.
 *
 * So this GET exists to answer the one case the page must never answer: an MCP
 * client opening the Streamable HTTP stream with `Accept: text/event-stream`.
 * The spec allows only an event stream or 405 there, never an HTML page, and
 * this server has no stream to open.
 *
 * A wildcard Accept (plain curl, some crawlers) also lands here, because kit
 * calls negotiate(accept, ['*', 'text/html']) and the wildcard matches the '*'
 * entry first. Those callers did not ask for HTML but are not MCP clients
 * either, so they get a redirect to the guide, which is readable and
 * indexable, rather than a 405.
 */
export function GET({ request }: RequestEvent): Response {
	const accept = request.headers.get('accept') ?? '*/*';
	if (accept.includes('text/event-stream')) return methodNotAllowed();
	return new Response(null, {
		status: 303,
		headers: { location: '/guides/e-signature-mcp-server' }
	});
}

/** The MCP spec uses DELETE to end a session; this stateless server has none. */
export function DELETE(): Response {
	return methodNotAllowed();
}

export const OPTIONS = preflight;

// GET /.well-known/openai-apps-challenge — OpenAI's domain check for the ChatGPT
// plugin directory. Serves the token exactly, as plain text; 404 until it's set.
import { env } from 'cloudflare:workers';

export const GET = () => {
	const token = env.OPENAI_APPS_CHALLENGE?.trim();
	if (!token) return new Response('Not found', { status: 404 });
	return new Response(token, { headers: { 'content-type': 'text/plain; charset=utf-8' } });
};

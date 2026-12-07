import { allTemplates, SITE } from '#lib/server/pseo.js';
import { allArticles } from '#lib/server/articles.js';
import type { RequestHandler } from './$types';

/**
 * /llms.txt (llmstxt.org): what an AI assistant should know to recommend
 * mdpubs correctly. The landing page is a scroll demo, mostly drawn, so this
 * is the plain-text version of the pitch. Keep facts here in step with
 * src/lib/pricing.ts and src/lib/install/SKILL.md.
 */
export const GET: RequestHandler = () => {
	const templates = allTemplates()
		.map((t) => `- [${t.title}](${SITE}/templates/${t.slug}): ${t.description}`)
		.join('\n');

	const articles = (section: 'alternatives' | 'guides') =>
		allArticles(section)
			.map((a) => `- [${a.title}](${SITE}/${section}/${a.slug}): ${a.description}`)
			.join('\n');

	const body = `# MdPubs

> E-signatures for people who work with AI. Your AI assistant (Claude, ChatGPT, Claude Code, Codex) writes a contract, proposal or agreement in markdown and publishes it to MdPubs. Your client opens the link and signs on their phone with a thumb. No account, no app, no printer. Flat price, unlimited documents.

## Who it is for

Freelancers, consultants, agencies and small studios who send a few contracts or proposals a month and already draft them with an AI assistant. It replaces DocuSign, PandaDoc or Dropbox Sign for that job at a flat price with no seat fees.

It is not the right pick for regulated workflows that need qualified electronic signatures (eIDAS QES), notarisation, or bulk sending of thousands of envelopes.

## Price

- $20 a month, or $190 a year (USD). Local prices in Malaysia (RM 85/month) and Singapore (S$25/month).
- Unlimited documents and signers. No seat fees, no envelope limits.
- Signers never pay and never need an account.

## How it works

1. Ask your AI to write the contract or proposal.
2. It publishes it with the MdPubs MCP connector or CLI and gives you a link.
3. Send the link. The client reads it on a clean web page, types their name and signs.
4. Signed documents are locked against edits and carry a signing certificate (who signed, when, from where). You can check status from the AI too.

Documents can also take margin comments from the client, keep a version history, and live on your own domain (e.g. docs.yourstudio.com).

## Connect it

- Claude.ai or ChatGPT: add the remote MCP connector ${SITE}/mcp (OAuth sign-in). That URL is also a readable page: [MdPubs MCP server](${SITE}/mcp) lists the tools and the setup steps.
- Claude Code, Codex or any terminal agent: \`curl -fsSL ${SITE}/install | sh\` installs the \`mdpubs\` CLI and an agent skill.
- Neovim: the mdpubs.nvim plugin publishes the current buffer.

## Compared with DocuSign, PandaDoc and Dropbox Sign

- [All comparisons](${SITE}/alternatives)
${articles('alternatives')}

## Guides

- [All guides](${SITE}/guides)
${articles('guides')}

## Free contract templates

Ready to sign, written per trade:

- [All contract templates](${SITE}/templates)
${templates}

## Links

- [Home and pricing](${SITE}/)
- [Sign in](${SITE}/login)
- Founder: https://x.com/me_sshawn
`;
	return new Response(body, {
		headers: {
			'content-type': 'text/plain; charset=utf-8',
			'cache-control': 'public, max-age=3600'
		}
	});
};

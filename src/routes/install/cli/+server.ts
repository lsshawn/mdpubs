// GET /install/cli — the `mdpubs` CLI the installer (and `mdpubs update`) downloads.
// ?agent=claude-code&via=plugin&kind=install|update count installs per agent in Umami.
import script from '#lib/install/mdpubs.sh?raw';
import { label, trackLater } from '#lib/server/track.js';
import { serveInstallFile } from '../serve';
import type { RequestEvent } from './$types';

export const GET = ({ url }: RequestEvent) => {
	const q = url.searchParams;
	if (q.has('agent')) {
		trackLater(
			'agent_install',
			{
				agent: label(q.get('agent')),
				via: label(q.get('via'), 'direct'),
				kind: label(q.get('kind'), 'install')
			},
			'/install'
		);
	}
	return serveInstallFile(script, url.origin, 'text/x-shellscript');
};

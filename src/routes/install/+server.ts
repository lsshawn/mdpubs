// GET /install — `curl -fsSL https://mdpubs.com/install | sh`
// ?via=plugin (or any label) says where the person came from; it rides into
// the installer, and from there into /install/cli's agent_install event.
import script from '#lib/install/install.sh?raw';
import { serveInstallFile } from './serve';
import type { RequestEvent } from './$types';

export const GET = ({ url }: RequestEvent) =>
	serveInstallFile(
		script,
		url.origin,
		'text/x-shellscript',
		url.searchParams.get('via') ?? 'direct'
	);

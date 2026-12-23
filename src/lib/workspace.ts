/**
 * Which workspace (Personal or a company) the dashboard is showing, and where a
 * workspace switch should land.
 *
 * The workspace normally comes from `?org=<slug>`. Company pages under
 * `/orgs/<id>` name their company in the path instead, so those count too:
 * before, the sidebar on /orgs/<id>/members read no `?org=` and fell back to
 * Personal, hiding the company's own nav while you were on its page.
 */

export type WorkspaceOrg = { id: string; slug: string; name: string; role: string };

const ORG_PATH = /^\/orgs\/([^/]+)(\/.*)?$/;
const NOTE_PATH = /^\/notes\/[^/]+/;

/** Enough of a URL: SvelteKit's `page.url` has read-only search params. */
type UrlLike = {
	href: string;
	pathname: string;
	searchParams: { get(name: string): string | null };
};

export function activeOrgFor<T extends WorkspaceOrg>(url: UrlLike, orgs: T[]): T | null {
	const slug = url.searchParams.get('org');
	if (slug) return orgs.find((o) => o.slug === slug) ?? null;
	const id = url.pathname.match(ORG_PATH)?.[1];
	return id ? (orgs.find((o) => o.id === id) ?? null) : null;
}

/** `path` with the workspace carried along, so following a link never resets it. */
export function withOrg(path: string, org: Pick<WorkspaceOrg, 'slug'> | null | undefined): string {
	if (!org) return path;
	return `${path}${path.includes('?') ? '&' : '?'}org=${encodeURIComponent(org.slug)}`;
}

/**
 * The URL to go to when the user picks `org` (null = Personal) in the switcher.
 *
 * - On a company page, the same page of the new company. Personal has no such
 *   page, so it goes to the notes list.
 * - On a single note, the notes list: the note belongs to the old workspace.
 * - Anywhere else, the same page with `?org=` swapped.
 *
 * `page` is always dropped: page 3 of one workspace means nothing in another.
 */
export function workspaceUrl(current: UrlLike, org: Pick<WorkspaceOrg, 'id' | 'slug'> | null): URL {
	const url = new URL(current.href);
	url.searchParams.delete('page');

	const orgPage = url.pathname.match(ORG_PATH);
	if (orgPage) {
		if (!org) {
			url.pathname = '/notes';
			url.search = '';
		} else {
			url.pathname = `/orgs/${org.id}${orgPage[2] ?? ''}`;
		}
	} else if (NOTE_PATH.test(url.pathname)) {
		url.pathname = '/notes';
		url.search = '';
	}

	if (org) url.searchParams.set('org', org.slug);
	else url.searchParams.delete('org');
	return url;
}

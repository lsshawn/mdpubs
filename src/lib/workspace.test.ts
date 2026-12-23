import { test } from 'node:test';
import assert from 'node:assert/strict';
import { activeOrgFor, withOrg, workspaceUrl } from './workspace.ts';

const ACME = { id: 'acme-id', slug: 'acme', name: 'Acme', role: 'owner' };
const BETA = { id: 'beta-id', slug: 'beta', name: 'Beta', role: 'member' };
const at = (path: string) => new URL(`https://mdpubs.test${path}`);
const go = (path: string, org: typeof ACME | null) => {
	const u = workspaceUrl(at(path), org);
	return u.pathname + u.search;
};

test('the active org comes from ?org, then from /orgs/<id>', () => {
	assert.equal(activeOrgFor(at('/notes?org=acme'), [ACME, BETA]), ACME);
	assert.equal(activeOrgFor(at('/orgs/beta-id/members'), [ACME, BETA]), BETA);
	assert.equal(activeOrgFor(at('/notes'), [ACME, BETA]), null);
	// Not a member: Personal, never an error.
	assert.equal(activeOrgFor(at('/notes?org=other'), [ACME]), null);
});

test('links carry the workspace', () => {
	assert.equal(withOrg('/orgs', ACME), '/orgs?org=acme');
	assert.equal(withOrg('/notes?view=trash', ACME), '/notes?view=trash&org=acme');
	assert.equal(withOrg('/account', null), '/account');
});

test('switching on the notes list keeps the search and drops the page', () => {
	assert.equal(go('/notes?q=plan&page=3&sort=title', ACME), '/notes?q=plan&sort=title&org=acme');
	assert.equal(go('/notes?org=acme&page=2', null), '/notes');
});

test('switching on a company page opens the same page of the new company', () => {
	assert.equal(go('/orgs/acme-id/members', BETA), '/orgs/beta-id/members?org=beta');
	assert.equal(go('/orgs/acme-id/blocks?org=acme', BETA), '/orgs/beta-id/blocks?org=beta');
	assert.equal(go('/orgs/acme-id', null), '/notes');
});

test('switching on a single note goes back to the list', () => {
	assert.equal(go('/notes/abc123/edit?mode=edit', ACME), '/notes?org=acme');
});

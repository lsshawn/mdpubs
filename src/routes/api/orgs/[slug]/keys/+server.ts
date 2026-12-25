/**
 * POST /api/orgs/[slug]/keys — make an API key limited to one company.
 *
 * The key belongs to one member and acts as them, but only on notes filed under
 * this company (`mdpubs-company: <slug>`): it lists, reads, writes and embeds
 * those and nothing else of theirs. Each member gets their own key, so a note
 * shows who published it.
 *
 * Any member may make a key for themselves. An owner (for admins and members)
 * or an admin (for members) may make one for someone else by passing `email`. The company pays for it (see isOrgPaid),
 * so the holder needs no plan of their own, and it stops working once they
 * leave the company. The key is shown once, here; it is listed and revoked on
 * the holder's account page like any other.
 *
 * Body: { name?: string, email?: string }   Returns: { key, company, name, email }
 */
import { type RequestEvent } from '@sveltejs/kit';
import { and, eq, isNull } from 'drizzle-orm';
import { requireApiAuth, isAuthError } from '#lib/server/api/auth.js';
import { db } from '#lib/server/db/index.js';
import { organization, user as userTable } from '#lib/server/db/schema.js';
import { canManageOrg, getOrgRole } from '#lib/server/org.js';
import { issueToken } from '#lib/server/tokens.js';

export async function POST(event: RequestEvent): Promise<Response> {
	const auth = await requireApiAuth(event);
	if (isAuthError(auth)) return auth;
	const notFound = () =>
		Response.json({ error: 'Company not found, or you do not manage it.' }, { status: 404 });
	if (!auth.user || auth.isReadOnly) return notFound();

	const slug = (event.params.slug || '').toLowerCase();
	const [org] = await db
		.select({ id: organization.id, slug: organization.slug, name: organization.name })
		.from(organization)
		.where(and(eq(organization.slug, slug), isNull(organization.deletedAt)))
		.limit(1);
	if (!org || !(await getOrgRole(org.id, auth.user.id))) return notFound();

	const input = (await event.request.json().catch(() => null)) as {
		name?: unknown;
		email?: unknown;
	} | null;

	// Whose key: the caller's own, or (managers only) another member's.
	let holder = { id: auth.user.id, email: auth.user.email };
	const email = typeof input?.email === 'string' ? input.email.trim().toLowerCase() : '';
	if (email && email !== auth.user.email.toLowerCase()) {
		if (!(await canManageOrg(org.id, auth.user.id))) {
			return Response.json(
				{ error: 'Only an owner or admin can make a key for someone else.' },
				{ status: 403 }
			);
		}
		const [other] = await db
			.select({ id: userTable.id, email: userTable.email })
			.from(userTable)
			.where(eq(userTable.email, email))
			.limit(1);
		const otherRole = other ? await getOrgRole(org.id, other.id) : null;
		if (!other || !otherRole) {
			return Response.json(
				{ error: `${email} is not a member of ${org.slug}. Invite them first.` },
				{ status: 404 }
			);
		}
		// The key acts as its holder, so only someone above them may make it: an
		// owner for admins and members, an admin for members.
		const rank = { owner: 3, admin: 2, member: 1 } as const;
		const mine = await getOrgRole(org.id, auth.user.id);
		if (!mine || rank[mine] <= rank[otherRole]) {
			return Response.json(
				{ error: 'You can only make a key for someone with a lower role than yours.' },
				{ status: 403 }
			);
		}
		holder = other;
	}

	const name =
		typeof input?.name === 'string' && input.name.trim()
			? input.name.trim().slice(0, 80)
			: `${org.name} key`;
	const key = await issueToken({ userId: holder.id, kind: 'org', name, clientId: org.id });
	return Response.json(
		{ key, company: org.slug, name, email: holder.email },
		{ status: 201, headers: { 'cache-control': 'private, no-store' } }
	);
}

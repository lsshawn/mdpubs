/**
 * Organization ("account") server helpers.
 *
 * An org is the entity behind `mdpubs-company: <slug>` frontmatter. It owns a
 * custom domain (docs.108labs.ai) and a set of notes. These helpers back:
 *   - custom-domain request routing (hooks.server.ts): host -> org
 *   - the org landing page ((public)/o/[org])
 *   - domain-provisioning endpoints (membership/role checks)
 */
import { db } from '#lib/server/db/index.js';
import {
	note as noteTable,
	noteGuest,
	organization,
	orgInvite,
	orgMember,
	user as userTable
} from '#lib/server/db/schema.js';
import { and, eq, isNull, sql } from 'drizzle-orm';
import type { Organization } from '#lib/server/db/schema.js';

export type OrgRole = 'owner' | 'admin' | 'member';

/** Resolve an org by its `mdpubs-company` slug. */
export async function getOrgBySlug(slug: string): Promise<Organization | null> {
	const [org] = await db
		.select()
		.from(organization)
		.where(eq(organization.slug, slug.toLowerCase()))
		.limit(1);
	return org ?? null;
}

/**
 * Resolve an org by an incoming request host (its custom domain).
 *
 * Hot path — called on every request to a custom domain. The lookup is a single
 * indexed row read; callers wrap it in the Cloudflare Cache API (see
 * hooks.server.ts) so a hostname only hits Turso on a cache miss.
 */
export async function getOrgByDomain(host: string): Promise<Organization | null> {
	const domain = host.toLowerCase().split(':')[0]; // strip any :port
	const [org] = await db
		.select()
		.from(organization)
		.where(eq(organization.customDomain, domain))
		.limit(1);
	return org ?? null;
}

/** The caller's role in an org, or null if not a member. */
export async function getOrgRole(orgId: string, userId: string): Promise<OrgRole | null> {
	const [m] = await db
		.select({ role: orgMember.role })
		.from(orgMember)
		.where(and(eq(orgMember.orgId, orgId), eq(orgMember.userId, userId)))
		.limit(1);
	return (m?.role as OrgRole) ?? null;
}

/**
 * True if the user may read this private note: its author, any member of the
 * company it is filed under (private means private to the company), or a guest
 * the author shared this one note with (note_guests, matched by email).
 */
export async function canReadPrivateNote(
	note: { id: number; userId: string | null; orgId: string | null },
	userId?: string | null
): Promise<boolean> {
	if (!userId) return false;
	if (note.userId === userId) return true;
	if (note.orgId && (await getOrgRole(note.orgId, userId)) !== null) return true;
	const [g] = await db
		.select({ id: noteGuest.id })
		.from(noteGuest)
		.innerJoin(userTable, eq(sql`lower(${userTable.email})`, noteGuest.email))
		.where(and(eq(noteGuest.noteId, note.id), eq(userTable.id, userId)))
		.limit(1);
	return !!g;
}

/** True if the user may manage the org's domain/settings (owner or admin). */
export async function canManageOrg(orgId: string, userId: string): Promise<boolean> {
	const role = await getOrgRole(orgId, userId);
	return role === 'owner' || role === 'admin';
}

/**
 * True if the user may clear signatures on a note: its author, or an owner/admin
 * of the org the note was published into. The org half lets a colleague fix a
 * signature placed in the wrong slot when the author is not around.
 */
export async function canReopenSigning(
	note: { userId: string; orgId: string | null },
	userId: string
): Promise<boolean> {
	if (note.userId === userId) return true;
	return !!note.orgId && (await canManageOrg(note.orgId, userId));
}

/** True if the user may moderate a note's comments: the same people who may reopen its signing. */
export const canManageNote = canReopenSigning;

/** Who may edit a note: its author, or any member of its company (as updateNote allows). */
export async function canEditNote(
	note: { userId: string; orgId: string | null },
	userId: string
): Promise<boolean> {
	if (note.userId === userId) return true;
	return !!note.orgId && (await getOrgRole(note.orgId, userId)) !== null;
}

/**
 * Who sees a note's internal sections (src/lib/helpers/internal.ts): the same
 * people who may edit it. Guests, signers and the public don't.
 */
export async function seesInternal(publicId: string, userId: string | null | undefined) {
	if (!userId) return false;
	const [n] = await db
		.select({ userId: noteTable.userId, orgId: noteTable.orgId })
		.from(noteTable)
		.where(and(eq(noteTable.publicId, publicId), isNull(noteTable.deletedAt)))
		.limit(1);
	return !!n && (await canEditNote(n, userId));
}

export type ResolveOrgResult =
	| { ok: true; orgId: string | null } // orgId null = personal note (no org)
	| { ok: false; error: string };

/**
 * Hybrid org resolution for a synced note. Used by the sync path to decide which
 * org a note belongs to. The precedence is:
 *
 *   1. `mdpubs-company` frontmatter (explicit per-file choice), unless it's a
 *      "personal" sentinel ('none' / '' / 'personal') which forces no org.
 *   2. the user's `defaultOrgId` (their API key's default).
 *   3. null — a personal note.
 *
 * Whichever org is chosen, the user MUST be a member of it, or resolution fails.
 * The default is a convenience only; membership is the actual authorization gate,
 * so revoking membership blocks publishing without rotating the key.
 *
 * NOTE: the live sync endpoint is in the mdpubs-api repo; this helper mirrors the
 * logic so both repos share one definition of the rule. `slug` is the raw
 * frontmatter value (may be undefined/null); `defaultOrgId` comes off the user.
 */
export async function resolveNoteOrg(
	slug: string | null | undefined,
	userId: string,
	defaultOrgId: string | null | undefined
): Promise<ResolveOrgResult> {
	const raw = (slug ?? '').trim().toLowerCase();

	// Explicit "no org" sentinels force a personal note even if a default exists.
	const PERSONAL = new Set(['none', 'personal', 'me']);
	if (raw && PERSONAL.has(raw)) return { ok: true, orgId: null };

	if (raw) {
		const org = await getOrgBySlug(raw);
		if (!org) return { ok: false, error: `Unknown account "${slug}".` };
		const role = await getOrgRole(org.id, userId);
		if (!role) return { ok: false, error: `You are not a member of "${org.slug}".` };
		return { ok: true, orgId: org.id };
	}

	// No frontmatter → fall back to the key's default org (if any).
	if (defaultOrgId) {
		// Still verify membership — the default could be stale after a removal.
		const role = await getOrgRole(defaultOrgId, userId);
		if (!role) return { ok: true, orgId: null }; // silently demote to personal
		return { ok: true, orgId: defaultOrgId };
	}

	return { ok: true, orgId: null };
}

// --- Invitations -----------------------------------------------------------

export type InviteRole = 'admin' | 'member';

export type InviteResult = { ok: true; status: 'invited' } | { ok: false; error: string };

/**
 * Invite an email to an org. Nobody is put in a company without saying yes:
 * with or without an account, the person sees the invite when they are logged
 * in ((app)/+layout.svelte) and accepts or declines it there.
 *
 * Re-inviting a pending email is idempotent: it refreshes the role rather than
 * erroring, so fixing a mis-typed role doesn't require a revoke first.
 */
export async function inviteToOrg(
	orgId: string,
	email: string,
	role: InviteRole,
	invitedByUserId: string
): Promise<InviteResult> {
	const normalized = email.trim().toLowerCase();

	const [member] = await db
		.select({ id: orgMember.id })
		.from(orgMember)
		.innerJoin(userTable, eq(userTable.id, orgMember.userId))
		.where(and(eq(orgMember.orgId, orgId), eq(sql`lower(${userTable.email})`, normalized)))
		.limit(1);
	if (member) return { ok: false, error: 'That user is already a member.' };

	// onConflictDoUpdate keeps the (orgId, email) unique index authoritative
	// instead of racing a select+insert.
	await db
		.insert(orgInvite)
		.values({ orgId, email: normalized, role, invitedByUserId })
		.onConflictDoUpdate({
			target: [orgInvite.orgId, orgInvite.email],
			set: { role, invitedByUserId, acceptedAt: null }
		});
	return { ok: true, status: 'invited' };
}

/** Pending (unaccepted) invites for an org, for the members UI. */
export async function listPendingInvites(orgId: string) {
	return db
		.select({
			id: orgInvite.id,
			email: orgInvite.email,
			role: orgInvite.role,
			createdAt: orgInvite.createdAt
		})
		.from(orgInvite)
		.where(and(eq(orgInvite.orgId, orgId), isNull(orgInvite.acceptedAt)));
}

/** Withdraw a pending invite. Accepted invites are audit rows and are left alone. */
export async function revokeInvite(orgId: string, inviteId: string): Promise<void> {
	await db
		.delete(orgInvite)
		.where(
			and(eq(orgInvite.id, inviteId), eq(orgInvite.orgId, orgId), isNull(orgInvite.acceptedAt))
		);
}

/** Invites waiting for this person's answer. */
export async function invitesFor(email: string) {
	return db
		.select({
			id: orgInvite.id,
			role: orgInvite.role,
			orgName: organization.name,
			invitedBy: userTable.email
		})
		.from(orgInvite)
		.innerJoin(organization, eq(organization.id, orgInvite.orgId))
		.leftJoin(userTable, eq(userTable.id, orgInvite.invitedByUserId))
		.where(
			and(
				eq(orgInvite.email, email.toLowerCase()),
				isNull(orgInvite.acceptedAt),
				isNull(organization.deletedAt)
			)
		);
}

/** Accept or decline one invite. False when it isn't theirs, or was withdrawn. */
export async function answerInvite(
	user: { id: string; email: string },
	inviteId: string,
	accept: boolean
): Promise<boolean> {
	const theirs = and(
		eq(orgInvite.id, inviteId),
		eq(orgInvite.email, user.email.toLowerCase()),
		isNull(orgInvite.acceptedAt)
	);
	if (!accept) {
		return (await db.delete(orgInvite).where(theirs).returning({ id: orgInvite.id })).length > 0;
	}
	// Settled first, so an invite withdrawn at the same moment can't still be used.
	const [invite] = await db
		.update(orgInvite)
		.set({ acceptedAt: new Date() })
		.where(theirs)
		.returning({ orgId: orgInvite.orgId, role: orgInvite.role });
	if (!invite) return false;
	await db
		.insert(orgMember)
		.values({ orgId: invite.orgId, userId: user.id, role: invite.role })
		.onConflictDoNothing();
	return true;
}

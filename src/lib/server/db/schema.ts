import { sqliteTable, text, integer, index, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { sql } from 'drizzle-orm';
import { nanoid, customAlphabet } from 'nanoid';

// Note ids go in URLs and markdown; `_` and `-` break both (italics, link
// trimming), so letters and digits only. 62^21 is still ~125 bits.
const noteId = customAlphabet('0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz', 21);

const CreatedAt = integer('created_at', { mode: 'timestamp' }).default(sql`(current_timestamp)`);
const UpdatedAt = integer('updated_at', { mode: 'timestamp' }).default(sql`(current_timestamp)`);
const DeletedAt = integer('deleted_at', { mode: 'timestamp' });
const Id = integer('id').primaryKey({ autoIncrement: true });

export const user = sqliteTable(
	'users',
	{
		id: text('id')
			.primaryKey()
			.$defaultFn(() => nanoid()),
		email: text('email').notNull().unique(),
		name: text('name'),
		username: text('username').unique(),
		picture: text('picture'),
		apiKey: text('api_key').unique(),
		readOnlyApiKey: text('read_only_api_key').unique(),
		plan: text('plan').default('free'),
		stripeCustomerId: text('stripe_customer_id'),
		subscriptionId: text('subscription_id'),
		createdAt: CreatedAt,
		deletedAt: DeletedAt,
		otp: text('otp'),
		isVerified: integer('is_verified', { mode: 'boolean' }).default(false),
		otpAttempts: integer('otp_attempts').default(0),
		otpExpiry: integer('otp_expiry', { mode: 'timestamp' }),
		googleId: text('google_id').unique(),
		githubId: text('github_id').unique(),
		customDomain: text('custom_domain').unique(),
		// Default org for this user's API key (hybrid org resolution). When a synced
		// note has no `mdpubs-company` frontmatter, publishing falls back to this
		// org. Null = personal notes by default. Frontmatter always overrides. The
		// membership check still applies regardless, so this is only a convenience
		// default, never an authorization grant. Declared here (keys live on the
		// user today); moves onto a key row if keys become their own table.
		defaultOrgId: text('default_org_id').references(() => organization.id, {
			onDelete: 'set null'
		})
	},
	(users) => ({
		emailIdx: index('idx_users_email').on(users.email),
		apiKeyIdx: index('idx_users_api_key').on(users.apiKey),
		readOnlyApiKeyIdx: index('idx_users_read_only_api_key').on(users.readOnlyApiKey),
		deletedAtIdx: index('idx_users_deleted_at').on(users.deletedAt),
		stripeCustomerIdIdx: index('idx_users_stripe_customer_id').on(users.stripeCustomerId),
		githubIdIdx: index('idx_users_github_id').on(users.githubId),
		usernameIdx: index('idx_users_username').on(users.username),
		customDomainIdx: index('idx_users_custom_domain').on(users.customDomain),
		defaultOrgIdx: index('idx_users_default_org').on(users.defaultOrgId)
	})
);

/**
 * Organizations ("accounts"). A note's `mdpubs-company: <slug>` frontmatter
 * resolves to one of these by `slug`, and each org can own a custom domain
 * (e.g. docs.108labs.ai) served via Cloudflare for SaaS custom hostnames.
 *
 * The custom domain lives HERE (not on `users`) so a whole team shares one
 * branded domain. `users.customDomain` is the legacy per-user field and is
 * being superseded by this.
 */
export const organization = sqliteTable(
	'organizations',
	{
		id: text('id')
			.primaryKey()
			.$defaultFn(() => nanoid()),
		// The frontmatter value: `mdpubs-company: 108labs`. URL-safe, lowercase.
		slug: text('slug').notNull().unique(),
		name: text('name').notNull(),

		// --- Custom domain (Cloudflare for SaaS) ------------------------------
		// The hostname a customer points at us, e.g. "docs.108labs.ai".
		customDomain: text('custom_domain').unique(),
		// The custom-hostname id returned by the Cloudflare API. Needed to poll
		// certificate/verification status and to delete the hostname later.
		cfHostnameId: text('cf_hostname_id'),
		// Lifecycle: 'none' (no domain) | 'pending' (awaiting DNS + cert) |
		// 'active' (cert issued, serving) | 'failed'.
		domainStatus: text('domain_status').default('none'),

		createdAt: CreatedAt,
		updatedAt: UpdatedAt,
		deletedAt: DeletedAt
	},
	(orgs) => ({
		slugIdx: uniqueIndex('idx_orgs_slug').on(orgs.slug),
		customDomainIdx: index('idx_orgs_custom_domain').on(orgs.customDomain),
		cfHostnameIdx: index('idx_orgs_cf_hostname').on(orgs.cfHostnameId)
	})
);

/**
 * Membership: which users belong to which org, and their role. Publishing a
 * note into an org (via `mdpubs-company`) requires the syncing user to have a
 * row here; domain management requires role owner/admin.
 */
export const orgMember = sqliteTable(
	'org_members',
	{
		id: text('id')
			.primaryKey()
			.$defaultFn(() => nanoid()),
		orgId: text('org_id')
			.notNull()
			.references(() => organization.id, { onDelete: 'cascade' }),
		userId: text('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		// 'owner' | 'admin' | 'member'. owner/admin may manage the custom domain.
		role: text('role').notNull().default('member'),
		createdAt: CreatedAt
	},
	(m) => ({
		orgUserIdx: uniqueIndex('idx_org_members_org_user').on(m.orgId, m.userId),
		userIdx: index('idx_org_members_user').on(m.userId),
		orgIdx: index('idx_org_members_org').on(m.orgId)
	})
);

/**
 * Company blocks: named, reusable pieces of markdown/HTML (a letterhead, a
 * terms section, a signature block) that any note filed under the company
 * pulls in with `<!-- mdpubs-block: letterhead -->`. Rendered through the same
 * sanitizer as the note around it; see src/lib/server/blocks.ts.
 *
 * Every save also writes an org_block_versions row. A signed note renders each
 * block as it stood when its signing started, so editing a block restyles every
 * draft but never a signed document. That is also why deleting a block is a
 * soft delete: signed notes still reach its versions.
 */
export const orgBlock = sqliteTable(
	'org_blocks',
	{
		id: text('id')
			.primaryKey()
			.$defaultFn(() => nanoid()),
		orgId: text('org_id')
			.notNull()
			.references(() => organization.id, { onDelete: 'cascade' }),
		// The marker name: lowercase letters, digits and dashes.
		name: text('name').notNull(),
		// When to use it. Shown in the UI and to AI agents listing blocks.
		description: text('description').notNull().default(''),
		content: text('content').notNull().default(''),
		version: integer('version').notNull().default(1),
		updatedBy: text('updated_by').references(() => user.id, { onDelete: 'set null' }),
		createdAt: CreatedAt,
		updatedAt: UpdatedAt,
		deletedAt: DeletedAt
	},
	(b) => ({
		orgNameIdx: uniqueIndex('idx_org_blocks_org_name').on(b.orgId, b.name)
	})
);

/** Every saved state of a block, append-only. */
export const orgBlockVersion = sqliteTable(
	'org_block_versions',
	{
		id: Id,
		blockId: text('block_id')
			.notNull()
			.references(() => orgBlock.id, { onDelete: 'cascade' }),
		version: integer('version').notNull(),
		description: text('description').notNull().default(''),
		content: text('content').notNull(),
		createdBy: text('created_by').references(() => user.id, { onDelete: 'set null' }),
		// Text 'YYYY-MM-DD HH:MM:SS' (UTC), like signature_requests.created_at,
		// so the two compare directly in SQL.
		createdAt: text('created_at')
			.notNull()
			.default(sql`(current_timestamp)`)
	},
	(v) => ({
		blockVersionIdx: uniqueIndex('idx_org_block_versions_block_version').on(v.blockId, v.version)
	})
);

/**
 * Pending invitations to an org, keyed by EMAIL rather than user id — the whole
 * point is that the invitee may not have an MdPubs account yet.
 *
 * An invite is claimed on login (see acceptPendingInvites, called from
 * createSession), which covers every auth path — OAuth signup, OAuth login, and
 * OTP — without each callback needing its own hook. Claiming inserts the
 * org_members row and stamps `acceptedAt`; rows are kept after acceptance as an
 * audit trail of who invited whom.
 *
 * `email` is NOT globally unique: the same person can hold pending invites to
 * several orgs at once. It is unique per (orgId, email) so re-inviting is a
 * no-op rather than a duplicate.
 */
export const orgInvite = sqliteTable(
	'org_invites',
	{
		id: text('id')
			.primaryKey()
			.$defaultFn(() => nanoid()),
		orgId: text('org_id')
			.notNull()
			.references(() => organization.id, { onDelete: 'cascade' }),
		// Lowercased at every write site so the login-time lookup can match exactly.
		email: text('email').notNull(),
		// Role granted when the invite is accepted. 'owner' is deliberately not
		// invitable — ownership is transferred explicitly, never handed out by email.
		role: text('role').notNull().default('member'),
		// Who sent it (for the members UI). Kept if the inviter is later deleted.
		invitedByUserId: text('invited_by_user_id').references(() => user.id, {
			onDelete: 'set null'
		}),
		createdAt: CreatedAt,
		// Null while pending; stamped when the invitee logs in and joins.
		acceptedAt: integer('accepted_at', { mode: 'timestamp' })
	},
	(i) => ({
		orgEmailIdx: uniqueIndex('idx_org_invites_org_email').on(i.orgId, i.email),
		// The login hot path: "any pending invites for this email?"
		emailIdx: index('idx_org_invites_email').on(i.email),
		orgIdx: index('idx_org_invites_org').on(i.orgId)
	})
);

export const session = sqliteTable('sessions', {
	id: text('id').primaryKey(),
	userId: text('user_id')
		.notNull()
		.references(() => user.id),
	expiresAt: integer('expires_at', { mode: 'timestamp' }).notNull()
});

export const note = sqliteTable(
	'notes',
	{
		id: Id,
		// Unguessable public identifier used in all public URLs and public API
		// reads. The autoincrement `id` is enumerable and must never be exposed
		// publicly. Mirrors the same column in mdpubs-api's schema.
		//
		// .notNull() keeps the app-facing type a non-null string. The LIVE DB column
		// is actually nullable (backfilled + always written by the API); we do NOT
		// run db:push to enforce NOT NULL (it forces a SQLite/Turso table rebuild for
		// no benefit — the unique index guarantees uniqueness). A db:push data-loss
		// warning about this column is a false positive; do not approve it.
		publicId: text('public_id')
			.notNull()
			.$defaultFn(() => noteId()),
		userId: text('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		title: text('title').notNull(),
		content: text('content'),
		fileExtension: text('file_extension'),
		version: integer('version').default(1),
		createdAt: CreatedAt,
		updatedAt: UpdatedAt,
		deletedAt: DeletedAt,
		tags: text('tags', { mode: 'json' })
			.notNull()
			.$type<string[]>()
			.default(sql`'[]'`),
		isPrivate: integer('is_private', { mode: 'boolean' }).default(false),
		imageMap: text('image_map', { mode: 'json' }).$type<Record<string, string>>(),
		// The org this note is published under, from `mdpubs-company` frontmatter.
		// Null for personal notes. Set by mdpubs-api during sync, after verifying
		// the syncing user is a member of the org. Custom-domain routing serves a
		// note only if its org owns the requesting host.
		orgId: text('org_id').references(() => organization.id, { onDelete: 'set null' })
	},
	(notes) => ({
		publicIdIdx: uniqueIndex('idx_notes_public_id').on(notes.publicId),
		userIdIdx: index('idx_notes_user_id').on(notes.userId),
		updatedAtIdx: index('idx_notes_updated_at').on(notes.updatedAt),
		deletedAtIdx: index('idx_notes_deleted_at').on(notes.deletedAt),
		orgIdIdx: index('idx_notes_org_id').on(notes.orgId)
	})
);

/**
 * Guests: people the author shared one private note with, Notion-style. Keyed
 * by EMAIL, like org invites, so a guest needs no account yet: the first time
 * they log in with that email (any auth path) the note opens for them.
 *
 * Read-only access to that one note (see canReadPrivateNote). Guests never get
 * edit, settings or company access. A public note needs no guest row to be
 * read, but rows are kept so access survives the note going private.
 */
export const noteGuest = sqliteTable(
	'note_guests',
	{
		id: text('id')
			.primaryKey()
			.$defaultFn(() => nanoid()),
		noteId: integer('note_id')
			.notNull()
			.references(() => note.id, { onDelete: 'cascade' }),
		// Lowercased at every write site so the read check can match exactly.
		email: text('email').notNull(),
		// From `Name <email>` in the frontmatter; null for a bare email.
		name: text('name'),
		invitedByUserId: text('invited_by_user_id').references(() => user.id, {
			onDelete: 'set null'
		}),
		createdAt: CreatedAt
	},
	(g) => ({
		noteEmailIdx: uniqueIndex('idx_note_guests_note_email').on(g.noteId, g.email),
		emailIdx: index('idx_note_guests_email').on(g.email)
	})
);

export const noteVersion = sqliteTable(
	'note_versions',
	{
		id: Id,
		noteId: integer('note_id')
			.notNull()
			.references(() => note.id, { onDelete: 'cascade' }),
		version: integer('version').notNull(),
		title: text('title').notNull(),
		content: text('content'),
		fileExtension: text('file_extension'),
		createdAt: CreatedAt,
		userId: text('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		deletedAt: DeletedAt
	},
	(noteVersions) => ({
		noteIdIdx: index('idx_note_versions_note_id').on(noteVersions.noteId),
		versionIdx: index('idx_note_versions_version').on(noteVersions.version)
	})
);

/**
 * E-signing (mdpubs-sign). MIRROR of mdpubs-api/src/db/schema.ts — both repos
 * share one Turso DB, so their schemas MUST stay identical (otherwise `db:push`
 * from the repo missing a table proposes to DROP it). Signing is written by
 * mdpubs-api; declared here only so `db:push` from this repo is a no-op for these
 * tables and Drizzle types are complete.
 *
 * A pub becomes signable when its content declares `mdpubs-sign: true` plus a
 * `signers:` list (markdown frontmatter or HTML comments). The first time anyone
 * signs, we snapshot the exact signed bytes and their SHA-256 into a
 * `signature_request` row — the signature binds to that hash, not to the pub. If
 * the underlying content later changes, the hash no longer matches and the pub is
 * flagged "altered after signing". We also LOCK the note against edits once the
 * first signature exists (enforced in the update path), so the happy path never
 * reaches that mismatch state.
 */
export const signatureRequest = sqliteTable(
	'signature_requests',
	{
		id: Id,
		noteId: integer('note_id')
			.notNull()
			.references(() => note.id, { onDelete: 'cascade' }),
		// SHA-256 (hex) of the canonical signed body: stripLeadingFrontmatter(content).
		// Snapshotted on the first signature; all signatures on this request bind to it.
		contentHash: text('content_hash').notNull(),
		// The exact bytes that were hashed, kept verbatim for the audit trail /
		// dispute evidence even if the live note is later edited.
		signedContent: text('signed_content').notNull(),
		// 'sequential' (array order) | 'parallel' (any order).
		signOrder: text('sign_order').notNull().default('sequential'),
		// The signer list as declared in content at snapshot time: [{name,email}].
		signers: text('signers', { mode: 'json' })
			.notNull()
			.$type<{ name: string; email: string }[]>()
			.default(sql`'[]'`),
		createdAt: CreatedAt
	},
	(t) => ({
		noteIdIdx: index('idx_signature_requests_note_id').on(t.noteId),
		// One live signing request per note.
		noteIdUnique: index('idx_signature_requests_note_id_unique').on(t.noteId)
	})
);

export const signature = sqliteTable(
	'signatures',
	{
		id: Id,
		requestId: integer('request_id')
			.notNull()
			.references(() => signatureRequest.id, { onDelete: 'cascade' }),
		noteId: integer('note_id')
			.notNull()
			.references(() => note.id, { onDelete: 'cascade' }),
		signerName: text('signer_name').notNull(),
		signerEmail: text('signer_email').notNull(),
		// Position in the signers array — fixes the signing order for 'sequential'.
		signerIndex: integer('signer_index').notNull(),
		// The hash the signer actually signed (== request.contentHash at sign time).
		contentHash: text('content_hash').notNull(),
		// Presigned-able R2 key for the drawn signature PNG.
		signatureImageKey: text('signature_image_key'),
		// Custom field values the signer entered (e.g. {"Title":"Partner"}), keyed
		// by the field labels declared in the pub's mdpubs-signer-fields config.
		fields: text('fields', { mode: 'json' }).$type<Record<string, string>>(),
		ipAddress: text('ip_address'),
		// Approximate signer location from Cloudflare geo at signing time (e.g.
		// "Kuala Lumpur, 14, MY"). Best-effort; null when geo is unavailable.
		location: text('location'),
		userAgent: text('user_agent'),
		signedAt: integer('signed_at', { mode: 'timestamp' }).default(sql`(current_timestamp)`)
	},
	(t) => ({
		requestIdIdx: index('idx_signatures_request_id').on(t.requestId),
		noteIdIdx: index('idx_signatures_note_id').on(t.noteId)
	})
);

/** Append-only audit trail: every signing-related action, never mutated. */
export const signatureEvent = sqliteTable(
	'signature_events',
	{
		id: Id,
		noteId: integer('note_id')
			.notNull()
			.references(() => note.id, { onDelete: 'cascade' }),
		requestId: integer('request_id'),
		// 'request_created' | 'viewed' | 'signed' | 'completed' | 'edit_blocked'
		// | 'signature_voided' | 'request_voided' | 'signed_on_behalf'  (an owner reopening
		// signing — see SignService.reopen. Events are never deleted, so a voided
		// signature stays visible in the trail alongside the void that removed it.)
		action: text('action').notNull(),
		signerEmail: text('signer_email'),
		contentHash: text('content_hash'),
		ipAddress: text('ip_address'),
		location: text('location'),
		userAgent: text('user_agent'),
		detail: text('detail'),
		createdAt: CreatedAt
	},
	(t) => ({
		noteIdIdx: index('idx_signature_events_note_id').on(t.noteId)
	})
);

/**
 * Margin comments on a published markdown note (`mdpubs-comments` frontmatter).
 *
 * A comment hangs off a piece of the rendered document, not a line number: the
 * `anchor` records the block it was made on (tag, text, neighbours) and, for a
 * text selection, the quoted words with a little context either side. The page
 * re-finds that spot on every render (src/lib/helpers/comment-anchor.ts), so a
 * comment follows its paragraph through edits and moves.
 *
 * Replies point at the thread's first comment through `parentId` and carry no
 * anchor. Resolving applies to the first comment and covers the whole thread.
 */
export type CommentAnchorRow = {
	v: 1;
	kind: 'text' | 'block';
	tag: string;
	index: number;
	text: string;
	before?: string;
	after?: string;
	src?: string;
	heading?: string;
	quote?: string;
	prefix?: string;
	suffix?: string;
	pin?: { x: number; y: number };
};

export const noteComment = sqliteTable(
	'note_comments',
	{
		id: text('id')
			.primaryKey()
			.$defaultFn(() => nanoid()),
		noteId: integer('note_id')
			.notNull()
			.references(() => note.id, { onDelete: 'cascade' }),
		parentId: text('parent_id'),
		anchor: text('anchor', { mode: 'json' }).$type<CommentAnchorRow>(),
		body: text('body').notNull(),
		// Set when a signed-in user commented; null for a guest.
		userId: text('user_id').references(() => user.id, { onDelete: 'set null' }),
		authorName: text('author_name').notNull(),
		// Shown to the note's owner only.
		authorEmail: text('author_email'),
		// SHA-256 of a secret kept in the guest's browser, so a guest can delete
		// their own comment without an account.
		authorKeyHash: text('author_key_hash'),
		// For the per-IP rate limit on guest comments.
		ipAddress: text('ip_address'),
		// Who the embedding app said this is (the embed token's viewer.id, e.g.
		// "cgpt:123"), so that app can tell which of its users wrote it. Null otherwise.
		viewerId: text('viewer_id'),
		// The note's version when the comment was written.
		noteVersion: integer('note_version'),
		resolvedAt: integer('resolved_at', { mode: 'timestamp' }),
		resolvedByUserId: text('resolved_by_user_id'),
		// Lowercased emails of who this thread needs, on the first comment only.
		// Set from who it tags; replies never change it. A manager can edit it.
		assignees: text('assignees', { mode: 'json' }).$type<string[]>(),
		createdAt: integer('created_at', { mode: 'timestamp' })
			.notNull()
			.$defaultFn(() => new Date()),
		deletedAt: DeletedAt
	},
	(t) => ({
		noteIdx: index('idx_note_comments_note_id').on(t.noteId),
		parentIdx: index('idx_note_comments_parent_id').on(t.parentId)
	})
);

/**
 * Audit trail for edited comments: one row per edit, holding the wording before
 * and after. Never updated or deleted while the note exists, so what a comment
 * said at any time can be shown. A comment counts as "edited" when it has a row here.
 */
export const noteCommentEdit = sqliteTable(
	'note_comment_edits',
	{
		id: Id,
		commentId: text('comment_id').notNull(),
		noteId: integer('note_id')
			.notNull()
			.references(() => note.id, { onDelete: 'cascade' }),
		bodyBefore: text('body_before').notNull(),
		bodyAfter: text('body_after').notNull(),
		// Null when a guest edited their own comment.
		editedByUserId: text('edited_by_user_id'),
		ipAddress: text('ip_address'),
		createdAt: integer('created_at', { mode: 'timestamp' })
			.notNull()
			.$defaultFn(() => new Date())
	},
	(t) => ({
		commentIdx: index('idx_note_comment_edits_comment_id').on(t.commentId),
		noteIdx: index('idx_note_comment_edits_note_id').on(t.noteId)
	})
);

/**
 * Comment emails (src/lib/server/notify.ts). Keyed by email address, so a guest
 * and a signed-in user are handled the same way.
 *
 * One row per address that has ever been sent a comment email. `token` is the
 * secret in every email's "manage" and "unsubscribe" links: whoever holds it may
 * change this address's settings, no login needed.
 */
export const notifyPref = sqliteTable('notify_prefs', {
	email: text('email').primaryKey(),
	// 'all' | 'daily' | 'mentions' | 'off'
	level: text('level').notNull().default('all'),
	// When the daily summary last went out (or was last skipped for being empty).
	lastDigestAt: integer('last_digest_at', { mode: 'timestamp' }),
	token: text('token')
		.notNull()
		.unique()
		.$defaultFn(() => nanoid(32)),
	updatedAt: integer('updated_at', { mode: 'timestamp' })
		.notNull()
		.$defaultFn(() => new Date())
});

/**
 * Who follows a comment thread. You follow a thread you write in or are
 * @mentioned in; the note's owner follows every thread on their notes.
 * `mutedAt` set: this address asked to stop emails for this thread.
 */
export const commentFollow = sqliteTable(
	'comment_follows',
	{
		id: text('id')
			.primaryKey()
			.$defaultFn(() => nanoid()),
		noteId: integer('note_id')
			.notNull()
			.references(() => note.id, { onDelete: 'cascade' }),
		// The thread's first comment.
		threadId: text('thread_id').notNull(),
		email: text('email').notNull(),
		mutedAt: integer('muted_at', { mode: 'timestamp' }),
		createdAt: integer('created_at', { mode: 'timestamp' })
			.notNull()
			.$defaultFn(() => new Date())
	},
	(t) => ({
		threadEmailIdx: uniqueIndex('idx_comment_follows_thread_email').on(t.threadId, t.email)
	})
);

/**
 * Comment emails waiting to go out, and a record of those sent. A cron sends
 * rows whose `sendAfter` has passed, one email per (address, note). `sentAt` is
 * set when a row is claimed for sending; `skipped` marks rows dropped by a
 * setting, a deleted comment or too many failures.
 */
export const notifyOutbox = sqliteTable(
	'notify_outbox',
	{
		id: Id,
		email: text('email').notNull(),
		noteId: integer('note_id')
			.notNull()
			.references(() => note.id, { onDelete: 'cascade' }),
		threadId: text('thread_id').notNull(),
		commentId: text('comment_id').notNull(),
		// 'mention' | 'reply'
		kind: text('kind').notNull(),
		sendAfter: integer('send_after', { mode: 'timestamp' }).notNull(),
		sentAt: integer('sent_at', { mode: 'timestamp' }),
		skipped: integer('skipped', { mode: 'boolean' }).notNull().default(false),
		attempts: integer('attempts').notNull().default(0),
		createdAt: integer('created_at', { mode: 'timestamp' })
			.notNull()
			.$defaultFn(() => new Date())
	},
	(t) => ({
		dueIdx: index('idx_notify_outbox_due').on(t.sentAt, t.sendAfter),
		emailIdx: index('idx_notify_outbox_email').on(t.email, t.sentAt)
	})
);

/**
 * Access tokens issued to AI tools: the `mdpubs` CLI (installed by /install and
 * logged in with the device flow) and MCP connectors (Claude, ChatGPT) that went
 * through /oauth/authorize. One row per tool, so each can be revoked on its own
 * without touching the user's API keys.
 *
 * Only the SHA-256 of the token is stored, like users.apiKey. The raw token is
 * shown to the tool once, at issue time.
 */
export const apiToken = sqliteTable(
	'api_tokens',
	{
		id: text('id')
			.primaryKey()
			.$defaultFn(() => nanoid()),
		userId: text('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		tokenHash: text('token_hash').notNull(),
		// 'cli' | 'mcp' | 'org'. An 'org' token is a key limited to one company's
		// notes: for those, `clientId` holds the organization id it is limited to.
		kind: text('kind').notNull(),
		// Shown on the account page, e.g. "Claude" or "mdpubs CLI".
		name: text('name').notNull(),
		// The OAuth client this token was issued to (mcp only).
		clientId: text('client_id'),
		createdAt: CreatedAt,
		lastUsedAt: integer('last_used_at', { mode: 'timestamp' }),
		revokedAt: integer('revoked_at', { mode: 'timestamp' })
	},
	(t) => ({
		tokenHashIdx: uniqueIndex('idx_api_tokens_token_hash').on(t.tokenHash),
		userIdx: index('idx_api_tokens_user').on(t.userId)
	})
);

/**
 * Device-flow logins for the CLI (RFC 8628 shape). The CLI holds the secret
 * device code and polls; the user approves the short user code in a browser.
 * The token is minted when the CLI polls after approval, so no raw token is
 * ever stored here.
 */
export const deviceCode = sqliteTable(
	'device_codes',
	{
		id: text('id')
			.primaryKey()
			.$defaultFn(() => nanoid()),
		deviceCodeHash: text('device_code_hash').notNull(),
		// Shown in the terminal and on the approval page, e.g. "WDJB-MJHT".
		userCode: text('user_code').notNull(),
		userId: text('user_id').references(() => user.id, { onDelete: 'cascade' }),
		// 'pending' | 'approved' | 'denied' | 'consumed'
		status: text('status').notNull().default('pending'),
		expiresAt: integer('expires_at', { mode: 'timestamp' }).notNull(),
		createdAt: CreatedAt
	},
	(t) => ({
		deviceCodeHashIdx: uniqueIndex('idx_device_codes_device_code_hash').on(t.deviceCodeHash),
		userCodeIdx: uniqueIndex('idx_device_codes_user_code').on(t.userCode)
	})
);

/** OAuth clients registered through dynamic client registration (RFC 7591). */
export const oauthClient = sqliteTable('oauth_clients', {
	id: text('id')
		.primaryKey()
		.$defaultFn(() => nanoid(32)),
	name: text('name').notNull(),
	redirectUris: text('redirect_uris', { mode: 'json' }).notNull().$type<string[]>(),
	createdAt: CreatedAt
});

/** Single-use authorization codes, valid for a few minutes, PKCE (S256) only. */
export const oauthCode = sqliteTable(
	'oauth_codes',
	{
		id: text('id')
			.primaryKey()
			.$defaultFn(() => nanoid()),
		codeHash: text('code_hash').notNull(),
		clientId: text('client_id')
			.notNull()
			.references(() => oauthClient.id, { onDelete: 'cascade' }),
		userId: text('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		redirectUri: text('redirect_uri').notNull(),
		codeChallenge: text('code_challenge').notNull(),
		expiresAt: integer('expires_at', { mode: 'timestamp' }).notNull(),
		usedAt: integer('used_at', { mode: 'timestamp' })
	},
	(t) => ({
		codeHashIdx: uniqueIndex('idx_oauth_codes_code_hash').on(t.codeHash)
	})
);

/**
 * Where to POST when something happens on a note: a comment, a reply, a
 * resolve, an update, a completed signing. A company's hook (`orgId` set) hears
 * every note filed under that company, whoever wrote it; a personal one (no
 * `orgId`) hears its maker's notes that are not filed under a company. Signed
 * with `secret` (HMAC-SHA256), so the receiver can check the call came from
 * mdpubs. `tag` narrows it to notes carrying that tag. See src/lib/server/webhooks.ts.
 */
export const webhook = sqliteTable(
	'webhooks',
	{
		id: text('id')
			.primaryKey()
			.$defaultFn(() => `wh_${nanoid()}`),
		// Who made it. For a company hook, only a record: the company owns it.
		userId: text('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		orgId: text('org_id').references(() => organization.id, { onDelete: 'cascade' }),
		url: text('url').notNull(),
		secret: text('secret').notNull(),
		// Event names, or ["*"] for all.
		events: text('events', { mode: 'json' }).notNull().$type<string[]>(),
		tag: text('tag'),
		lastStatus: integer('last_status'),
		lastError: text('last_error'),
		lastAt: integer('last_at', { mode: 'timestamp' }),
		createdAt: integer('created_at', { mode: 'timestamp' })
			.notNull()
			.$defaultFn(() => new Date())
	},
	(t) => ({
		userIdx: index('idx_webhooks_user_id').on(t.userId),
		orgIdx: index('idx_webhooks_org_id').on(t.orgId)
	})
);

export type Webhook = typeof webhook.$inferSelect;
export type Organization = typeof organization.$inferSelect;
export type NewOrganization = typeof organization.$inferInsert;
export type OrgMember = typeof orgMember.$inferSelect;
export type OrgBlock = typeof orgBlock.$inferSelect;
export type OrgBlockVersion = typeof orgBlockVersion.$inferSelect;
export type NewOrgMember = typeof orgMember.$inferInsert;
export type OrgInvite = typeof orgInvite.$inferSelect;
export type NewOrgInvite = typeof orgInvite.$inferInsert;
export type Session = typeof session.$inferSelect;
export type User = typeof user.$inferSelect;
export type NewUser = typeof user.$inferInsert;
export type Note = typeof note.$inferSelect;
export type NoteGuest = typeof noteGuest.$inferSelect;
export type NewNote = typeof note.$inferInsert;
export type NoteVersion = typeof noteVersion.$inferSelect;
export type NewNoteVersion = typeof noteVersion.$inferInsert;
export type SignatureRequest = typeof signatureRequest.$inferSelect;
export type NewSignatureRequest = typeof signatureRequest.$inferInsert;
export type Signature = typeof signature.$inferSelect;
export type NewSignature = typeof signature.$inferInsert;
export type SignatureEvent = typeof signatureEvent.$inferSelect;
export type NewSignatureEvent = typeof signatureEvent.$inferInsert;
export type NoteComment = typeof noteComment.$inferSelect;
export type NewNoteComment = typeof noteComment.$inferInsert;
export type ApiToken = typeof apiToken.$inferSelect;
export type OAuthClient = typeof oauthClient.$inferSelect;
export type NotifyPref = typeof notifyPref.$inferSelect;
export type CommentFollow = typeof commentFollow.$inferSelect;
export type NotifyOutbox = typeof notifyOutbox.$inferSelect;

/**
 * Answers to a form note (mdpubs-form: true; src/lib/form). One row per
 * respondent submission; editing it through its edit link updates the row.
 * `answers` maps question id to the value, in the shapes src/lib/form/answers.ts
 * checks. Archived rows are kept but out of the inbox; deleted rows are soft
 * deleted and can be restored.
 */
export const formResponse = sqliteTable(
	'form_responses',
	{
		id: text('id')
			.primaryKey()
			.$defaultFn(() => `rsp_${noteId()}`),
		noteId: integer('note_id')
			.notNull()
			.references(() => note.id, { onDelete: 'cascade' }),
		email: text('email'),
		name: text('name'),
		// The signed-in respondent, when there was one.
		userId: text('user_id').references(() => user.id, { onDelete: 'set null' }),
		answers: text('answers', { mode: 'json' }).notNull().$type<Record<string, unknown>>(),
		// The note version the form had when this was last saved.
		formVersion: integer('form_version'),
		// SHA-256 of the key in the respondent's edit link.
		editKeyHash: text('edit_key_hash'),
		createdAt: integer('created_at', { mode: 'timestamp' })
			.notNull()
			.$defaultFn(() => new Date()),
		updatedAt: integer('updated_at', { mode: 'timestamp' })
			.notNull()
			.$defaultFn(() => new Date()),
		archivedAt: integer('archived_at', { mode: 'timestamp' }),
		deletedAt: DeletedAt
	},
	(t) => ({
		noteIdx: index('idx_form_responses_note_id').on(t.noteId, t.createdAt),
		emailIdx: index('idx_form_responses_email').on(t.noteId, t.email)
	})
);

export type FormResponse = typeof formResponse.$inferSelect;

/**
 * Who a form was sent to. The token in each person's link is random and kept
 * here, so one link can be revoked and reminders reuse the same link.
 */
export const formInvite = sqliteTable(
	'form_invites',
	{
		id: text('id')
			.primaryKey()
			.$defaultFn(() => `inv_${noteId()}`),
		noteId: integer('note_id')
			.notNull()
			.references(() => note.id, { onDelete: 'cascade' }),
		email: text('email').notNull(),
		token: text('token').notNull(),
		sentAt: integer('sent_at', { mode: 'timestamp' }),
		remindedAt: integer('reminded_at', { mode: 'timestamp' }),
		revokedAt: integer('revoked_at', { mode: 'timestamp' }),
		createdAt: integer('created_at', { mode: 'timestamp' })
			.notNull()
			.$defaultFn(() => new Date())
	},
	(t) => ({
		emailIdx: uniqueIndex('idx_form_invites_note_email').on(t.noteId, t.email),
		tokenIdx: uniqueIndex('idx_form_invites_token').on(t.token)
	})
);

export type FormInvite = typeof formInvite.$inferSelect;

/**
 * A note's frontmatter fields, one row per value, rebuilt on every save
 * (src/lib/server/props-sync.ts). Boards and tables query notes through this
 * index; the frontmatter itself stays where the value actually lives.
 */
export const noteProp = sqliteTable(
	'note_props',
	{
		noteId: integer('note_id')
			.notNull()
			.references(() => note.id, { onDelete: 'cascade' }),
		key: text('key').notNull(),
		value: text('value').notNull(),
		// Lower case, for matching and grouping without caring about case.
		norm: text('norm').notNull()
	},
	(t) => ({
		noteIdx: index('idx_note_props_note').on(t.noteId),
		keyIdx: index('idx_note_props_key').on(t.key, t.norm)
	})
);

/** Notes a person pinned to the top of their sidebar. Per person, not per note. */
export const notePin = sqliteTable(
	'note_pins',
	{
		userId: text('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		noteId: integer('note_id')
			.notNull()
			.references(() => note.id, { onDelete: 'cascade' }),
		createdAt: integer('created_at', { mode: 'timestamp' })
			.notNull()
			.$defaultFn(() => new Date())
	},
	(t) => ({
		pk: uniqueIndex('idx_note_pins_user_note').on(t.userId, t.noteId)
	})
);

/**
 * Plain markdown links from one note to another mdpubs note, rebuilt on every
 * save (src/lib/server/links-sync.ts): what "Linked from" lists.
 */
export const noteLink = sqliteTable(
	'note_links',
	{
		fromNoteId: integer('from_note_id')
			.notNull()
			.references(() => note.id, { onDelete: 'cascade' }),
		toPublicId: text('to_public_id').notNull()
	},
	(t) => ({
		fromIdx: index('idx_note_links_from').on(t.fromNoteId),
		toIdx: index('idx_note_links_to').on(t.toPublicId)
	})
);

/**
 * A suggested rewrite of a paragraph, made when a linked value it depends on
 * changed and the note asked for a rewrite prompt (src/lib/server/linked-sync.ts).
 * The author accepts or dismisses it; nothing is rewritten on its own.
 */
export const noteSuggestion = sqliteTable(
	'note_suggestions',
	{
		id: text('id').primaryKey(),
		noteId: integer('note_id')
			.notNull()
			.references(() => note.id, { onDelete: 'cascade' }),
		/** The note whose change caused it. */
		sourcePublicId: text('source_public_id').notNull(),
		oldText: text('old_text').notNull(),
		newText: text('new_text').notNull(),
		/** What changed, in a sentence: "Environment/C4(a)/Total went from 200 to 238." */
		reason: text('reason').notNull(),
		/** 'ai' or 'swap' (no AI: the old value replaced in the prose). */
		via: text('via').notNull(),
		/** The value changes behind it, [[from, to], ...], so a later change can chain on. */
		swaps: text('swaps', { mode: 'json' }).$type<[string, string][]>().notNull().default([]),
		status: text('status').notNull().default('open'),
		createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
		resolvedAt: integer('resolved_at', { mode: 'timestamp' }),
		resolvedBy: text('resolved_by')
	},
	(t) => ({
		noteIdx: index('idx_note_suggestions_note').on(t.noteId, t.status)
	})
);

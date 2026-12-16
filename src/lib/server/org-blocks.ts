/**
 * Reading and saving a company's blocks (org_blocks + org_block_versions).
 * Rendering lives in blocks.ts. Every member may list, create and edit; only
 * an owner or admin may delete. Each save is a new version, so a bad edit is
 * undone by restoring an older one, and signed notes keep the version they
 * were signed with.
 */
import { and, asc, desc, eq, isNull } from 'drizzle-orm';
import { db } from '#lib/server/db/index.js';
import {
	orgBlock,
	orgBlockVersion,
	organization,
	orgMember,
	user as userTable
} from '#lib/server/db/schema.js';
import { BLOCK_NAME } from '#lib/server/blocks.js';

export const MAX_BLOCK_BYTES = 64 * 1024;
const MAX_DESCRIPTION = 300;

export type BlockSummary = {
	name: string;
	description: string;
	version: number;
	updatedAt: string | null;
	updatedBy: string | null;
	content: string;
};

const iso = (d: Date | null | undefined) =>
	d && !Number.isNaN(d.getTime()) ? d.toISOString() : null;

export async function listBlocks(orgId: string): Promise<BlockSummary[]> {
	const rows = await db
		.select({
			name: orgBlock.name,
			description: orgBlock.description,
			version: orgBlock.version,
			updatedAt: orgBlock.updatedAt,
			content: orgBlock.content,
			updatedBy: userTable.email
		})
		.from(orgBlock)
		.leftJoin(userTable, eq(userTable.id, orgBlock.updatedBy))
		.where(and(eq(orgBlock.orgId, orgId), isNull(orgBlock.deletedAt)))
		.orderBy(asc(orgBlock.name));
	return rows.map((r) => ({ ...r, updatedAt: iso(r.updatedAt) }));
}

export async function getBlock(orgId: string, name: string): Promise<BlockSummary | null> {
	return (await listBlocks(orgId)).find((b) => b.name === name) ?? null;
}

export async function blockVersions(orgId: string, name: string) {
	const [b] = await db
		.select({ id: orgBlock.id })
		.from(orgBlock)
		.where(and(eq(orgBlock.orgId, orgId), eq(orgBlock.name, name)))
		.limit(1);
	if (!b) return [];
	return db
		.select({
			version: orgBlockVersion.version,
			description: orgBlockVersion.description,
			content: orgBlockVersion.content,
			createdAt: orgBlockVersion.createdAt,
			createdBy: userTable.email
		})
		.from(orgBlockVersion)
		.leftJoin(userTable, eq(userTable.id, orgBlockVersion.createdBy))
		.where(eq(orgBlockVersion.blockId, b.id))
		.orderBy(desc(orgBlockVersion.version));
}

export class BlockInputError extends Error {}

/**
 * Create or update a block. `description` is kept when left out. Saving the
 * same content and description again is a no-op (no new version).
 */
export async function saveBlock(
	orgId: string,
	userId: string,
	name: string,
	input: { content?: unknown; description?: unknown }
): Promise<BlockSummary> {
	if (!BLOCK_NAME.test(name)) {
		throw new BlockInputError(
			'A block name is lowercase letters, digits and dashes, e.g. "letterhead" or "payment-terms".'
		);
	}
	if (typeof input.content !== 'string') throw new BlockInputError('content is required.');
	const content = input.content;
	if (new TextEncoder().encode(content).length > MAX_BLOCK_BYTES) {
		throw new BlockInputError(`A block is at most ${MAX_BLOCK_BYTES / 1024} KB.`);
	}
	if (input.description !== undefined && typeof input.description !== 'string') {
		throw new BlockInputError('description must be text.');
	}
	const description =
		typeof input.description === 'string'
			? input.description.replace(/\s+/g, ' ').trim().slice(0, MAX_DESCRIPTION)
			: undefined;

	const [existing] = await db
		.select()
		.from(orgBlock)
		.where(and(eq(orgBlock.orgId, orgId), eq(orgBlock.name, name)))
		.limit(1);

	if (!existing) {
		const [row] = await db
			.insert(orgBlock)
			.values({ orgId, name, content, description: description ?? '', updatedBy: userId })
			.returning();
		await db.insert(orgBlockVersion).values({
			blockId: row.id,
			version: 1,
			content,
			description: row.description,
			createdBy: userId
		});
		return (await getBlock(orgId, name))!;
	}

	const nextDescription = description ?? existing.description;
	const revived = !!existing.deletedAt;
	if (!revived && existing.content === content && existing.description === nextDescription) {
		return (await getBlock(orgId, name))!;
	}
	const version = existing.version + 1;
	await db.batch([
		db
			.update(orgBlock)
			.set({
				content,
				description: nextDescription,
				version,
				updatedBy: userId,
				updatedAt: new Date(),
				deletedAt: null
			})
			.where(eq(orgBlock.id, existing.id)),
		db.insert(orgBlockVersion).values({
			blockId: existing.id,
			version,
			content,
			description: nextDescription,
			createdBy: userId
		})
	]);
	return (await getBlock(orgId, name))!;
}

/** Soft delete: signed notes still render the version they were signed with. */
export async function deleteBlock(orgId: string, name: string): Promise<boolean> {
	const res = await db
		.update(orgBlock)
		.set({ deletedAt: new Date() })
		.where(and(eq(orgBlock.orgId, orgId), eq(orgBlock.name, name), isNull(orgBlock.deletedAt)))
		.returning({ id: orgBlock.id });
	return res.length > 0;
}

/** The companies a user belongs to, by slug. */
export async function listUserOrgs(userId: string) {
	return db
		.select({
			id: organization.id,
			slug: organization.slug,
			name: organization.name,
			role: orgMember.role
		})
		.from(orgMember)
		.innerJoin(organization, eq(organization.id, orgMember.orgId))
		.where(and(eq(orgMember.userId, userId), isNull(organization.deletedAt)))
		.orderBy(asc(organization.slug));
}

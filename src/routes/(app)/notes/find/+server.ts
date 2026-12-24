import { json, error } from '@sveltejs/kit';
import { and, desc, eq, inArray, isNull, like, or, sql } from 'drizzle-orm';
import { db } from '#lib/server/db/index.js';
import * as table from '#lib/server/db/schema.js';
import type { RequestHandler } from './$types';

const LIMIT = 8;

/**
 * Note lookup for the Cmd+K palette: `?q=` against titles in every workspace
 * the caller can read (their own notes, and every company they belong to).
 * No query gives the most recently updated notes.
 *
 * Titles only, so it answers while you type; the notes list does the full
 * title-and-body search.
 */
export const GET: RequestHandler = async ({ locals, url }) => {
	if (!locals.user) error(401, 'Unauthorized');

	const orgs = await db
		.select({
			id: table.organization.id,
			slug: table.organization.slug,
			name: table.organization.name
		})
		.from(table.orgMember)
		.innerJoin(table.organization, eq(table.orgMember.orgId, table.organization.id))
		.where(and(eq(table.orgMember.userId, locals.user.id), isNull(table.organization.deletedAt)));
	const orgById = new Map(orgs.map((o) => [o.id, o]));

	const readable = orgs.length
		? or(
				and(eq(table.note.userId, locals.user.id), isNull(table.note.orgId)),
				inArray(
					table.note.orgId,
					orgs.map((o) => o.id)
				)
			)!
		: and(eq(table.note.userId, locals.user.id), isNull(table.note.orgId))!;

	const q = (url.searchParams.get('q') ?? '').trim().toLowerCase().slice(0, 100);
	const where = [isNull(table.note.deletedAt), readable];
	if (q) {
		const pattern = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
		where.push(like(sql`lower(${table.note.title})`, sql`${pattern} escape '\\'`));
	}

	const rows = await db
		.select({
			publicId: table.note.publicId,
			title: table.note.title,
			orgId: table.note.orgId,
			userId: table.note.userId,
			updatedAt: table.note.updatedAt
		})
		.from(table.note)
		.where(and(...where))
		.orderBy(desc(table.note.updatedAt))
		.limit(LIMIT);

	return json({
		notes: rows.map((r) => {
			const org = r.orgId ? orgById.get(r.orgId) : null;
			return {
				publicId: r.publicId,
				title: r.title || 'Untitled',
				workspace: org ? org.name : 'Personal',
				canEdit: r.userId === locals.user!.id
			};
		})
	});
};

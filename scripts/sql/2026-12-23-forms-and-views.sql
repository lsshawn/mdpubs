-- Answers to form notes (src/lib/server/db/schema.ts formResponse). Additive only.
CREATE TABLE IF NOT EXISTS `form_responses` (
	`id` text PRIMARY KEY NOT NULL,
	`note_id` integer NOT NULL,
	`email` text,
	`name` text,
	`user_id` text,
	`answers` text NOT NULL,
	`form_version` integer,
	`edit_key_hash` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`archived_at` integer,
	`deleted_at` integer,
	FOREIGN KEY (`note_id`) REFERENCES `notes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
CREATE INDEX IF NOT EXISTS `idx_form_responses_note_id` ON `form_responses` (`note_id`, `created_at`);
CREATE INDEX IF NOT EXISTS `idx_form_responses_email` ON `form_responses` (`note_id`, `email`);

-- Who a form was sent to (formInvite). Additive only.
CREATE TABLE IF NOT EXISTS `form_invites` (
	`id` text PRIMARY KEY NOT NULL,
	`note_id` integer NOT NULL,
	`email` text NOT NULL,
	`token` text NOT NULL,
	`sent_at` integer,
	`reminded_at` integer,
	`revoked_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`note_id`) REFERENCES `notes`(`id`) ON UPDATE no action ON DELETE cascade
);
CREATE UNIQUE INDEX IF NOT EXISTS `idx_form_invites_note_email` ON `form_invites` (`note_id`,`email`);
CREATE UNIQUE INDEX IF NOT EXISTS `idx_form_invites_token` ON `form_invites` (`token`);

-- Frontmatter fields as rows, for boards and tables (noteProp). Additive only.
-- Fill it for existing notes with scripts/backfill-note-index.ts (dry run first).
CREATE TABLE IF NOT EXISTS `note_props` (
	`note_id` integer NOT NULL,
	`key` text NOT NULL,
	`value` text NOT NULL,
	`norm` text NOT NULL,
	FOREIGN KEY (`note_id`) REFERENCES `notes`(`id`) ON UPDATE no action ON DELETE cascade
);
CREATE INDEX IF NOT EXISTS `idx_note_props_note` ON `note_props` (`note_id`);
CREATE INDEX IF NOT EXISTS `idx_note_props_key` ON `note_props` (`key`,`norm`);

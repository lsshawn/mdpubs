-- Pinned notes and note-to-note links. Additive only: two new tables.
-- After this, run: pnpm tsx scripts/backfill-note-index.ts --apply  (fills note_links)
CREATE TABLE IF NOT EXISTS `note_pins` (
	`user_id` text NOT NULL,
	`note_id` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`note_id`) REFERENCES `notes`(`id`) ON UPDATE no action ON DELETE cascade
);
CREATE UNIQUE INDEX IF NOT EXISTS `idx_note_pins_user_note` ON `note_pins` (`user_id`,`note_id`);
CREATE TABLE IF NOT EXISTS `note_links` (
	`from_note_id` integer NOT NULL,
	`to_public_id` text NOT NULL,
	FOREIGN KEY (`from_note_id`) REFERENCES `notes`(`id`) ON UPDATE no action ON DELETE cascade
);
CREATE INDEX IF NOT EXISTS `idx_note_links_from` ON `note_links` (`from_note_id`);
CREATE INDEX IF NOT EXISTS `idx_note_links_to` ON `note_links` (`to_public_id`);
-- Suggested rewrites when linked data changes (src/lib/server/linked-sync.ts).
CREATE TABLE IF NOT EXISTS `note_suggestions` (
	`id` text PRIMARY KEY NOT NULL,
	`note_id` integer NOT NULL,
	`source_public_id` text NOT NULL,
	`old_text` text NOT NULL,
	`new_text` text NOT NULL,
	`reason` text NOT NULL,
	`via` text NOT NULL,
	`swaps` text DEFAULT '[]' NOT NULL,
	`status` text DEFAULT 'open' NOT NULL,
	`created_at` integer NOT NULL,
	`resolved_at` integer,
	`resolved_by` text,
	FOREIGN KEY (`note_id`) REFERENCES `notes`(`id`) ON UPDATE no action ON DELETE cascade
);
CREATE INDEX IF NOT EXISTS `idx_note_suggestions_note` ON `note_suggestions` (`note_id`,`status`);

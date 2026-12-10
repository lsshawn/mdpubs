-- Comment emails (src/lib/server/notify.ts). Three new tables; nothing existing changes.
CREATE TABLE `comment_follows` (
	`id` text PRIMARY KEY NOT NULL,
	`note_id` integer NOT NULL,
	`thread_id` text NOT NULL,
	`email` text NOT NULL,
	`muted_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`note_id`) REFERENCES `notes`(`id`) ON UPDATE no action ON DELETE cascade
);
CREATE UNIQUE INDEX `idx_comment_follows_thread_email` ON `comment_follows` (`thread_id`,`email`);
CREATE TABLE `notify_outbox` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`email` text NOT NULL,
	`note_id` integer NOT NULL,
	`thread_id` text NOT NULL,
	`comment_id` text NOT NULL,
	`kind` text NOT NULL,
	`send_after` integer NOT NULL,
	`sent_at` integer,
	`skipped` integer DEFAULT false NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`note_id`) REFERENCES `notes`(`id`) ON UPDATE no action ON DELETE cascade
);
CREATE INDEX `idx_notify_outbox_due` ON `notify_outbox` (`sent_at`,`send_after`);
CREATE INDEX `idx_notify_outbox_email` ON `notify_outbox` (`email`,`sent_at`);
CREATE TABLE `notify_prefs` (
	`email` text PRIMARY KEY NOT NULL,
	`level` text DEFAULT 'all' NOT NULL,
	`token` text NOT NULL,
	`updated_at` integer NOT NULL
);
CREATE UNIQUE INDEX `notify_prefs_token_unique` ON `notify_prefs` (`token`);

-- Outgoing webhooks, plus who wrote an embedded comment and on which version.
-- One new table and two nullable columns; nothing existing changes. Run once against the main DB.

CREATE TABLE `webhooks` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`org_id` text,
	`url` text NOT NULL,
	`secret` text NOT NULL,
	`events` text NOT NULL,
	`tag` text,
	`last_status` integer,
	`last_error` text,
	`last_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade
);
CREATE INDEX `idx_webhooks_user_id` ON `webhooks` (`user_id`);
CREATE INDEX `idx_webhooks_org_id` ON `webhooks` (`org_id`);

ALTER TABLE `note_comments` ADD `viewer_id` text;
ALTER TABLE `note_comments` ADD `note_version` integer;

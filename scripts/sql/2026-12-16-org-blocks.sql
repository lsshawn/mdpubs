-- Company blocks (src/lib/server/blocks.ts): two new tables, plus the Carbon GPT
-- letterhead as the first block. Additive only: nothing existing changes.
CREATE TABLE IF NOT EXISTS `org_blocks` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL REFERENCES `organizations`(`id`) ON DELETE cascade,
	`name` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`content` text DEFAULT '' NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`updated_by` text REFERENCES `users`(`id`) ON DELETE set null,
	`created_at` integer DEFAULT (current_timestamp),
	`updated_at` integer DEFAULT (current_timestamp),
	`deleted_at` integer
);
CREATE UNIQUE INDEX IF NOT EXISTS `idx_org_blocks_org_name` ON `org_blocks` (`org_id`,`name`);
CREATE TABLE IF NOT EXISTS `org_block_versions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`block_id` text NOT NULL REFERENCES `org_blocks`(`id`) ON DELETE cascade,
	`version` integer NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`content` text NOT NULL,
	`created_by` text REFERENCES `users`(`id`) ON DELETE set null,
	`created_at` text DEFAULT (current_timestamp) NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS `idx_org_block_versions_block_version` ON `org_block_versions` (`block_id`,`version`);

-- Carbon GPT letterhead (org cgpt), from .skills/cgpt-docs letterhead in cgpt-resources.
INSERT OR IGNORE INTO `org_blocks` (`id`, `org_id`, `name`, `description`, `content`, `version`)
VALUES ('blk_cgpt_letterhead', 'MQowGp-Rb5ppwX14NLMfF', 'letterhead', 'Top of every Carbon GPT letter, LoE and proposal: logo and CGPT Consulting Sdn Bhd entity block. Optional email and phone override the sales contact.', '<div style="display:flex; flex-wrap:wrap; justify-content:space-between; align-items:flex-start; gap:16px 24px; padding-bottom:14px; margin:0 0 28px; border-bottom:2px solid currentColor;">
<img src="https://img.mdpubs.com/org-blocks/cgpt/logo-stacked.png" alt="Carbon GPT" style="width:118px; height:auto; margin:0;" />
<div style="margin-left:auto; max-width:22rem; text-align:right; font-size:12px; line-height:1.6;">
<strong style="display:block; font-size:14px; font-weight:600; margin-bottom:3px;">CGPT Consulting Sdn Bhd</strong>
<span style="opacity:0.7;">SSM 202301016289 (1510211-D)<br />Blok C 1708, Livillas Condominium, Jalan 16/20, 46350 Petaling Jaya, Selangor<br />{{email|sales@carbongpt.ai}} | {{phone|+60 11-6654 9880}}<br />carbongpt.ai</span>
</div>
</div>', 1);
INSERT OR IGNORE INTO `org_block_versions` (`block_id`, `version`, `description`, `content`)
VALUES ('blk_cgpt_letterhead', 1, 'Top of every Carbon GPT letter, LoE and proposal: logo and CGPT Consulting Sdn Bhd entity block. Optional email and phone override the sales contact.', '<div style="display:flex; flex-wrap:wrap; justify-content:space-between; align-items:flex-start; gap:16px 24px; padding-bottom:14px; margin:0 0 28px; border-bottom:2px solid currentColor;">
<img src="https://img.mdpubs.com/org-blocks/cgpt/logo-stacked.png" alt="Carbon GPT" style="width:118px; height:auto; margin:0;" />
<div style="margin-left:auto; max-width:22rem; text-align:right; font-size:12px; line-height:1.6;">
<strong style="display:block; font-size:14px; font-weight:600; margin-bottom:3px;">CGPT Consulting Sdn Bhd</strong>
<span style="opacity:0.7;">SSM 202301016289 (1510211-D)<br />Blok C 1708, Livillas Condominium, Jalan 16/20, 46350 Petaling Jaya, Selangor<br />{{email|sales@carbongpt.ai}} | {{phone|+60 11-6654 9880}}<br />carbongpt.ai</span>
</div>
</div>');

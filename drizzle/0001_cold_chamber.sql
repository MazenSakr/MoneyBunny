CREATE TABLE `merchant_rules` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`key` text NOT NULL,
	`title` text,
	`wallet_id` integer,
	`category_id` integer,
	`account_id` integer,
	`hits` integer DEFAULT 0 NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `merchant_rules_key_unique` ON `merchant_rules` (`key`);--> statement-breakpoint
CREATE TABLE `sms_messages` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`device_id` text NOT NULL,
	`address` text NOT NULL,
	`body` text NOT NULL,
	`received_at` integer NOT NULL,
	`parsed` text NOT NULL,
	`status` text DEFAULT 'new' NOT NULL,
	`entry_id` integer,
	`label` text,
	`created_at` integer NOT NULL,
	`resolved_at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sms_device` ON `sms_messages` (`device_id`);--> statement-breakpoint
CREATE INDEX `sms_status` ON `sms_messages` (`status`);
CREATE TABLE `accounts` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`type` text NOT NULL,
	`icon` text,
	`statement_amount` integer,
	`sort` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	`archived_at` integer
);
--> statement-breakpoint
CREATE TABLE `audit_log` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`table_name` text NOT NULL,
	`row_id` integer NOT NULL,
	`before` text,
	`after` text,
	`at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `categories` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`icon` text NOT NULL,
	`kind` text DEFAULT 'expense' NOT NULL,
	`created_at` integer NOT NULL,
	`archived_at` integer
);
--> statement-breakpoint
CREATE TABLE `contacts` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`created_at` integer NOT NULL,
	`archived_at` integer
);
--> statement-breakpoint
CREATE TABLE `entries` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`type` text NOT NULL,
	`occurred_at` integer NOT NULL,
	`occurred_on` text NOT NULL,
	`recorded_at` integer NOT NULL,
	`amount` integer NOT NULL,
	`wallet_id` integer,
	`category_id` integer,
	`account_id` integer,
	`to_account_id` integer,
	`to_wallet_id` integer,
	`contact_id` integer,
	`loan_id` integer,
	`investment_id` integer,
	`occurrence_id` integer,
	`plan_version_id` integer,
	`parent_entry_id` integer,
	`reverses_entry_id` integer,
	`replaces_entry_id` integer,
	`title` text,
	`note` text,
	`sms_id` integer
);
--> statement-breakpoint
CREATE INDEX `entries_on` ON `entries` (`occurred_on`);--> statement-breakpoint
CREATE INDEX `entries_type` ON `entries` (`type`);--> statement-breakpoint
CREATE INDEX `entries_wallet` ON `entries` (`wallet_id`);--> statement-breakpoint
CREATE TABLE `events` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`kind` text NOT NULL,
	`ref_table` text,
	`ref_id` integer,
	`payload` text,
	`at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `installment_plans` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`total` integer NOT NULL,
	`down_payment` integer DEFAULT 0 NOT NULL,
	`count` integer NOT NULL,
	`wallet_id` integer NOT NULL,
	`category_id` integer,
	`account_id` integer NOT NULL,
	`down_payment_entry_id` integer,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `investments` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`kind` text NOT NULL,
	`wallet_id` integer NOT NULL,
	`account_id` integer NOT NULL,
	`rate_bp` integer NOT NULL,
	`start_date` text NOT NULL,
	`maturity_date` text,
	`payout_every` text,
	`payout_account_id` integer,
	`created_at` integer NOT NULL,
	`closed_at` integer
);
--> statement-breakpoint
CREATE TABLE `loans` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`contact_id` integer NOT NULL,
	`direction` text NOT NULL,
	`wallet_id` integer,
	`due_date` text,
	`note` text,
	`created_at` integer NOT NULL,
	`closed_at` integer
);
--> statement-breakpoint
CREATE TABLE `occurrences` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`schedule_id` integer NOT NULL,
	`due_date` text NOT NULL,
	`seq` integer NOT NULL,
	`expected_amount` integer NOT NULL,
	`status` text NOT NULL,
	`entry_id` integer,
	`pending_entry_id` integer,
	`snoozed_until` text,
	`created_at` integer NOT NULL,
	`resolved_at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `occ_schedule_due` ON `occurrences` (`schedule_id`,`due_date`);--> statement-breakpoint
CREATE INDEX `occ_status` ON `occurrences` (`status`);--> statement-breakpoint
CREATE TABLE `plan_lines` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`plan_version_id` integer NOT NULL,
	`wallet_id` integer NOT NULL,
	`kind` text NOT NULL,
	`value` integer NOT NULL,
	`sort` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE `plan_versions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `postings` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`entry_id` integer NOT NULL,
	`wallet_id` integer,
	`bucket` text,
	`account_id` integer,
	`counter_wallet_id` integer,
	`loan_id` integer,
	`investment_id` integer,
	`amount` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `postings_entry` ON `postings` (`entry_id`);--> statement-breakpoint
CREATE INDEX `postings_wallet` ON `postings` (`wallet_id`,`bucket`);--> statement-breakpoint
CREATE INDEX `postings_account` ON `postings` (`account_id`);--> statement-breakpoint
CREATE TABLE `schedules` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`kind` text NOT NULL,
	`name` text NOT NULL,
	`amount` integer DEFAULT 0 NOT NULL,
	`rule` text NOT NULL,
	`start_date` text NOT NULL,
	`end_date` text,
	`count` integer,
	`mode` text DEFAULT 'confirm' NOT NULL,
	`wallet_id` integer,
	`category_id` integer,
	`account_id` integer,
	`to_account_id` integer,
	`investment_id` integer,
	`installment_plan_id` integer,
	`note` text,
	`created_at` integer NOT NULL,
	`archived_at` integer
);
--> statement-breakpoint
CREATE TABLE `settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `valuations` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`investment_id` integer NOT NULL,
	`on` text NOT NULL,
	`value` integer NOT NULL,
	`reason` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `wallets` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`icon` text NOT NULL,
	`color` text NOT NULL,
	`sort` integer DEFAULT 0 NOT NULL,
	`rollover_to_wallet_id` integer,
	`created_at` integer NOT NULL,
	`archived_at` integer
);

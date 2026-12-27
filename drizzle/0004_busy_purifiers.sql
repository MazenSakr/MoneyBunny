CREATE TABLE `history_txns` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`sms_id` integer NOT NULL,
	`kind` text NOT NULL,
	`occurred_at` integer NOT NULL,
	`occurred_on` text NOT NULL,
	`amount` integer,
	`merchant` text,
	`merchant_key` text,
	`category_id` integer,
	`wallet_id` integer,
	`channel` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `history_sms` ON `history_txns` (`sms_id`);--> statement-breakpoint
CREATE INDEX `history_on` ON `history_txns` (`occurred_on`);--> statement-breakpoint
CREATE INDEX `history_merchant` ON `history_txns` (`merchant_key`);
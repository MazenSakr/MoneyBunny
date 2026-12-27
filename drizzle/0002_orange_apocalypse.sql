ALTER TABLE `accounts` ADD `statement_set_at` integer;--> statement-breakpoint
ALTER TABLE `accounts` ADD `statement_due_date` text;--> statement-breakpoint
ALTER TABLE `merchant_rules` ADD `counter_account_id` integer;
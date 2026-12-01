CREATE TABLE `cardano_addresses` (
	`user_id` text PRIMARY KEY NOT NULL,
	`address` text NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `cardano_invoices` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`payer_id` text,
	`beneficiary` text NOT NULL,
	`quantity` integer NOT NULL,
	`memo` text,
	`state` text DEFAULT 'creating' NOT NULL,
	`instance_id` text,
	`url` text,
	`tx_hash` text,
	`explorer_url` text,
	`error` text,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`payer_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `cardano_invoices_instance_id_unique` ON `cardano_invoices` (`instance_id`);--> statement-breakpoint
CREATE INDEX `cardano_invoices_user` ON `cardano_invoices` (`user_id`);
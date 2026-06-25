CREATE TABLE `listings` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text,
	`category` text,
	`address` text,
	`phone` text,
	`website` text,
	`rating` real,
	`review_count` integer,
	`maps_url` text,
	`raw_data` text,
	`email` text,
	`email_status` text DEFAULT 'pending' NOT NULL,
	`scrape_attempts` integer DEFAULT 0 NOT NULL,
	`email_sent_at` integer,
	`dedupe_key` text NOT NULL,
	`created_at` integer DEFAULT (strftime('%s','now')) NOT NULL,
	`updated_at` integer DEFAULT (strftime('%s','now')) NOT NULL
);

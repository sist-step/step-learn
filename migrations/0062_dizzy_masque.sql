CREATE TABLE `quiz_plays` (
	`item_id` integer PRIMARY KEY NOT NULL,
	`state` text NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`item_id`) REFERENCES `items`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
ALTER TABLE `quiz_items` ADD `auto_close` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `quiz_items` ADD `ranking` integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE `quiz_items` ADD `teams` integer DEFAULT 0 NOT NULL;
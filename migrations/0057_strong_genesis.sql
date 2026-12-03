ALTER TABLE `courses` ADD `slug` text;--> statement-breakpoint
CREATE UNIQUE INDEX `courses_slug` ON `courses` (`slug`);
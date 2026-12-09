CREATE TABLE `course_lockdowns` (
	`course_id` integer PRIMARY KEY NOT NULL,
	`title` text DEFAULT '' NOT NULL,
	`enabled` integer DEFAULT 0 NOT NULL,
	`app_mode` text DEFAULT 'off' NOT NULL,
	`apps` text DEFAULT '[]' NOT NULL,
	`site_mode` text DEFAULT 'off' NOT NULL,
	`sites` text DEFAULT '[]' NOT NULL,
	`locked` integer DEFAULT 0 NOT NULL,
	`lock_message` text DEFAULT '' NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL
);

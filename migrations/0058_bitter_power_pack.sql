CREATE TABLE `course_lockdowns` (
	`course_id` integer PRIMARY KEY NOT NULL,
	`enabled` integer DEFAULT 0 NOT NULL,
	`app_mode` text DEFAULT 'off' NOT NULL,
	`apps` text DEFAULT '[]' NOT NULL,
	`site_mode` text DEFAULT 'off' NOT NULL,
	`sites` text DEFAULT '[]' NOT NULL,
	`locked` integer DEFAULT 0 NOT NULL,
	`lock_message` text DEFAULT '' NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`course_id`) REFERENCES `courses`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "course_lockdowns_app_mode" CHECK("course_lockdowns"."app_mode" IN ('off', 'allow', 'block')),
	CONSTRAINT "course_lockdowns_site_mode" CHECK("course_lockdowns"."site_mode" IN ('off', 'allow', 'block'))
);
--> statement-breakpoint
CREATE INDEX `course_lockdowns_enabled` ON `course_lockdowns` (`enabled`);
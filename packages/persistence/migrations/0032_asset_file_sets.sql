CREATE TABLE `asset_file_set` (
	`id` text PRIMARY KEY NOT NULL,
	`asset_id` text NOT NULL,
	`name` text NOT NULL,
	`name_key` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`asset_id`) REFERENCES `asset`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `asset_file_set_name_unique` ON `asset_file_set` (`asset_id`,`name_key`);--> statement-breakpoint
CREATE TABLE `asset_file_set_member` (
	`set_id` text NOT NULL,
	`file_id` text NOT NULL,
	PRIMARY KEY(`set_id`, `file_id`),
	FOREIGN KEY (`set_id`) REFERENCES `asset_file_set`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`file_id`) REFERENCES `file`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `asset_file_set_member_file_idx` ON `asset_file_set_member` (`file_id`);
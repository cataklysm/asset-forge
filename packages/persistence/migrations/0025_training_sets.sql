CREATE TABLE `training_set` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`name_key` text NOT NULL,
	`description` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `training_set_name_key_unique` ON `training_set` (`name_key`);--> statement-breakpoint
CREATE TABLE `training_set_member` (
	`set_id` text NOT NULL,
	`file_id` text NOT NULL,
	`position` integer NOT NULL,
	`added_at` text NOT NULL,
	PRIMARY KEY(`set_id`, `file_id`),
	FOREIGN KEY (`set_id`) REFERENCES `training_set`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`file_id`) REFERENCES `file`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `training_set_member_file_id_idx` ON `training_set_member` (`file_id`);
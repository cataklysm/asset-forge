CREATE TABLE `file_caption` (
	`file_id` text PRIMARY KEY NOT NULL,
	`text` text NOT NULL,
	`origin` text NOT NULL,
	`provider_name` text,
	`model` text,
	`prompt_name` text,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`file_id`) REFERENCES `file`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `file_caption_proposal` (
	`file_id` text PRIMARY KEY NOT NULL,
	`text` text NOT NULL,
	`provider_name` text NOT NULL,
	`model` text NOT NULL,
	`prompt_name` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`file_id`) REFERENCES `file`(`id`) ON UPDATE no action ON DELETE cascade
);

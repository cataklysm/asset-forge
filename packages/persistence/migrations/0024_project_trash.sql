ALTER TABLE `project` ADD `deleted_at` text;--> statement-breakpoint
CREATE INDEX `project_deleted_at_idx` ON `project` (`deleted_at`);
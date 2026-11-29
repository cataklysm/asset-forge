ALTER TABLE `job` ADD `operation_id` text;--> statement-breakpoint
ALTER TABLE `job` ADD `operation_name` text;--> statement-breakpoint
CREATE INDEX `job_operation_id_idx` ON `job` (`operation_id`,`created_at`,`id`);
ALTER TABLE `asset` ADD `deleted_at` text;--> statement-breakpoint
CREATE INDEX `asset_deleted_at_idx` ON `asset` (`deleted_at`);
CREATE TABLE `duplicate_control` (
	`id` integer PRIMARY KEY NOT NULL,
	`paused` integer DEFAULT 0 NOT NULL,
	`revision` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE `duplicate_ignored` (
	`low` text NOT NULL,
	`high` text NOT NULL,
	PRIMARY KEY(`low`, `high`)
);
--> statement-breakpoint
CREATE TABLE `image_fingerprint` (
	`sha256` text NOT NULL,
	`version` integer NOT NULL,
	`state` text NOT NULL,
	`width` integer,
	`height` integer,
	`phash` text,
	`dhash` text,
	`color_histogram` text,
	PRIMARY KEY(`sha256`, `version`)
);
--> statement-breakpoint
CREATE INDEX `image_fingerprint_state_idx` ON `image_fingerprint` (`version`,`state`);
--> statement-breakpoint
INSERT INTO duplicate_control(id,paused,revision) VALUES(1,0,0);
--> statement-breakpoint
CREATE TRIGGER duplicate_file_insert AFTER INSERT ON file BEGIN
  UPDATE duplicate_control SET revision=revision+1 WHERE id=1;
END;
--> statement-breakpoint
CREATE TRIGGER duplicate_file_update AFTER UPDATE OF sha256,kind,status,deleted_at,asset_id,original_name,width,height,size_bytes ON file BEGIN
  UPDATE duplicate_control SET revision=revision+1 WHERE id=1;
END;
--> statement-breakpoint
CREATE TRIGGER duplicate_file_delete AFTER DELETE ON file BEGIN
  UPDATE duplicate_control SET revision=revision+1 WHERE id=1;
END;
--> statement-breakpoint
CREATE TRIGGER duplicate_asset_update AFTER UPDATE OF name,deleted_at ON asset BEGIN
  UPDATE duplicate_control SET revision=revision+1 WHERE id=1;
END;
--> statement-breakpoint
CREATE TRIGGER duplicate_fingerprint_update AFTER UPDATE ON image_fingerprint BEGIN
  UPDATE duplicate_control SET revision=revision+1 WHERE id=1;
END;
--> statement-breakpoint
CREATE TRIGGER duplicate_ignored_insert AFTER INSERT ON duplicate_ignored BEGIN
  UPDATE duplicate_control SET revision=revision+1 WHERE id=1;
END;
--> statement-breakpoint
CREATE TRIGGER duplicate_ignored_delete AFTER DELETE ON duplicate_ignored BEGIN
  UPDATE duplicate_control SET revision=revision+1 WHERE id=1;
END;

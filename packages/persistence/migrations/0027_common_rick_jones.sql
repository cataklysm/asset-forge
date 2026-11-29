-- Hand-edited: drops the asset description. The generated DROP COLUMN is followed by a hand-written
-- recreate of the FTS5 table `asset_search` without its `description` column (0004 created it by hand,
-- so the snapshot does not know it); the map is emptied and the derived-data step rebuilds the index.
ALTER TABLE `asset` DROP COLUMN `description`;--> statement-breakpoint
DROP TABLE `asset_search`;--> statement-breakpoint
DELETE FROM `asset_search_map`;--> statement-breakpoint
CREATE VIRTUAL TABLE `asset_search` USING fts5(name, tags, file_names, tokenize = 'unicode61 remove_diacritics 2', prefix = '2 3');

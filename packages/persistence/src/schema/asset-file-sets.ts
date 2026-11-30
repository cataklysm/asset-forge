import { index, primaryKey, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { asset } from './assets.js';
import { file } from './files.js';

/** Grouping metadata; deleting an asset deletes its sets. */
export const assetFileSet = sqliteTable(
  'asset_file_set',
  {
    id: text('id').primaryKey(),
    assetId: text('asset_id')
      .notNull()
      .references(() => asset.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    nameKey: text('name_key').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (table) => [uniqueIndex('asset_file_set_name_unique').on(table.assetId, table.nameKey)],
);

/** A file may belong to several sets; purging it removes all memberships. */
export const assetFileSetMember = sqliteTable(
  'asset_file_set_member',
  {
    setId: text('set_id')
      .notNull()
      .references(() => assetFileSet.id, { onDelete: 'cascade' }),
    fileId: text('file_id')
      .notNull()
      .references(() => file.id, { onDelete: 'cascade' }),
  },
  (table) => [
    primaryKey({ columns: [table.setId, table.fileId] }),
    index('asset_file_set_member_file_idx').on(table.fileId),
  ],
);

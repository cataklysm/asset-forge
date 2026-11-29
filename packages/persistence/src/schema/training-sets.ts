import { index, integer, primaryKey, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { file } from './files.js';

// The training sets: named, ordered lists of files that are exported into a folder.

/** A training set. `name_key` is the case-folded name and keeps names unique regardless of case. */
export const trainingSet = sqliteTable(
  'training_set',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    nameKey: text('name_key').notNull(),
    description: text('description').notNull(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [uniqueIndex('training_set_name_key_unique').on(table.nameKey)],
);

/** A member of a training set; `position` orders the members of one set. A purged file leaves its sets. */
export const trainingSetMember = sqliteTable(
  'training_set_member',
  {
    setId: text('set_id')
      .notNull()
      .references(() => trainingSet.id, { onDelete: 'cascade' }),
    fileId: text('file_id')
      .notNull()
      .references(() => file.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    addedAt: text('added_at').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.setId, table.fileId] }),
    index('training_set_member_file_id_idx').on(table.fileId),
  ],
);

import { index, integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core';

/** Content-addressed, algorithm-versioned cache; unavailable images are not retried in a loop. */
export const imageFingerprint = sqliteTable(
  'image_fingerprint',
  {
    sha256: text('sha256').notNull(),
    version: integer('version').notNull(),
    state: text('state').notNull(),
    width: integer('width'),
    height: integer('height'),
    phash: text('phash'),
    dhash: text('dhash'),
    colorHistogram: text('color_histogram'),
  },
  (table) => [
    primaryKey({ columns: [table.sha256, table.version] }),
    index('image_fingerprint_state_idx').on(table.version, table.state),
  ],
);
/** Workspace-local scanner controls and catalog invalidation stamp. */
export const duplicateControl = sqliteTable('duplicate_control', {
  id: integer('id').primaryKey(),
  paused: integer('paused').notNull().default(0),
  revision: integer('revision').notNull().default(0),
});
/** A user dismissed a pair of contents, independent of filename and asset placement. */
export const duplicateIgnored = sqliteTable(
  'duplicate_ignored',
  { low: text('low').notNull(), high: text('high').notNull() },
  (table) => [primaryKey({ columns: [table.low, table.high] })],
);

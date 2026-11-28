# Writing migrations

The workspace database is SQLite, migrated by Drizzle from `packages/persistence/migrations/`. Generate a
migration with `pnpm --filter @assetforge/persistence db:generate` after a schema change, then review it by hand
before you commit it. Every migration gets a test in `packages/persistence/test/migration-<nnnn>.test.ts`.

## Drizzle runs every migration in one transaction

`PRAGMA foreign_keys=OFF` is a no-op inside a transaction, so foreign keys stay on for the whole migration. The
connection switches them on when it opens (`open-database.ts`). Remove any `PRAGMA foreign_keys` lines that
`drizzle-kit generate` emits (see the header of `0001`).

## Rebuilding a table that cascade children reference

With foreign keys on, `DROP TABLE <parent>` runs an implicit `DELETE`. That `DELETE` fires every
`ON DELETE CASCADE` of the child tables and empties them. A rebuild of such a parent therefore has to follow the
order of `0018_generation_provider_kind.sql`:

1. Create `__new_<parent>` and copy every row into it.
2. Park each child table in a plain copy (`CREATE TABLE __park_<child> AS SELECT ...`).
3. Drop the child tables, then the parent.
4. Rename `__new_<parent>` and recreate its indexes.
5. Recreate the child tables with their original definitions and indexes.
6. Copy the parked rows back. Every insert is checked against the foreign keys.
7. Drop the parked copies.

A rebuild needs no parking if nothing references the table while it is dropped. In `0001`, `file_move` is
created after `file` is rebuilt for that reason.

## Review what `db:generate` emits

The generator compares the schema with the last snapshot in `meta/`. It can emit rebuilds of tables you did not
touch. Cut its output down to the change you made:

- For `0016` it wanted to rebuild `generation` as well. The migration was cut down to the single
  `ALTER TABLE file ADD duration_ms`.
- `0018` was written by hand because the snapshot already held the new `CHECK`, so the generator emitted nothing.
  Its snapshot is the `0017` snapshot with a new id.

Start every hand-edited migration with a comment that says what was changed and why.

## FTS tables are hand-written

Drizzle does not model virtual tables. The FTS5 table `asset_search` was added by hand at the end of `0004`.
Only its row map `asset_search_map` is in the schema. A change to the index definition is therefore a hand-written
migration too.

## Derived data

Some stored data is derived from rows instead of migrated: the file kind, the MIME type of a video, the cleaned tags
and waiting proposals, and the search index. The derived-data step on workspace open
(`packages/persistence/src/derived-data.ts`) recomputes all of it once whenever the stored stamp differs from
`DERIVED_DATA_VERSION`.

Raise `DERIVED_DATA_VERSION` when any of these change:

- the extension lists in `packages/core/src/media-types.ts`
- the searchable text
- the index definition
- the tag cleaning rule, when stored rows must follow it

Each batch is its own transaction, and the stamp is written last. An interrupted run keeps the old stamp and starts
over on the next open.

## The backup before an update

`migrateWithBackup` (`packages/persistence/src/migrate-with-backup.ts`) runs before Drizzle's migrator. It only
makes a backup when the database file already existed and at least one migration is pending (`migration-state.ts`).
A new or up-to-date database gets no backup, and the derived-data step never asks for one.

- **Name:** the database is copied beside itself through better-sqlite3's online backup, as
  `<database file>.backup-<appliedCount>-<yyyymmddhhmmss>` (UTC). The copy is first written as `.tmp` and renamed
  when complete. The naming rules are in `database-backup.ts`.
- **Reuse:** if a finished backup with the same applied count already exists, it is used instead of a new copy.
- **Cleanup:** leftover `.tmp` files are removed on every open.
- **Retention:** after a successful migration, the newest `BACKUP_KEEP_COUNT` (3) backups are kept. The backup of
  the running migration is never deleted.
- **Backup fails:** the open is refused before anything is migrated (`The database could not be backed up before the update`).
- **Migration fails:** Drizzle rolls it back and the open answers `The database update failed. Nothing was changed`.
  The backup stays and nothing is restored automatically.

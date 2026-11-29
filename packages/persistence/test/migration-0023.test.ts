import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { MIGRATIONS_FOLDER, openWorkspaceDatabase } from '../src/index.js';
import { migrationsUpTo } from './migrations-folder.js';

const TS = '2026-11-29T10:00:00.000Z';
const TYPE = '33333333-3333-4333-8333-333333333333';
const ASSET = '44444444-4444-4444-8444-444444444444';
let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'af-migration23-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

test('assets get a deletion time and an index for the trash listing', async () => {
  const folder = await migrationsUpTo(join(dir, 'before'), 22);
  const path = join(dir, 'workspace.sqlite');
  const old = await openWorkspaceDatabase(path, folder);
  await old.close();
  const seed = new Database(path);
  try {
    seed
      .prepare("INSERT INTO asset_type (id, key, name, sort_order, built_in) VALUES (?, 'k', 'Kind', 1, 0)")
      .run(TYPE);
    seed
      .prepare(
        "INSERT INTO asset (id, name, type_id, description, status, created_at, updated_at) VALUES (?, 'Oak', ?, '', 'draft', ?, ?)",
      )
      .run(ASSET, TYPE, TS, TS);
  } finally {
    seed.close();
  }

  const upgraded = await openWorkspaceDatabase(path, MIGRATIONS_FOLDER);
  await upgraded.close();

  const raw = new Database(path, { readonly: true });
  try {
    expect(raw.prepare('SELECT deleted_at AS deletedAt FROM asset WHERE id = ?').get(ASSET)).toEqual({
      deletedAt: null,
    });
    const index = raw
      .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'asset_deleted_at_idx'")
      .get();
    expect(index).toEqual({ name: 'asset_deleted_at_idx' });
  } finally {
    raw.close();
  }
});

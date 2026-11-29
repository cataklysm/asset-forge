import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { MIGRATIONS_FOLDER, openWorkspaceDatabase } from '../src/index.js';
import { migrationsUpTo } from './migrations-folder.js';

const TS = '2026-11-29T10:00:00.000Z';
const PROJECT = '55555555-5555-4555-8555-555555555555';
let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'af-migration24-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

test('projects get a deletion time and an index for the trash listing', async () => {
  const folder = await migrationsUpTo(join(dir, 'before'), 23);
  const path = join(dir, 'workspace.sqlite');
  const old = await openWorkspaceDatabase(path, folder);
  await old.close();
  const seed = new Database(path);
  try {
    seed
      .prepare(
        "INSERT INTO project (id, name, description, status, created_at, updated_at) VALUES (?, 'Game', '', 'active', ?, ?)",
      )
      .run(PROJECT, TS, TS);
  } finally {
    seed.close();
  }

  const upgraded = await openWorkspaceDatabase(path, MIGRATIONS_FOLDER);
  expect(await upgraded.projects.get(PROJECT)).toMatchObject({ id: PROJECT, deletedAt: null });
  await upgraded.close();

  const raw = new Database(path, { readonly: true });
  try {
    const index = raw
      .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'project_deleted_at_idx'")
      .get();
    expect(index).toEqual({ name: 'project_deleted_at_idx' });
  } finally {
    raw.close();
  }
});

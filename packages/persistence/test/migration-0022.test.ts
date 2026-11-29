import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { MIGRATIONS_FOLDER, openWorkspaceDatabase } from '../src/index.js';
import { migrationsUpTo } from './migrations-folder.js';

const TS = '2026-11-28T10:00:00.000Z';
const STORAGE = '11111111-1111-4111-8111-111111111111';
const FILE = '22222222-2222-4222-8222-222222222222';
let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'af-migration22-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

/**
 * The stored SQL of every table, by name.
 *
 * @param path the database file
 * @returns the map of table name to SQL
 */
function tableSql(path: string): Map<string, string> {
  const raw = new Database(path, { readonly: true });
  try {
    const rows = raw.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'table'").all() as {
      name: string;
      sql: string;
    }[];
    return new Map(rows.map((row) => [row.name, row.sql]));
  } finally {
    raw.close();
  }
}

test('image captions tables', async () => {
  const folder = await migrationsUpTo(join(dir, 'before'), 22);
  const path = join(dir, 'workspace.sqlite');
  const old = await openWorkspaceDatabase(path, folder);
  await old.close();
  const before = tableSql(path);
  expect(before.has('file_caption')).toBe(false);

  const upgraded = await openWorkspaceDatabase(path, await migrationsUpTo(join(dir, 'after'), 23));
  await upgraded.close();
  const after = tableSql(path);
  expect(after.has('file_caption')).toBe(true);
  expect(after.has('file_caption_proposal')).toBe(true);
  expect([...after.keys()].sort()).toEqual([...before.keys(), 'file_caption', 'file_caption_proposal'].sort());
  for (const [name, sql] of before) expect(after.get(name), name).toBe(sql);

  const raw = new Database(path);
  try {
    raw.pragma('foreign_keys = ON');
    raw.prepare('INSERT INTO storage (id, kind, created_at) VALUES (?, ?, ?)').run(STORAGE, 'workspace_root', TS);
    raw
      .prepare(
        `INSERT INTO file (id, storage_id, original_name, relative_path, mime_type, size_bytes, sha256, kind, status, imported_at)
         VALUES (?, ?, 'a.png', 'inbox/a.png', 'image/png', 1, ?, 'image', 'complete', ?)`,
      )
      .run(FILE, STORAGE, 'a'.repeat(64), TS);
    raw
      .prepare(
        "INSERT INTO file_caption (file_id, text, origin, provider_name, model, prompt_name, updated_at) VALUES (?, 'An oak.', 'manual', NULL, NULL, NULL, ?)",
      )
      .run(FILE, TS);
    raw
      .prepare(
        "INSERT INTO file_caption_proposal (file_id, text, provider_name, model, prompt_name, created_at) VALUES (?, 'A tree.', 'Local', 'qwen', 'Default', ?)",
      )
      .run(FILE, TS);
    raw.prepare('DELETE FROM file WHERE id = ?').run(FILE);
    expect(raw.prepare('SELECT count(*) AS n FROM file_caption').get()).toEqual({ n: 0 });
    expect(raw.prepare('SELECT count(*) AS n FROM file_caption_proposal').get()).toEqual({ n: 0 });
  } finally {
    raw.close();
  }
});

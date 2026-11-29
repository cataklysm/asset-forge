import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { MIGRATIONS_FOLDER, openWorkspaceDatabase } from '../src/index.js';
import { migrationsUpTo } from './migrations-folder.js';

const TS = '2026-11-29T10:00:00.000Z';
const STORAGE = '11111111-1111-4111-8111-111111111111';
const FILE = '22222222-2222-4222-8222-222222222222';
const SET = '33333333-3333-4333-8333-333333333333';
let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'af-migration25-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** Opens a database at 0024 holding one complete file, then migrates it to the shipped state. */
async function migratedWithFile(): Promise<string> {
  const path = join(dir, 'workspace.sqlite');
  const old = await openWorkspaceDatabase(path, await migrationsUpTo(join(dir, 'before'), 24));
  await old.storages.ensurePrimary({ id: STORAGE, createdAt: TS });
  await old.files.insertPending({
    id: FILE,
    storageId: STORAGE,
    originalName: 'a.png',
    relativePath: `inbox/${FILE}/a.png`,
    mimeType: 'image/png',
    importedAt: TS,
    kind: 'image',
  });
  await old.files.markComplete(FILE, { sizeBytes: 1, sha256: 'a'.repeat(64), width: null, height: null });
  await old.close();
  const upgraded = await openWorkspaceDatabase(path, MIGRATIONS_FOLDER);
  await upgraded.close();
  return path;
}

test('the two tables and the file index exist with their columns', async () => {
  const path = await migratedWithFile();
  const raw = new Database(path, { readonly: true });
  try {
    const columns = (table: string) =>
      (raw.prepare(`pragma table_info(${table})`).all() as { name: string }[]).map((row) => row.name);
    expect(columns('training_set')).toEqual(['id', 'name', 'name_key', 'description', 'created_at', 'updated_at']);
    expect(columns('training_set_member')).toEqual(['set_id', 'file_id', 'position', 'added_at']);
    const indexes = (
      raw.prepare("select name from sqlite_master where type = 'index'").all() as { name: string }[]
    ).map((row) => row.name);
    expect(indexes).toContain('training_set_member_file_id_idx');
    expect(indexes).toContain('training_set_name_key_unique');
  } finally {
    raw.close();
  }
});

test('a member of an unknown file is refused', async () => {
  const path = await migratedWithFile();
  const raw = new Database(path);
  raw.pragma('foreign_keys = ON');
  try {
    raw.prepare("insert into training_set values (?, 'S', 's', '', ?, ?)").run(SET, TS, TS);
    expect(() =>
      raw
        .prepare('insert into training_set_member values (?, ?, 1, ?)')
        .run(SET, '99999999-9999-4999-8999-999999999999', TS),
    ).toThrow(/FOREIGN KEY/);
  } finally {
    raw.close();
  }
});

test('purging a file deletes its member rows; deleting a set never deletes a file', async () => {
  const path = await migratedWithFile();
  const db = await openWorkspaceDatabase(path, MIGRATIONS_FOLDER);
  try {
    await db.trainingSets.insert({ id: SET, name: 'S', nameKey: 's', description: '', now: TS });
    await db.trainingSets.addMembers({ setId: SET, fileIds: [FILE], now: TS, max: 10 });
    await db.trainingSets.remove(SET);
    expect(await db.files.get(FILE)).not.toBeNull();

    await db.trainingSets.insert({ id: SET, name: 'S', nameKey: 's', description: '', now: TS });
    await db.trainingSets.addMembers({ setId: SET, fileIds: [FILE], now: TS, max: 10 });
    await db.fileMoves.begin({
      fileId: FILE,
      kind: 'trash',
      targetRelativePath: '.assetforge/trash/' + FILE + '_a.png',
      targetAssetId: null,
      targetRole: null,
      createdAt: TS,
    });
    await db.fileMoves.commit(FILE);
    await db.files.purge(FILE, TS);
    expect(await db.trainingSets.memberStates(SET)).toEqual([]);
    expect(await db.trainingSets.get(SET)).toMatchObject({ memberCount: 0 });
  } finally {
    await db.close();
  }
});

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { expect, it } from 'vitest';
import { openWorkspaceDatabase, MIGRATIONS_FOLDER } from '../src/index.js';
import { migrationsUpTo } from './migrations-folder.js';

const TYPE_ID = '11111111-1111-4111-8111-111111111111';
const ASSET_ID = '22222222-2222-4222-8222-222222222222';
const TS = '2026-01-01T00:00:00.000Z';

it('drops the asset description, keeps the asset and rebuilds the search index without it', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'af-migration27-'));
  const path = join(directory, 'workspace.sqlite');
  const before = await openWorkspaceDatabase(path, await migrationsUpTo(join(directory, 'before'), 27));
  await before.close();
  const raw = new Database(path);
  raw
    .prepare(`insert into asset_type (id, key, name, sort_order, built_in) values (?, 'migration-prop', 'Prop', 99, 0)`)
    .run(TYPE_ID);
  raw
    .prepare(
      `insert into asset (id, name, type_id, description, status, created_at, updated_at)
       values (?, 'Lantern', ?, 'glowing', 'draft', ?, ?)`,
    )
    .run(ASSET_ID, TYPE_ID, TS, TS);
  raw.close();

  const database = await openWorkspaceDatabase(path, MIGRATIONS_FOLDER);
  try {
    await database.ensureDerivedData();
    expect(await database.assets.get(ASSET_ID)).toMatchObject({ name: 'Lantern', status: 'draft' });
    const found = async (query: string) =>
      (await database.assets.list({ query, offset: 0, limit: 10 })).items.map((asset) => asset.name);
    await expect(found('lantern')).resolves.toEqual(['Lantern']);
    await expect(found('glowing')).resolves.toEqual([]);
  } finally {
    await database.close();
  }
  const after = new Database(path, { readonly: true });
  try {
    const columns = after.prepare('select name from pragma_table_info(?)').all('asset') as { name: string }[];
    expect(columns.map((column) => column.name)).not.toContain('description');
  } finally {
    after.close();
  }
  await rm(directory, { recursive: true, force: true });
});

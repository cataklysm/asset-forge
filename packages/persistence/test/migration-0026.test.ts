import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { openWorkspaceDatabase, MIGRATIONS_FOLDER } from '../src/index.js';
import { migrationsUpTo } from './migrations-folder.js';

it('upgrades an existing library additively and resumes content-addressed backfill and decisions on reopen', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'af-migration26-'));
  const path = join(directory, 'workspace.sqlite');
  let database = await openWorkspaceDatabase(path, await migrationsUpTo(join(directory, 'before'), 26));
  const storage = '11111111-1111-4111-8111-111111111111';
  const id = '22222222-2222-4222-8222-222222222222';
  try {
    await database.storages.ensurePrimary({ id: storage, createdAt: new Date().toISOString() });
    await database.files.insertPending({
      id,
      storageId: storage,
      relativePath: `inbox/${id}/a.png`,
      originalName: 'a.png',
      kind: 'image',
      mimeType: 'image/png',
      importedAt: new Date().toISOString(),
    });
    await database.files.markComplete(id, { sizeBytes: 42, sha256: 'a'.repeat(64), width: 800, height: 600 });
    const before = await database.files.get(id);
    await database.close();
    database = await openWorkspaceDatabase(path, MIGRATIONS_FOLDER);
    expect(await database.files.get(id)).toEqual(before);
    await database.duplicates.prepare();
    expect(await database.duplicates.pending()).toHaveLength(1);
    await database.duplicates.setPaused(true);
    await database.duplicates.ignore('a'.repeat(64), 'b'.repeat(64), true);
    await database.close();
    database = await openWorkspaceDatabase(path, MIGRATIONS_FOLDER);
    expect(await database.duplicates.stats()).toMatchObject({ total: 1, pending: 1, paused: true });
    expect(await database.files.get(id)).toEqual(before);
  } finally {
    await database.close();
    await rm(directory, { recursive: true, force: true });
  }
});

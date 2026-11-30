import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { WorkspaceDatabase } from '@assetforge/core';
import { MIGRATIONS_FOLDER, openWorkspaceDatabase } from '../src/index.js';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const now = '2026-11-30T14:00:00.000Z';
let folder: string;
let db: WorkspaceDatabase;

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'af-file-sets-'));
  db = await openWorkspaceDatabase(join(folder, 'workspace.db'), MIGRATIONS_FOLDER);
  await db.storages.ensurePrimary({ id: id(1), createdAt: now });
  await db.assetTypes.insertMissing([
    { id: id(2), key: 'test', name: 'Test', sortOrder: 0, builtIn: false, defaultWorkflowTemplateId: null },
  ]);
  for (const assetId of [id(10), id(11)]) {
    await db.assets.insert({
      id: assetId,
      name: assetId,
      typeId: id(2),
      status: 'draft',
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    });
  }
  for (const [fileId, assetId] of [
    [id(20), id(10)],
    [id(21), id(10)],
    [id(22), id(11)],
  ] as const) {
    await db.files.insertPending({
      id: fileId,
      storageId: id(1),
      originalName: `${fileId}.png`,
      relativePath: fileId,
      mimeType: 'image/png',
      importedAt: now,
      kind: 'image',
    });
    await db.files.markComplete(fileId, { sizeBytes: 1, sha256: 'a'.repeat(64), width: 1, height: 1 });
    await db.files.setPlacement(fileId, { assetId, role: 'reference', relativePath: fileId });
  }
});

afterEach(async () => {
  await db.close();
  await rm(folder, { recursive: true, force: true });
});

const create = (n: number, name = 'Shoot May', assetId = id(10)) =>
  db.fileSets.create({ id: id(n), assetId, name, nameKey: name.toLowerCase(), now });
const list = (setId: string, assetId = id(10)) =>
  db.files.list({ scope: { kind: 'asset', assetId }, fileSetId: setId, limit: 100, offset: 0 });

it('persists overlapping sets and filters the complete paginated list within its asset', async () => {
  await create(30);
  await create(31, 'Favourites');
  expect(await db.fileSets.addFiles(id(30), [id(20), id(21)])).toBe(2);
  expect(await db.fileSets.addFiles(id(30), [id(20)])).toBe(0);
  await db.fileSets.addFiles(id(31), [id(21)]);
  expect((await list(id(30))).items.map((file) => file.id).sort()).toEqual([id(20), id(21)]);
  expect((await list(id(31))).items.map((file) => file.id)).toEqual([id(21)]);
  expect((await list(id(30), id(11))).total).toBe(0);
  const page = await db.files.list({
    scope: { kind: 'asset', assetId: id(10) },
    fileSetId: id(30),
    limit: 1,
    offset: 1,
  });
  expect(page).toMatchObject({ total: 2, items: [expect.any(Object)] });
  await db.close();
  db = await openWorkspaceDatabase(join(folder, 'workspace.db'), MIGRATIONS_FOLDER);
  expect(await db.fileSets.list(id(10))).toEqual(
    expect.arrayContaining([expect.objectContaining({ id: id(30), fileCount: 2 })]),
  );
  await db.fileSets.removeFiles(id(30), [id(21)]);
  expect((await list(id(30))).total).toBe(1);
  expect((await list(id(31))).items.map((file) => file.id)).toEqual([id(21)]);
});

it('rejects a mixed-asset batch atomically and leaves roles and tags untouched', async () => {
  await create(30);
  await expect(db.fileSets.addFiles(id(30), [id(20), id(22)])).rejects.toThrow();
  expect((await list(id(30))).total).toBe(0);
  await db.fileSets.addFiles(id(30), [id(20)]);
  expect(await db.files.get(id(20))).toMatchObject({ assetId: id(10), role: 'reference', tags: [] });
});

it('renames sets, refuses duplicate names within an asset, and deletes only the grouping', async () => {
  await create(30);
  await create(31, 'Favourites');
  await create(32, 'Shoot May', id(11));
  await expect(create(33)).rejects.toThrow();
  await expect(db.fileSets.rename(id(31), 'SHOOT MAY', 'shoot may')).rejects.toThrow();
  await db.fileSets.rename(id(30), 'Shoot June', 'shoot june');
  await db.fileSets.addFiles(id(30), [id(20)]);
  expect(await db.fileSets.removeFiles(id(30), [id(20)])).toBe(1);
  await db.fileSets.addFiles(id(30), [id(20)]);
  await db.fileSets.remove(id(30));
  expect(await db.files.get(id(20))).toMatchObject({ deletedAt: null, assetId: id(10) });
  expect((await list(id(30))).total).toBe(0);
});

it('hides trashed members and restores their memberships with the files', async () => {
  await create(30);
  await db.fileSets.addFiles(id(30), [id(20)]);
  await db.fileMoves.begin({
    fileId: id(20),
    kind: 'trash',
    targetRelativePath: 'trash/image.png',
    targetAssetId: null,
    targetRole: null,
    createdAt: now,
  });
  await db.fileMoves.commit(id(20));
  expect((await list(id(30))).total).toBe(0);
  expect((await db.fileSets.list(id(10)))[0]!.fileCount).toBe(0);
  await db.fileMoves.begin({
    fileId: id(20),
    kind: 'restore',
    targetRelativePath: 'assets/image.png',
    targetAssetId: id(10),
    targetRole: 'reference',
    createdAt: now,
  });
  await db.fileMoves.commit(id(20));
  expect((await list(id(30))).total).toBe(1);
});

it('preserves sets through an asset merge and combines equally named sets', async () => {
  await create(30);
  await create(31, 'Shoot May', id(11));
  await create(32, 'Favourites');
  await db.fileSets.addFiles(id(30), [id(20)]);
  await db.fileSets.addFiles(id(31), [id(22)]);
  await db.fileSets.addFiles(id(32), [id(21)]);
  for (const fileId of [id(20), id(21)])
    await db.files.setPlacement(fileId, { assetId: id(11), role: 'reference', relativePath: fileId });
  expect(await db.assets.merge({ sourceId: id(10), targetId: id(11), now })).toBe('merged');
  expect((await list(id(31), id(11))).total).toBe(2);
  expect((await list(id(32), id(11))).total).toBe(1);
});

it('routes set reads and membership writes through the background database workers', async () => {
  await db.close();
  db = await openWorkspaceDatabase(join(folder, 'workspace.db'), MIGRATIONS_FOLDER, {
    databaseWorkerUrl: new URL('../.test-build/database-worker.mjs', import.meta.url),
  });
  await create(30);
  await db.fileSets.addFiles(id(30), [id(20)]);
  expect((await db.fileSets.list(id(10)))[0]).toMatchObject({ fileCount: 1 });
  expect((await list(id(30))).total).toBe(1);
  await db.fileSets.rename(id(30), 'Renamed', 'renamed');
  expect(await db.fileSets.get(id(30))).toMatchObject({ name: 'Renamed' });
  await expect(db.fileSets.addFiles(id(30), [id(22)])).rejects.toMatchObject({ code: 'invalid_operation' });
  expect(await db.fileSets.removeFiles(id(30), [id(20)])).toBe(1);
  await db.fileSets.remove(id(30));
  expect(await db.fileSets.list(id(10))).toEqual([]);
});

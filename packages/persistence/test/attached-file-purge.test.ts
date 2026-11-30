import { afterEach, beforeEach, expect, it } from 'vitest';
import { IMAGE_GENERATE_JOB } from '@assetforge/contracts';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { sweepTrash } from '@assetforge/core';
import { LocalFileSystemStorage } from '../../storage/src/local-storage.js';
import { MIGRATIONS_FOLDER, openWorkspaceDatabase } from '../src/index.js';
import { addAsset, addFile, closeFixture, openFixture, TS, uuid, type Fixture } from './asset-trash-fixtures.js';

let fixture: Fixture;
const assetId = uuid(800);
beforeEach(async () => {
  fixture = await openFixture();
  await addAsset(fixture, assetId, 'Trashed asset');
});
afterEach(async () => closeFixture(fixture));

/** @returns an attached complete file and its expected purge placement */
async function attached() {
  const id = await addFile(fixture, 'image.png', { assetId, role: 'reference' });
  const file = (await fixture.db.files.get(id))!;
  return { id, assetId, relativePath: file.relativePath, purgedAt: TS };
}

it('atomically deletes dependencies and records the original path without a move', async () => {
  const input = await attached();
  await fixture.db.tags.addToFile({
    fileId: input.id,
    name: 'metal',
    displayName: 'Metal',
    origin: 'manual',
    newId: fixture.newId(),
    now: TS,
  });
  await fixture.db.assets.setCover(assetId, input.id, TS);
  await fixture.db.assets.trash(assetId, TS);
  expect(await fixture.db.files.purgeAttached(input)).toBe(true);
  expect(await fixture.db.files.get(input.id)).toBeNull();
  expect(await fixture.db.fileMoves.list()).toEqual([]);
  expect(await fixture.db.files.listPurgePaths()).toEqual([{ fileId: input.id, relativePath: input.relativePath }]);
  expect(fixture.handle.prepare('select * from file_tag').all()).toEqual([]);
  expect(fixture.handle.prepare('select * from tag').all()).toEqual([]);
  expect(fixture.handle.pragma('foreign_key_check')).toEqual([]);
});

it('leaves live assets, changed paths, changed owners, pending files and unknown files untouched', async () => {
  const input = await attached();
  expect(await fixture.db.files.purgeAttached(input)).toBe(false);
  await fixture.db.assets.trash(assetId, TS);
  for (const changed of [{ relativePath: 'inbox/other.png' }, { assetId: uuid(999) }, { id: uuid(998) }]) {
    expect(await fixture.db.files.purgeAttached({ ...input, ...changed })).toBe(false);
  }
  const pending = await addFile(fixture, 'pending.png', { assetId, role: 'reference' }, false);
  const pendingFile = (await fixture.db.files.get(pending))!;
  expect(await fixture.db.files.purgeAttached({ ...input, id: pending, relativePath: pendingFile.relativePath })).toBe(
    false,
  );
  expect(await fixture.db.files.get(input.id)).not.toBeNull();
  expect(await fixture.db.files.listPurgedIds()).toEqual([]);
});

it('refuses open moves and running generations even after the caller has read the file', async () => {
  const input = await attached();
  await fixture.db.assets.trash(assetId, TS);
  await fixture.db.fileMoves.begin({
    fileId: input.id,
    kind: 'trash',
    targetRelativePath: `.assetforge/trash/${input.id}_image.png`,
    targetAssetId: null,
    targetRole: null,
    createdAt: TS,
  });
  await expect(fixture.db.files.purgeAttached(input)).rejects.toThrow('The file is being moved');
  await fixture.db.fileMoves.abort(input.id);
  fixture.handle
    .prepare(
      "insert into job(id,type,resource_class,status,file_id,payload,created_at,updated_at) values(?,?,'local_gpu','running',?,'{}',?,?)",
    )
    .run(uuid(900), IMAGE_GENERATE_JOB, input.id, TS, TS);
  await expect(fixture.db.files.purgeAttached(input)).rejects.toThrow('running generation');
  expect(await fixture.db.files.get(input.id)).not.toBeNull();
  expect(await fixture.db.files.listPurgedIds()).toEqual([]);
});

it('rolls the file and dependencies back if writing the cleanup journal fails', async () => {
  const input = await attached();
  await fixture.db.tags.addToFile({
    fileId: input.id,
    name: 'metal',
    displayName: 'Metal',
    origin: 'manual',
    newId: fixture.newId(),
    now: TS,
  });
  await fixture.db.assets.trash(assetId, TS);
  fixture.handle.exec(
    "create trigger fail_purge before insert on file_purge begin select raise(abort,'journal unavailable'); end",
  );
  await expect(fixture.db.files.purgeAttached(input)).rejects.toThrow('journal unavailable');
  expect(await fixture.db.files.get(input.id)).toMatchObject({ tags: [{ name: 'metal' }] });
  expect(await fixture.db.files.listPurgedIds()).toEqual([]);
  expect(fixture.handle.pragma('foreign_key_check')).toEqual([]);
});

it('refuses a reused id instead of losing a previous cleanup path', async () => {
  const input = await attached();
  await fixture.db.assets.trash(assetId, TS);
  fixture.handle
    .prepare('insert into file_purge(file_id,purged_at,relative_path) values(?,?,?)')
    .run(input.id, TS, 'assets/old/path.png');
  await expect(fixture.db.files.purgeAttached(input)).rejects.toThrow();
  expect(await fixture.db.files.get(input.id)).not.toBeNull();
  expect(await fixture.db.files.listPurgePaths()).toEqual([{ fileId: input.id, relativePath: 'assets/old/path.png' }]);
});

it('recovers an actual binary after closing immediately following the database commit', async () => {
  const input = await attached();
  const absolute = join(fixture.dir, input.relativePath);
  await mkdir(dirname(absolute), { recursive: true });
  await writeFile(absolute, 'binary left by a crash');
  await fixture.db.assets.trash(assetId, TS);
  expect(await fixture.db.files.purgeAttached(input)).toBe(true);
  await fixture.db.close();
  fixture.db = await openWorkspaceDatabase(join(fixture.dir, 'ws.db'), MIGRATIONS_FOLDER);
  const storage = new LocalFileSystemStorage(fixture.dir);
  expect(await storage.exists(input.relativePath)).toBe(true);
  expect(await sweepTrash({ storage, files: fixture.db.files })).toEqual({
    removed: [input.relativePath],
    skipped: [],
  });
  expect(await storage.exists(input.relativePath)).toBe(false);
  expect(await fixture.db.files.listPurgedIds()).toEqual([]);
});

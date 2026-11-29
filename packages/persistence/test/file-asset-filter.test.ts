import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Asset, FileKind, FileRole } from '@assetforge/contracts';
import { BUILT_IN_ASSET_TYPES, type FileQuery, type WorkspaceDatabase } from '@assetforge/core';
import { MIGRATIONS_FOLDER, openWorkspaceDatabase } from '../src/index.js';

// The `asset` filter of the file list (the gallery's file view) and the asset name on every file record.

const TS = '2026-01-01T00:00:00.000Z';
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const STORAGE = uuid(1);
const SWORD = uuid(11);
const SHIELD = uuid(12);
const PROJECT = uuid(21);

let dir: string;
let db: WorkspaceDatabase;
let handle: Database.Database;
let nextId = 1000;
let minute = 0;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'af-file-asset-filter-'));
  const pragma = vi.spyOn(Database.prototype, 'pragma');
  try {
    db = await openWorkspaceDatabase(join(dir, 'ws.db'), MIGRATIONS_FOLDER);
    handle = pragma.mock.contexts[0] as Database.Database;
  } finally {
    pragma.mockRestore();
  }
  await db.storages.ensurePrimary({ id: STORAGE, createdAt: TS });
  await db.assetTypes.insertMissing(
    BUILT_IN_ASSET_TYPES.map((type, index) => ({
      id: uuid(100 + index),
      key: type.key,
      name: type.name,
      sortOrder: index,
      builtIn: true,
      defaultWorkflowTemplateId: null,
    })),
  );
  await db.assets.insert(assetRow(SWORD, 'Iron sword', uuid(100), 'draft'));
  await db.assets.insert(assetRow(SHIELD, 'Wood shield', uuid(101), 'completed'));
  await db.projects.insert({
    id: PROJECT,
    name: 'Armoury',
    description: '',
    status: 'active',
    createdAt: TS,
    updatedAt: TS,
    deletedAt: null,
  });
  await db.projectAssets.insert({
    projectId: PROJECT,
    assetId: SWORD,
    priority: 'normal',
    intendedUse: '',
    approvalStatus: 'pending',
    notes: '',
    assignedAt: TS,
    updatedAt: TS,
  });
});

afterEach(async () => {
  await db.close();
  await rm(dir, { recursive: true, force: true });
});

/**
 * An asset row.
 *
 * @param id the asset
 * @param name its name
 * @param typeId its type
 * @param status its status
 * @returns the row
 */
function assetRow(id: string, name: string, typeId: string, status: Asset['status']): Asset {
  return { id, name, typeId, description: '', status, createdAt: TS, updatedAt: TS, deletedAt: null };
}

/** Where a test file goes and what state it ends in. */
interface FileOptions {
  assetId?: string;
  role?: FileRole;
  kind?: FileKind;
  status?: 'complete' | 'pending' | 'failed';
}

/**
 * A file, newer than every file added before it.
 *
 * @param name the file name
 * @param options the asset, role, kind and status
 * @returns the file id
 */
async function addFile(name: string, options: FileOptions = {}): Promise<string> {
  const id = uuid(nextId++);
  await db.files.insertPending({
    id,
    storageId: STORAGE,
    originalName: name,
    relativePath: `inbox/${id}/${name}`,
    mimeType: 'image/png',
    importedAt: new Date(Date.UTC(2026, 0, 1, 0, minute++)).toISOString(),
    kind: options.kind ?? 'image',
  });
  const status = options.status ?? 'complete';
  if (status === 'complete') {
    await db.files.markComplete(id, { sizeBytes: 1, sha256: 'a'.repeat(64), width: null, height: null });
  }
  if (status === 'failed') await db.files.markFailed(id, 'x');
  if (options.assetId !== undefined) {
    const placement = {
      relativePath: `assets/${id}/${name}`,
      assetId: options.assetId,
      role: options.role ?? 'reference',
    };
    await db.files.setPlacement(id, placement);
  }
  return id;
}

const tagFile = (fileId: string, name: string) =>
  db.tags.addToFile({ fileId, name, displayName: name, origin: 'manual', newId: uuid(nextId++), now: TS });
const tagAsset = (assetId: string, name: string) =>
  db.tags.addToAsset({ assetId, name, displayName: name, origin: 'manual', newId: uuid(nextId++), now: TS });

/**
 * The names of the listed files in list order, over the scope `all`.
 *
 * @param query the filters
 * @returns the names
 */
async function names(query: Partial<FileQuery>): Promise<string[]> {
  const list = await db.files.list({ limit: 60, offset: 0, scope: { kind: 'all' }, ...query });
  return list.items.map((record) => record.originalName);
}

describe('the asset filter of the file list', () => {
  test('lists only complete files outside the trash that belong to an asset, also for an empty filter', async () => {
    await addFile('inbox.png');
    await addFile('pending.png', { assetId: SWORD, status: 'pending' });
    await addFile('failed.png', { assetId: SWORD, status: 'failed' });
    const binned = await addFile('binned.png', { assetId: SWORD });
    // Even a trashed row that kept its asset (the repositories never write one) stays out.
    handle.prepare('update file set deleted_at = ? where id = ?').run(TS, binned);
    await addFile('blade.png', { assetId: SWORD });
    await addFile('boss.png', { assetId: SHIELD });

    await expect(names({ asset: {} })).resolves.toEqual(['boss.png', 'blade.png']);
    await expect(names({})).resolves.toEqual(['boss.png', 'blade.png', 'failed.png', 'pending.png', 'inbox.png']);
  });

  test('type, status and project narrow by the file asset', async () => {
    await addFile('blade.png', { assetId: SWORD });
    await addFile('boss.png', { assetId: SHIELD });

    await expect(names({ asset: { typeId: uuid(100) } })).resolves.toEqual(['blade.png']);
    await expect(names({ asset: { status: 'completed' } })).resolves.toEqual(['boss.png']);
    await expect(names({ asset: { projectId: PROJECT } })).resolves.toEqual(['blade.png']);
    await expect(names({ asset: { projectId: PROJECT, status: 'completed' } })).resolves.toEqual([]);
  });

  test('a trashed project matches nothing and its restore brings the files back', async () => {
    await addFile('blade.png', { assetId: SWORD });
    await addFile('boss.png', { assetId: SHIELD });
    await expect(db.projects.trash(PROJECT, TS)).resolves.toBe(true);

    await expect(names({ asset: { projectId: PROJECT } })).resolves.toEqual([]);
    await expect(names({ asset: {} })).resolves.toEqual(['boss.png', 'blade.png']);
    await db.projects.restore(PROJECT, TS);
    await expect(names({ asset: { projectId: PROJECT } })).resolves.toEqual(['blade.png']);
  });

  test('the search follows the gallery rule over the asset', async () => {
    await addFile('blade.png', { assetId: SWORD });
    await addFile('hilt.png', { assetId: SWORD });
    await addFile('boss.png', { assetId: SHIELD });

    await expect(names({ asset: { query: 'iro' } })).resolves.toEqual(['hilt.png', 'blade.png']);
    // A word that matches the asset only through one file's name lists every file of that asset.
    await expect(names({ asset: { query: 'hilt' } })).resolves.toEqual(['hilt.png', 'blade.png']);
    await expect(names({ asset: { query: 'wood boss' } })).resolves.toEqual(['boss.png']);
    await expect(
      db.files.list({ limit: 60, offset: 0, scope: { kind: 'all' }, asset: { query: 'nothing' } }),
    ).resolves.toEqual({
      items: [],
      total: 0,
    });
  });

  test('a search whose words match no asset yields an empty page, not an error', async () => {
    await addFile('blade.png', { assetId: SWORD });
    await addFile('boss.png', { assetId: SHIELD });
    const empty = { items: [], total: 0 };

    for (const query of ['nothing', 'iron nothing', 'blade boss']) {
      await expect(db.files.list({ limit: 60, offset: 0, scope: { kind: 'all' }, asset: { query } })).resolves.toEqual(
        empty,
      );
    }
  });

  test('a file filter tag is satisfied by the file or its asset, not by a sibling file', async () => {
    await tagAsset(SWORD, 'metal');
    const blade = await addFile('blade.png', { assetId: SWORD });
    await tagFile(blade, 'sharp');
    await addFile('hilt.png', { assetId: SWORD });
    const boss = await addFile('boss.png', { assetId: SHIELD });
    await tagFile(boss, 'metal');
    await tagFile(await addFile('inbox.png'), 'metal');

    await expect(names({ asset: {}, tagNames: ['metal'] })).resolves.toEqual(['boss.png', 'hilt.png', 'blade.png']);
    await expect(names({ asset: {}, tagNames: ['sharp'] })).resolves.toEqual(['blade.png']);
    await expect(names({ asset: {}, tagNames: ['metal', 'sharp'] })).resolves.toEqual(['blade.png']);
    // Without the asset filter a tag must be on the file itself, as before.
    await expect(names({ tagNames: ['metal'] })).resolves.toEqual(['inbox.png', 'boss.png']);
  });

  test('an asset tag must be carried by the asset itself', async () => {
    await tagAsset(SWORD, 'metal');
    await addFile('blade.png', { assetId: SWORD });
    await tagFile(await addFile('boss.png', { assetId: SHIELD }), 'metal');

    await expect(names({ asset: { tagNames: ['metal'] } })).resolves.toEqual(['blade.png']);
  });

  test('an unknown tag in either place yields an empty page', async () => {
    await tagAsset(SWORD, 'metal');
    await addFile('blade.png', { assetId: SWORD });
    const empty = { items: [], total: 0 };
    const page = { limit: 60, offset: 0, scope: { kind: 'all' } as const };
    await expect(db.files.list({ ...page, asset: { tagNames: ['metal', 'nope'] } })).resolves.toEqual(empty);
    await expect(db.files.list({ ...page, asset: {}, tagNames: ['nope'] })).resolves.toEqual(empty);
  });

  test('combines with the file filters and pages newest import first across assets', async () => {
    const files = [];
    for (const [index, assetId] of [SWORD, SHIELD, SWORD, SHIELD].entries()) {
      files.push(await addFile(`f${index}.png`, { assetId, role: 'texture' }));
    }
    await addFile('model.glb', { assetId: SWORD, kind: 'model', role: 'texture' });
    await addFile('reference.png', { assetId: SWORD, role: 'reference' });

    const query = { asset: {}, kind: 'image', role: 'texture' } as const;
    await expect(names(query)).resolves.toEqual(['f3.png', 'f2.png', 'f1.png', 'f0.png']);
    const page = await db.files.list({ limit: 2, offset: 1, scope: { kind: 'all' }, ...query });
    expect(page.items.map((record) => record.originalName)).toEqual(['f2.png', 'f1.png']);
    expect(page.total).toBe(4);
  });
});

describe('the asset name of a file record', () => {
  test('lists, single reads and placements name the asset; inbox and trashed files have none', async () => {
    const blade = await addFile('blade.png', { assetId: SWORD });
    const inbox = await addFile('inbox.png');
    const binned = await addFile('binned.png');
    handle.prepare('update file set deleted_at = ?, trashed_asset_id = ? where id = ?').run(TS, SHIELD, binned);

    const listed = await db.files.list({ limit: 60, offset: 0, scope: { kind: 'all' } });
    expect(new Map(listed.items.map((record) => [record.id, record.assetName]))).toEqual(
      new Map([
        [blade, 'Iron sword'],
        [inbox, null],
      ]),
    );
    const trash = await db.files.list({ limit: 60, offset: 0, scope: { kind: 'trash' } });
    expect(trash.items).toEqual([
      expect.objectContaining({ id: binned, assetName: null, trashedAssetName: 'Wood shield' }),
    ]);
    await expect(db.files.get(blade)).resolves.toMatchObject({ assetName: 'Iron sword' });
    await expect(db.files.get(inbox)).resolves.toMatchObject({ assetName: null });
    await expect(db.files.findCompleteBySha256('a'.repeat(64))).resolves.toEqual(
      expect.arrayContaining([expect.objectContaining({ id: blade, assetName: 'Iron sword' })]),
    );
    const moved = await db.files.setPlacement(inbox, {
      relativePath: `assets/${inbox}`,
      assetId: SHIELD,
      role: 'final',
    });
    expect(moved.assetName).toBe('Wood shield');
    const back = await db.files.setPlacement(inbox, { relativePath: `inbox/${inbox}`, assetId: null, role: null });
    expect(back.assetName).toBeNull();
  });

  test('the names of a page come from one read', async () => {
    await addFile('blade.png', { assetId: SWORD });
    await addFile('boss.png', { assetId: SHIELD });
    const prepare = handle.prepare.bind(handle);
    const statements: string[] = [];
    handle.prepare = ((source: string) => {
      statements.push(source);
      return prepare(source);
    }) as typeof handle.prepare;
    try {
      await db.files.list({ limit: 60, offset: 0, scope: { kind: 'all' } });
    } finally {
      handle.prepare = prepare;
    }
    // The list of trashed asset ids (`asset-live.ts`) is part of the live rule, not a read of names.
    const trashedList = /\(select "asset"\."id" from "asset" where unlikely\("asset"\."deleted_at" is not null\)\)/g;
    const nameReads = statements.filter((source) => /from "asset"/.test(source.replace(trashedList, '')));
    expect(nameReads.length).toBe(1);
  });
});

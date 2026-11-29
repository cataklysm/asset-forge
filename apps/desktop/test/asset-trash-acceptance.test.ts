import { existsSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AssetDetail } from '@assetforge/contracts';
import { MOCK_MODEL, startMockProvider, type MockProvider } from '../../../docker/mock-provider/server.mjs';
import { createHarness, type Harness } from './analysis-harness.js';

// The asset trash and the merge end to end: the real IPC handlers over a real workspace database and real files.
// The workspace is closed and opened again after every step, so the recovery steps of the open must leave the
// state alone.

// The desktop package has no type declarations for better-sqlite3; this is the used subset.
interface RawDatabase {
  prepare(sql: string): { all(...parameters: unknown[]): unknown[] };
  close(): void;
}
const Database = createRequire(import.meta.url)('better-sqlite3') as new (
  path: string,
  options: { readonly: boolean },
) => RawDatabase;

const page = { limit: 100, offset: 0 };
const ROCK_URL = 'https://example.com/rock';
const STONE_URL = 'https://example.com/stone';
const COMMON_URL = 'https://example.com/common';

/** What the tests read of one asset to compare it before and after a step. */
interface AssetSnapshot {
  detail: Omit<AssetDetail, 'updatedAt'>;
  files: unknown[];
  assignments: unknown[];
  relations: unknown[];
  workflow: unknown;
}

/**
 * Reads everything the asset screen shows of an asset.
 *
 * @param h the harness
 * @param assetId the asset
 * @returns the snapshot, without the asset's updated_at
 */
async function snapshotOf(h: Harness, assetId: string): Promise<AssetSnapshot> {
  const { updatedAt: _updatedAt, ...detail } = await h.ok('assets:get', { id: assetId });
  const files = await h.ok('files:list', { ...page, scope: { kind: 'asset', assetId } });
  return {
    detail,
    files: files.items,
    assignments: await h.ok('assignments:listByAsset', { assetId }),
    relations: await h.ok('relations:list', { assetId }),
    workflow: await h.ok('workflows:get', { assetId }),
  };
}

/**
 * Reads rows of the workspace database read-only.
 *
 * @param h the harness
 * @param workspaceId the workspace
 * @param sql the query
 * @param parameters its parameters
 * @returns the rows
 */
function rawRows(h: Harness, workspaceId: string, sql: string, ...parameters: unknown[]): unknown[] {
  const raw = new Database(join(h.userData, 'workspaces', workspaceId, 'assetforge.sqlite'), { readonly: true });
  try {
    return raw.prepare(sql).all(...parameters);
  } finally {
    raw.close();
  }
}

/**
 * The ids `files:list` answers over every live file, sorted.
 *
 * @param h the harness
 * @returns the ids
 */
async function liveFileIds(h: Harness): Promise<string[]> {
  return (await h.ok('files:list', { ...page, scope: { kind: 'all' } })).items.map((item) => item.id).sort();
}

describe('asset trash and merge acceptance', () => {
  let h: Harness;
  let mock: MockProvider;
  let root: string;
  let workspaceId: string;

  beforeEach(async () => {
    h = await createHarness();
    mock = await startMockProvider({ port: 0 });
    root = join(h.base, 'workspace');
    workspaceId = (await h.ok('workspace:create', { name: 'Trash', rootPath: root })).id;
    await h.provider({ url: mock.url, taggingModel: MOCK_MODEL });
  });
  afterEach(async () => {
    await h.close();
    await mock.close();
  });

  /**
   * Closes the workspace and opens it again; the open must find nothing to recover.
   *
   * @returns resolves once the workspace is open again
   */
  async function reopen(): Promise<void> {
    await h.ok('workspace:close', {});
    await h.ok('workspace:open', { rootPath: root });
    expect(h.logs.filter((line) => line.includes('Recovery on workspace open'))).toEqual([]);
  }

  /**
   * Creates an asset of the first type.
   *
   * @param name the asset name
   * @returns the asset id
   */
  async function createAsset(name: string): Promise<string> {
    const [type] = await h.ok('assetTypes:list', {});
    return (await h.ok('assets:create', { name, typeId: type!.id })).id;
  }

  /**
   * Builds two assets with files, tags, sources, projects, relations, workflow notes and a chosen cover.
   *
   * @returns the ids of the assets, the files and the projects
   */
  async function buildLibrary() {
    const rock = await createAsset('Rock');
    const stone = await createAsset('Stone');
    const pebble = await createAsset('Pebble');
    const concept = await h.importPng({ name: 'rock-concept.png', width: 8, height: 8, shade: 10 });
    await h.ok('files:assign', { fileId: concept, assetId: rock, role: 'concept' });
    const reference = await h.importPng({
      name: 'rock-ref.png',
      width: 8,
      height: 8,
      shade: 20,
      target: { assetId: rock, role: 'reference' },
    });
    const stoneFile = await h.importPng({
      name: 'stone.png',
      width: 8,
      height: 8,
      shade: 30,
      target: { assetId: stone, role: 'reference' },
    });
    await h.ok('assets:addTag', { assetId: rock, name: 'granite' });
    await h.ok('assets:addTag', { assetId: rock, name: 'shared' });
    await h.ok('assets:addTag', { assetId: stone, name: 'shared' });
    await h.ok('files:addTag', { fileId: reference, name: 'mossy' });
    await h.ok('assets:addSource', { assetId: rock, url: COMMON_URL });
    await h.ok('assets:addSource', { assetId: rock, url: ROCK_URL });
    await h.ok('assets:addSource', { assetId: stone, url: STONE_URL });
    await h.ok('assets:addSource', { assetId: stone, url: COMMON_URL });
    const onlyRock = (await h.ok('projects:create', { name: 'Only rock' })).id;
    const both = (await h.ok('projects:create', { name: 'Both' })).id;
    await h.ok('assignments:assign', { projectId: onlyRock, assetId: rock });
    await h.ok('assignments:update', { projectId: onlyRock, assetId: rock, patch: { notes: 'rock notes' } });
    await h.ok('assignments:assign', { projectId: both, assetId: rock });
    await h.ok('assignments:update', { projectId: both, assetId: rock, patch: { notes: 'dropped' } });
    await h.ok('assignments:assign', { projectId: both, assetId: stone });
    await h.ok('assignments:update', { projectId: both, assetId: stone, patch: { notes: 'stone notes' } });
    await h.ok('relations:add', { fromAssetId: rock, toAssetId: stone, kind: 'uses' });
    await h.ok('relations:add', { fromAssetId: rock, toAssetId: pebble, kind: 'part_of' });
    await h.ok('assets:setCover', { assetId: rock, fileId: reference });
    for (const [assetId, notes] of [
      [rock, 'rock step'],
      [stone, 'stone step'],
    ] as const) {
      const workflow = await h.ok('workflows:get', { assetId });
      await h.ok('workflows:updateStep', { stepId: workflow!.steps[0]!.id, patch: { notes } });
    }
    return { rock, stone, pebble, concept, reference, stoneFile, onlyRock, both };
  }

  it('trashes, restores, merges and purges assets through IPC and survives every reopen', async () => {
    const library = await buildLibrary();
    const { rock, stone, pebble, concept, reference, stoneFile, onlyRock, both } = library;
    const before = await snapshotOf(h, rock);
    const preview = { target: { kind: 'assetFilter' as const, filter: {} }, model: MOCK_MODEL };
    expect((await h.ok('analysis:preview', preview)).analysable).toBe(3);

    // Trash: the asset and its files vanish from every reader.
    await h.ok('assets:trash', { assetId: rock });
    await reopen();
    expect(await h.call('assets:get', { id: rock })).toMatchObject({ ok: false, error: { code: 'not_found' } });
    expect((await h.ok('assets:list', page)).items.map((item) => item.id).sort()).toEqual([pebble, stone].sort());
    expect((await h.ok('assets:list', { ...page, query: 'rock' })).items).toEqual([]);
    expect(await liveFileIds(h)).toEqual([stoneFile]);
    expect((await h.ok('files:list', { ...page, scope: { kind: 'trash' } })).items).toEqual([]);
    expect(await h.ok('tags:usage', { name: 'granite' })).toMatchObject({ assets: 0, files: 0 });
    expect(await h.ok('tags:usage', { name: 'mossy' })).toMatchObject({ assets: 0, files: 0 });
    expect(await h.ok('tags:usage', { name: 'shared' })).toMatchObject({ assets: 1 });
    const counts = (await h.ok('projects:list', page)).items.map((item) => [item.name, item.assetCount]);
    expect(Object.fromEntries(counts)).toEqual({ 'Only rock': 0, Both: 1 });
    expect((await h.ok('analysis:preview', preview)).analysable).toBe(1);
    expect((await h.ok('relations:list', { assetId: stone })).map((relation) => relation.other.id)).toEqual([]);
    expect(await h.ok('trash:summary', {})).toEqual({ count: 0, assetCount: 1, projectCount: 0 });
    expect((await h.ok('assets:listTrashed', page)).items).toEqual([
      expect.objectContaining({ id: rock, fileCount: 2, coverFileId: reference }),
    ]);

    // Restore: everything comes back as it was.
    await h.ok('assets:restore', { assetId: rock });
    await reopen();
    expect(await snapshotOf(h, rock)).toEqual(before);
    expect((await h.ok('assets:list', { ...page, query: 'rock' })).items.map((item) => item.id)).toEqual([rock]);
    expect(await h.ok('trash:summary', {})).toEqual({ count: 0, assetCount: 0, projectCount: 0 });

    // Merge: the target unites what the source had, the binaries move into the target's directory.
    const targetBefore = await snapshotOf(h, stone);
    expect(await h.ok('assets:merge', { sourceId: rock, targetId: stone })).toEqual({
      merged: true,
      moved: 2,
      failed: 0,
      cancelled: false,
    });
    await reopen();
    expect(await h.call('assets:get', { id: rock })).toMatchObject({ ok: false, error: { code: 'not_found' } });
    const merged = await snapshotOf(h, stone);
    expect(merged.detail.name).toBe('Stone');
    // The source's chosen cover is dropped; the target's automatic cover is now the earliest image.
    expect(merged.detail.coverIsChosen).toBe(false);
    expect(merged.detail.coverFileId).toBe(concept);
    expect(merged.detail.tags.map((tag) => tag.name).sort()).toEqual(['granite', 'shared']);
    // Sources added in the same millisecond are ordered by id, so the union is compared as a set; the shared source
    // keeps the earlier of the two dates, the source's.
    expect(merged.detail.sources.map((source) => source.url).sort()).toEqual([COMMON_URL, ROCK_URL, STONE_URL]);
    const commonOf = (snapshot: AssetSnapshot) => snapshot.detail.sources.find((source) => source.url === COMMON_URL);
    expect(commonOf(merged)!.createdAt).toBe(commonOf(before)!.createdAt);
    const roles = (merged.files as { id: string; role: string }[]).map((item) => [item.id, item.role]);
    expect(Object.fromEntries(roles)).toEqual({
      [concept]: 'concept',
      [reference]: 'reference',
      [stoneFile]: 'reference',
    });
    const assignments = merged.assignments as { project: { id: string }; notes: string }[];
    expect(Object.fromEntries(assignments.map((item) => [item.project.id, item.notes]))).toEqual({
      [onlyRock]: 'rock notes',
      [both]: 'stone notes',
    });
    const relations = merged.relations as { direction: string; kind: string; other: { id: string } }[];
    expect(relations.map((item) => [item.direction, item.kind, item.other.id])).toEqual([
      ['outgoing', 'part_of', pebble],
    ]);
    expect(merged.workflow).toEqual(targetBefore.workflow);
    expect(rawRows(h, workspaceId, 'select id from asset_workflow')).toHaveLength(2);
    for (const fileId of [concept, reference, stoneFile]) {
      const [row] = rawRows(h, workspaceId, 'select relative_path as p from file where id = ?', fileId) as {
        p: string;
      }[];
      expect(row!.p.startsWith(`assets/${stone}/`)).toBe(true);
      expect(existsSync(join(root, row!.p))).toBe(true);
    }
    expect(existsSync(join(root, 'assets', rock))).toBe(false);

    // Purge: the target and everything it owns are gone, rows and binaries.
    await h.ok('assets:trash', { assetId: stone });
    await reopen();
    expect(await h.ok('assets:purge', { assetId: stone })).toEqual({ purged: true, failed: 0, cancelled: false });
    await reopen();
    for (const table of ['asset_tag', 'asset_source', 'project_asset', 'asset_workflow', 'asset_search_map', 'file']) {
      expect(rawRows(h, workspaceId, `select * from ${table} where asset_id = ?`, stone)).toEqual([]);
    }
    expect(rawRows(h, workspaceId, 'select id from asset where id in (?, ?)', rock, stone)).toEqual([]);
    expect(rawRows(h, workspaceId, 'select * from asset_relation')).toEqual([]);
    expect(rawRows(h, workspaceId, 'select id from file')).toEqual([]);
    expect(rawRows(h, workspaceId, 'select name from tag')).toEqual([]);
    expect(rawRows(h, workspaceId, 'select * from file_purge')).toEqual([]);
    const purgedFiles = [concept, reference, stoneFile];
    const trashDirectory = join(root, '.assetforge', 'trash');
    const trashEntries = existsSync(trashDirectory) ? readdirSync(trashDirectory) : [];
    expect(trashEntries.filter((entry) => purgedFiles.some((fileId) => entry.startsWith(fileId)))).toEqual([]);
    expect(existsSync(join(root, 'assets', stone))).toBe(false);
    expect(await h.ok('trash:summary', {})).toEqual({ count: 0, assetCount: 0, projectCount: 0 });
  });

  it('logs a file a merge could not move by id and error only, keeps the source and continues on the next run', async () => {
    const rock = await createAsset('Rock');
    const stone = await createAsset('Stone');
    const left = await h.importPng({
      name: 'a.png',
      width: 8,
      height: 8,
      target: { assetId: rock, role: 'reference' },
    });
    await h.importPng({ name: 'b.png', width: 8, height: 8, shade: 40, target: { assetId: rock, role: 'concept' } });
    const session = await h.manager.read(async (opened) => opened);
    const leftPath = (await session.database.files.get(left))!.relativePath;
    const move = session.storage.move.bind(session.storage);
    vi.spyOn(session.storage, 'move').mockImplementation(async (from, to) => {
      if (from === leftPath) throw new Error(`disk failure at ${root}`);
      return move(from, to);
    });
    h.logs.length = 0;
    expect(await h.ok('assets:merge', { sourceId: rock, targetId: stone })).toEqual({
      merged: false,
      moved: 1,
      failed: 1,
      cancelled: false,
    });
    // Neither the cause's message nor the path reaches the log.
    expect(h.logs).toEqual([
      `Merging assets left a file: fileId=${left} error=InvalidOperationError code=invalid_operation cause=(Error)`,
    ]);
    vi.restoreAllMocks();
    await reopen();
    expect(await h.ok('assets:merge', { sourceId: rock, targetId: stone })).toEqual({
      merged: true,
      moved: 1,
      failed: 0,
      cancelled: false,
    });
  });

  it('empties a trash that holds only assets and counts their files and the assets', async () => {
    const rock = await createAsset('Rock');
    await h.importPng({ name: 'a.png', width: 8, height: 8, target: { assetId: rock, role: 'reference' } });
    const empty = await createAsset('Empty');
    await h.ok('assets:trash', { assetId: rock });
    await h.ok('assets:trash', { assetId: empty });
    expect(await h.ok('trash:summary', {})).toEqual({ count: 0, assetCount: 2, projectCount: 0 });
    expect(await h.ok('trash:empty', {})).toEqual({ purged: 3, failed: 0 });
    await reopen();
    expect(await h.ok('trash:summary', {})).toEqual({ count: 0, assetCount: 0, projectCount: 0 });
    expect(rawRows(h, workspaceId, 'select id from asset where id in (?, ?)', rock, empty)).toEqual([]);
    expect(existsSync(join(root, 'assets', rock))).toBe(false);
  });
});

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { FILE_DOWNLOAD_JOB, type AnalysisTarget, type Asset, type FileKind } from '@assetforge/contracts';
import { BUILT_IN_ASSET_TYPES, PREVIEWABLE_MIME_TYPES, type FileQuery, type WorkspaceDatabase } from '@assetforge/core';
import { MIGRATIONS_FOLDER, openWorkspaceDatabase } from '../src/index.js';

// Every reader applies the live rule: an asset is trashed while `deleted_at` is set, and the files of a trashed asset
// stay attached but are hidden like trashed files. The trash itself is set directly with SQL; lane B writes it.

const T0 = '2026-01-01T00:00:00.000Z';
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const STORAGE = uuid(1);
const TRASHED = uuid(11);
const LIVE = uuid(12);
const PROJECT = uuid(21);
const FINGERPRINT = { provider: 'ollama', model: 'qwen', promptVersion: 1 };

let dir: string;
let db: WorkspaceDatabase;
let handle: Database.Database;
let nextId = 1000;
let minute = 0;
let trashedFiles: string[];
let liveFile: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'af-asset-trash-readers-'));
  const pragma = vi.spyOn(Database.prototype, 'pragma');
  try {
    db = await openWorkspaceDatabase(join(dir, 'ws.db'), MIGRATIONS_FOLDER);
    handle = pragma.mock.contexts[0] as Database.Database;
  } finally {
    pragma.mockRestore();
  }
  await seed();
  handle.prepare('update asset set deleted_at = ? where id = ?').run(T0, TRASHED);
});

afterEach(async () => {
  await db.close();
  await rm(dir, { recursive: true, force: true });
});

/**
 * The fixture: asset T with two image files (one with the file tag `ft`), the asset tag `at`, a source, membership in
 * project P and a relation to the live asset L; L has one file and is in P. Every write goes through the repositories
 * while T is still live, so the search index, the tags and the links exist as they would.
 *
 * @returns nothing
 */
async function seed(): Promise<void> {
  await db.storages.ensurePrimary({ id: STORAGE, createdAt: T0 });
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
  await db.assets.insert(assetRow(TRASHED, 'Iron sword'));
  await db.assets.insert(assetRow(LIVE, 'Wood shield'));
  await db.projects.insert({
    id: PROJECT,
    name: 'Armoury',
    description: '',
    status: 'active',
    createdAt: T0,
    updatedAt: T0,
    deletedAt: null,
  });
  for (const assetId of [TRASHED, LIVE]) await assign(assetId);
  trashedFiles = [await addFile('iron.png', TRASHED, 'b'), await addFile('hilt.png', TRASHED, 'c')];
  liveFile = await addFile('wood.png', LIVE, 'd');
  await db.tags.addToFile({
    fileId: trashedFiles[0]!,
    name: 'ft',
    displayName: 'ft',
    origin: 'manual',
    newId: uuid(nextId++),
    now: T0,
  });
  await db.tags.addToAsset({
    assetId: TRASHED,
    name: 'at',
    displayName: 'at',
    origin: 'manual',
    newId: uuid(nextId++),
    now: T0,
  });
  await db.assetSources.insert({ id: uuid(nextId++), assetId: TRASHED, url: 'https://example.com/', createdAt: T0 });
  await db.relations.insert({ fromAssetId: LIVE, toAssetId: TRASHED, kind: 'uses', createdAt: T0 });
  await db.relations.insert({ fromAssetId: TRASHED, toAssetId: LIVE, kind: 'variant_of', createdAt: T0 });
}

/**
 * An asset row.
 *
 * @param id the asset
 * @param name its name
 * @returns the row
 */
function assetRow(id: string, name: string): Asset {
  return {
    id,
    name,
    typeId: uuid(100),
    description: '',
    status: 'draft',
    createdAt: T0,
    updatedAt: T0,
    deletedAt: null,
  };
}

/**
 * Assigns the asset to the project.
 *
 * @param assetId the asset
 * @returns nothing
 */
async function assign(assetId: string): Promise<void> {
  await db.projectAssets.insert({
    projectId: PROJECT,
    assetId,
    priority: 'normal',
    intendedUse: '',
    approvalStatus: 'pending',
    notes: '',
    assignedAt: T0,
    updatedAt: T0,
  });
}

/**
 * A complete PNG file in the asset, newer than every file added before it.
 *
 * @param name the file name
 * @param assetId the asset
 * @param checksumCharacter the character the sha256 repeats
 * @param kind the file kind
 * @returns the file id
 */
async function addFile(
  name: string,
  assetId: string,
  checksumCharacter: string,
  kind: FileKind = 'image',
): Promise<string> {
  const id = uuid(nextId++);
  await db.files.insertPending({
    id,
    storageId: STORAGE,
    originalName: name,
    relativePath: `inbox/${id}/${name}`,
    mimeType: 'image/png',
    importedAt: new Date(Date.UTC(2026, 0, 1, 0, minute++)).toISOString(),
    kind,
  });
  await db.files.markComplete(id, { sizeBytes: 1, sha256: checksumCharacter.repeat(64), width: null, height: null });
  await db.files.setPlacement(id, { relativePath: `assets/${assetId}/${name}`, assetId, role: 'reference' });
  return id;
}

/**
 * The ids of the listed files.
 *
 * @param query the scope and the filters
 * @returns the ids in list order with the total
 */
async function listedFiles(query: Partial<FileQuery> & Pick<FileQuery, 'scope'>) {
  const list = await db.files.list({ offset: 0, limit: 100, ...query });
  return { ids: list.items.map((record) => record.id), total: list.total };
}

/**
 * Whether the asset has a full-text row.
 *
 * @param assetId the asset
 * @returns true when `asset_search_map` holds it
 */
const indexed = (assetId: string) =>
  handle.prepare('select count(*) as n from asset_search_map where asset_id = ?').get(assetId) as { n: number };

/**
 * Enqueues a download job and sets its status directly.
 *
 * @param payload the payload
 * @param status the status to set
 * @returns the job id
 */
async function download(payload: unknown, status: 'queued' | 'retry_wait' | 'running'): Promise<string> {
  const id = uuid(nextId++);
  const job = {
    id,
    type: FILE_DOWNLOAD_JOB,
    resourceClass: 'io' as const,
    fileId: null,
    lane: 'example.com',
    payload,
    dedupeKey: null,
  };
  await db.jobs.enqueue({ jobs: [job], now: T0 });
  handle.prepare('update job set status = ? where id = ?').run(status, id);
  return id;
}

describe('the readers hide a trashed asset and its files', () => {
  test('the extraction filename projection also hides files belonging to a trashed asset', async () => {
    expect(await db.files.completeOriginalNames(TRASHED)).toEqual([]);
    expect(await db.files.completeOriginalNames(LIVE)).toEqual(['wood.png']);
  });

  test('the gallery leaves the asset out, plain, searched and filtered by kind', async () => {
    const ids = async (query: object) =>
      (await db.assets.list({ offset: 0, limit: 50, ...query })).items.map((item) => item.id);
    expect(await ids({})).toEqual([LIVE]);
    expect((await db.assets.list({ offset: 0, limit: 50 })).total).toBe(1);
    expect(await ids({ query: 'iron' })).toEqual([]);
    expect(await ids({ fileKind: 'image' })).toEqual([LIVE]);
    expect(await ids({ tagNames: ['at'] })).toEqual([]);
  });

  test('the file lists leave its files out; the trash scope does not list them', async () => {
    expect(await listedFiles({ scope: { kind: 'all' } })).toEqual({ ids: [liveFile], total: 1 });
    expect(await listedFiles({ scope: { kind: 'inbox' } })).toEqual({ ids: [], total: 0 });
    expect(await listedFiles({ scope: { kind: 'asset', assetId: TRASHED } })).toEqual({ ids: [], total: 0 });
    expect(await listedFiles({ scope: { kind: 'all' }, asset: {} })).toEqual({ ids: [liveFile], total: 1 });
    expect(await listedFiles({ scope: { kind: 'all' }, ids: trashedFiles })).toEqual({ ids: [], total: 0 });
    expect(await listedFiles({ scope: { kind: 'trash' } })).toEqual({ ids: [], total: 0 });
  });

  test('tag suggestions and usage do not count the asset or its files', async () => {
    expect(await db.tags.suggest({ prefix: 'a', limit: 10 })).toEqual([]);
    expect(await db.tags.suggest({ prefix: 'f', limit: 10 })).toEqual([]);
    expect(await db.tags.usage('at')).toEqual({ displayName: 'at', assets: 0, files: 0, prompts: 0 });
    expect(await db.tags.usage('ft')).toEqual({ displayName: 'ft', assets: 0, files: 0, prompts: 0 });
  });

  test('a rename still moves the links of the trashed asset and its files', async () => {
    await db.tags.rename({ from: 'at', name: 'bt', displayName: 'bt', merge: false });
    expect(
      handle
        .prepare("select count(*) as n from asset_tag join tag on tag.id = asset_tag.tag_id where tag.name = 'bt'")
        .get(),
    ).toEqual({ n: 1 });
  });

  test('the project counts, lists and filters only the live member', async () => {
    const projects = await db.projects.list({ offset: 0, limit: 10 });
    expect(projects.items.map((item) => item.assetCount)).toEqual([1]);
    expect(projects.items.map((item) => item.imageCount)).toEqual([1]);
    const members = await db.projectAssets.listByProject(PROJECT, { offset: 0, limit: 10 });
    expect(members.items.map((item) => item.asset.id)).toEqual([LIVE]);
    expect(members.total).toBe(1);
    expect((await db.projects.list({ offset: 0, limit: 10, tagNames: ['at'] })).items).toEqual([]);
    expect(handle.prepare('select count(*) as n from project_asset where asset_id = ?').get(TRASHED)).toEqual({ n: 1 });
  });

  test('the relations of the live asset leave the trashed one out while the rows stay', async () => {
    expect(await db.relations.listForAsset(LIVE)).toEqual([]);
    expect(handle.prepare('select count(*) as n from asset_relation').get()).toEqual({ n: 2 });
  });

  test('duplicate detection does not answer a file of the trashed asset', async () => {
    expect(await db.files.findCompleteBySha256('b'.repeat(64))).toEqual([]);
    expect((await db.files.findCompleteBySha256('d'.repeat(64))).map((found) => found.id)).toEqual([liveFile]);
  });

  test('the analysis and caption targets hold no analysable file of the asset', async () => {
    const targets: AnalysisTarget[] = [
      { kind: 'files', fileIds: [...trashedFiles] },
      { kind: 'asset', assetId: TRASHED },
      { kind: 'fileFilter', filter: { scope: { kind: 'all' } } },
      { kind: 'assetFilter', filter: {} },
    ];
    for (const target of targets) {
      const request = { target, mimeTypes: PREVIEWABLE_MIME_TYPES, afterId: null, limit: 100 };
      const analysis = await db.analysisTargets.page({ ...request, fingerprint: FINGERPRINT });
      const captions = await db.captionTargets.page(request);
      expect(analysis.filter((entry) => entry.analysable).map((entry) => entry.fileId)).not.toContain(trashedFiles[0]);
      expect(analysis.filter((entry) => trashedFiles.includes(entry.fileId) && entry.analysable)).toEqual([]);
      expect(captions.filter((entry) => trashedFiles.includes(entry.fileId) && entry.captionable)).toEqual([]);
    }
  });

  test('the search index has no row for the asset, reindexed or rebuilt', async () => {
    expect(indexed(LIVE)).toEqual({ n: 1 });
    // Adding a tag reindexes the asset through `reindexAsset`.
    await db.tags.addToAsset({
      assetId: TRASHED,
      name: 'more',
      displayName: 'more',
      origin: 'manual',
      newId: uuid(nextId++),
      now: T0,
    });
    expect(indexed(TRASHED)).toEqual({ n: 0 });
    expect(handle.prepare("select count(*) as n from asset_search where asset_search match 'iron'").get()).toEqual({
      n: 0,
    });
    handle.prepare('update workspace set derived_data_version = 0').run();
    await db.ensureDerivedData();
    expect(indexed(TRASHED)).toEqual({ n: 0 });
    expect(indexed(LIVE)).toEqual({ n: 1 });
  });

  test('the row reads still answer the trashed asset and its files', async () => {
    expect((await db.assets.get(TRASHED))?.deletedAt).toBe(T0);
    expect((await db.files.get(trashedFiles[0]!))?.assetTrashed).toBe(true);
    expect((await db.files.get(liveFile))?.assetTrashed).toBe(false);
  });

  test('the waiting downloads of an asset are its queued and retry_wait jobs of payload v1 and v2', async () => {
    const target = { assetId: TRASHED, role: 'reference' };
    const queued = await download({ v: 1, url: 'https://example.com/a.png', target, skipDuplicates: true }, 'queued');
    const waiting = await download(
      {
        v: 2,
        url: 'https://example.com/b.png',
        target,
        skipDuplicates: true,
        siteProfileId: uuid(500),
        filter: { kinds: [], minBytes: 0 },
      },
      'retry_wait',
    );
    await download({ v: 1, url: 'https://example.com/c.png', target, skipDuplicates: true }, 'running');
    await download(
      { v: 1, url: 'https://example.com/d.png', target: { assetId: LIVE, role: 'reference' }, skipDuplicates: true },
      'queued',
    );
    await download({ v: 1, url: 'https://example.com/e.png', target: null, skipDuplicates: true }, 'queued');
    const jobs = await db.jobs.waitingDownloadsOfAsset(TRASHED);
    expect(jobs.map((job) => job.id).sort()).toEqual([queued, waiting].sort());
    expect(jobs.every((job) => job.type === FILE_DOWNLOAD_JOB)).toBe(true);
  });

  test('the waiting downloads of an asset come oldest first, ties by id', async () => {
    const target = { assetId: TRASHED, role: 'reference' };
    const payload = (name: string) => ({ v: 1, url: `https://example.com/${name}.png`, target, skipDuplicates: true });
    const newest = await download(payload('n'), 'queued');
    const oldest = await download(payload('o'), 'queued');
    const tieLow = await download(payload('t1'), 'retry_wait');
    const tieHigh = await download(payload('t2'), 'queued');
    const created = handle.prepare('update job set created_at = ? where id = ?');
    created.run('2026-01-03T00:00:00.000Z', newest);
    created.run('2026-01-01T00:00:00.000Z', oldest);
    created.run('2026-01-02T00:00:00.000Z', tieLow);
    created.run('2026-01-02T00:00:00.000Z', tieHigh);
    const jobs = await db.jobs.waitingDownloadsOfAsset(TRASHED);
    expect(jobs.map((job) => job.id)).toEqual([oldest, ...[tieLow, tieHigh].sort(), newest]);
  });

  test('a waiting download whose payload is not JSON does not stop the read', async () => {
    const target = { assetId: TRASHED, role: 'reference' };
    const kept = await download({ v: 1, url: 'https://example.com/a.png', target, skipDuplicates: true }, 'queued');
    const broken = await download({ v: 1, url: 'https://example.com/b.png', target, skipDuplicates: true }, 'queued');
    handle.prepare('update job set payload = ? where id = ?').run('not json', broken);
    expect((await db.jobs.waitingDownloadsOfAsset(TRASHED)).map((job) => job.id)).toEqual([kept]);
  });

  test('a failed download into the trashed asset is not retried, by id or with all', async () => {
    const payload = (name: string, assetId: string | null) => ({
      v: 1,
      url: `https://example.com/${name}.png`,
      target: assetId === null ? null : { assetId, role: 'reference' },
      skipDuplicates: true,
    });
    const intoTrashed = await download(payload('t', TRASHED), 'queued');
    const intoLive = await download(payload('l', LIVE), 'queued');
    const intoInbox = await download(payload('i', null), 'queued');
    const broken = await download(payload('b', null), 'queued');
    handle.prepare('update job set payload = ? where id = ?').run('not json', broken);
    handle.prepare("update job set status = 'failed'").run();
    expect(await db.jobs.retry({ id: intoTrashed, now: T0 })).toBe(0);
    expect(await db.jobs.retry({ now: T0 })).toBe(3);
    const status = (id: string) => handle.prepare('select status from job where id = ?').get(id) as { status: string };
    expect([intoTrashed, intoLive, intoInbox, broken].map((id) => status(id).status)).toEqual([
      'failed',
      'queued',
      'queued',
      'queued',
    ]);
  });

  test('a job for a file of the trashed asset is not enqueued, and a failed one is not retried', async () => {
    const fileJob = (fileId: string) => ({
      id: uuid(nextId++),
      type: 'vision.analyze_file',
      resourceClass: 'local_gpu' as const,
      fileId,
      lane: null,
      payload: {},
      dedupeKey: null,
    });
    const jobsOf = (fileId: string) => handle.prepare('select count(*) as n from job where file_id = ?').get(fileId);
    await db.jobs.enqueue({ jobs: [fileJob(trashedFiles[0]!), fileJob(liveFile)], now: T0 });
    expect(jobsOf(trashedFiles[0]!)).toEqual({ n: 0 });
    expect(jobsOf(liveFile)).toEqual({ n: 1 });
    // A job that failed before the asset went to the trash.
    handle.prepare('update asset set deleted_at = null where id = ?').run(TRASHED);
    await db.jobs.enqueue({ jobs: [fileJob(trashedFiles[1]!)], now: T0 });
    handle.prepare("update job set status = 'failed'").run();
    handle.prepare('update asset set deleted_at = ? where id = ?').run(T0, TRASHED);
    expect(await db.jobs.retry({ now: T0 })).toBe(1);
    expect(handle.prepare('select status from job where file_id = ?').get(trashedFiles[1]!)).toEqual({
      status: 'failed',
    });
  });

  test('a URL of a file of the trashed asset is reported like a file in the trash', async () => {
    await db.fileOrigins.insert({
      id: uuid(nextId++),
      fileId: trashedFiles[0]!,
      url: 'https://example.com/i.png',
      createdAt: T0,
    });
    await db.fileOrigins.insert({
      id: uuid(nextId++),
      fileId: liveFile,
      url: 'https://example.com/w.png',
      createdAt: T0,
    });
    const locations = await db.fileOrigins.locationsForUrls(['https://example.com/i.png', 'https://example.com/w.png']);
    expect(locations.get('https://example.com/i.png')).toEqual({
      fileId: trashedFiles[0],
      assetId: null,
      assetName: null,
      trashed: true,
    });
    expect(locations.get('https://example.com/w.png')).toEqual({
      fileId: liveFile,
      assetId: LIVE,
      assetName: 'Wood shield',
      trashed: false,
    });
  });
});

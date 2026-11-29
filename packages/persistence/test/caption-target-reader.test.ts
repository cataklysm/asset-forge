import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { ANALYZE_FILE_JOB, CAPTION_FILE_JOB, type AnalysisTarget, type FileRole } from '@assetforge/contracts';
import {
  BUILT_IN_ASSET_TYPES,
  type CaptionTargetCounts,
  type CaptionTargetEntry,
  type WorkspaceDatabase,
} from '@assetforge/core';
import { MIGRATIONS_FOLDER, openWorkspaceDatabase } from '../src/index.js';

const T0 = '2026-01-01T00:00:00.000Z';
const T1 = '2026-01-01T00:00:01.000Z';
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const STORAGE_ID = uuid(1);
const TYPE_ID = uuid(2);
const ASSET_A = uuid(3);
const ASSET_B = uuid(4);
const SHA = 'a'.repeat(64);
const MIME = ['image/png', 'image/jpeg'] as const;
const RECORD = { providerName: 'Local', model: 'vision-1', promptName: 'Default' };

// Inbox
const I_BARE = uuid(101);
const I_AI = uuid(102);
const I_TEXT = uuid(103);
const I_PENDING = uuid(104);
const I_TRASHED = uuid(105);
// Asset A ("Pump", asset tag "hero")
const A_MANUAL = uuid(201);
const A_BARE = uuid(202);
// Asset B ("Valve")
const B_AI = uuid(301);

let dir: string;
let db: WorkspaceDatabase;
let handle: Database.Database;
let jobNumber = 900;

/** A file, complete unless `complete` is false, in an asset when `asset` is given. */
async function addFile(file: {
  id: string;
  name: string;
  mimeType?: string;
  complete?: boolean;
  asset?: { id: string; role: FileRole };
}): Promise<void> {
  await db.files.insertPending({
    id: file.id,
    storageId: STORAGE_ID,
    originalName: file.name,
    relativePath: `inbox/${file.id}/${file.name}`,
    mimeType: file.mimeType ?? 'image/png',
    importedAt: T0,
    kind: file.mimeType === 'text/plain' ? 'document' : 'image',
  });
  if (file.complete !== false)
    await db.files.markComplete(file.id, { sizeBytes: 1, sha256: SHA, width: null, height: null });
  if (file.asset)
    await db.files.setPlacement(file.id, {
      relativePath: `assets/${file.asset.id}/${file.name}`,
      assetId: file.asset.id,
      role: file.asset.role,
    });
}

const addAsset = (id: string, name: string) =>
  db.assets.insert({
    id,
    name,
    typeId: TYPE_ID,
    description: '',
    status: 'draft',
    createdAt: T0,
    updatedAt: T0,
    deletedAt: null,
  });

/** Queues one job of the type for the file; answers its id. */
async function queueJob(type: string, fileId: string): Promise<string> {
  const id = uuid(jobNumber++);
  await db.jobs.enqueue({
    jobs: [
      { id, type, resourceClass: 'local_gpu', fileId, lane: null, payload: { v: 1 }, dedupeKey: `${type}:${fileId}` },
    ],
    now: T0,
  });
  return id;
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'af-caption-targets-'));
  const pragma = vi.spyOn(Database.prototype, 'pragma');
  try {
    db = await openWorkspaceDatabase(join(dir, 'ws.db'), MIGRATIONS_FOLDER);
    handle = pragma.mock.contexts[0] as Database.Database;
  } finally {
    pragma.mockRestore();
  }
  await db.storages.ensurePrimary({ id: STORAGE_ID, createdAt: T0 });
  await db.assetTypes.insertMissing([
    {
      id: TYPE_ID,
      key: BUILT_IN_ASSET_TYPES[0]!.key,
      name: 'T',
      sortOrder: 0,
      builtIn: true,
      defaultWorkflowTemplateId: null,
    },
  ]);
  await addAsset(ASSET_A, 'Pump');
  await addAsset(ASSET_B, 'Valve');
  await db.tags.addToAsset({
    assetId: ASSET_A,
    name: 'hero',
    displayName: 'hero',
    origin: 'manual',
    newId: uuid(9000),
    now: T0,
  });

  await addFile({ id: I_BARE, name: 'bare.png' });
  await addFile({ id: I_AI, name: 'ai.png' });
  await addFile({ id: I_TEXT, name: 'notes.txt', mimeType: 'text/plain' });
  await addFile({ id: I_PENDING, name: 'pending.png', complete: false });
  await addFile({ id: I_TRASHED, name: 'trashed.png' });
  await addFile({ id: A_MANUAL, name: 'a-manual.png', asset: { id: ASSET_A, role: 'reference' } });
  await addFile({ id: A_BARE, name: 'a-bare.png', asset: { id: ASSET_A, role: 'concept' } });
  await addFile({ id: B_AI, name: 'b-ai.png', asset: { id: ASSET_B, role: 'reference' } });

  await db.captions.saveAi({ fileId: I_AI, text: 'ai', record: RECORD, now: T1 });
  await db.captions.saveAi({ fileId: B_AI, text: 'ai', record: RECORD, now: T1 });
  await db.captions.saveManual({ fileId: A_MANUAL, text: 'hand', baseUpdatedAt: null, now: T1 });
  await db.captions.saveManual({ fileId: I_TRASHED, text: 'hand', baseUpdatedAt: null, now: T1 });
  handle.prepare('update file set deleted_at = ? where id = ?').run(T1, I_TRASHED);
});

afterEach(async () => {
  await db.close();
  await rm(dir, { recursive: true, force: true });
});

const page = (target: AnalysisTarget, options: { afterId?: string | null; limit?: number } = {}) =>
  db.captionTargets.page({ target, mimeTypes: MIME, afterId: options.afterId ?? null, limit: options.limit ?? 100 });
const count = (target: AnalysisTarget) => db.captionTargets.count({ target, mimeTypes: MIME });

/** Every page of the target, three entries at a time. */
async function allPages(target: AnalysisTarget): Promise<CaptionTargetEntry[]> {
  const entries: CaptionTargetEntry[] = [];
  for (;;) {
    const next = await page(target, { afterId: entries.at(-1)?.fileId ?? null, limit: 3 });
    if (next.length === 0) return entries;
    entries.push(...next);
  }
}

/** The counts a sum over the entries gives. */
function countsOf(entries: readonly CaptionTargetEntry[]): CaptionTargetCounts {
  const counts: CaptionTargetCounts = { notAnalysable: 0, alreadyQueued: 0, missing: 0, ai: 0, manual: 0 };
  for (const entry of entries) {
    if (!entry.captionable) counts.notAnalysable++;
    else if (entry.queued) counts.alreadyQueued++;
    else if (entry.origin === null) counts.missing++;
    else counts[entry.origin]++;
  }
  return counts;
}

const all = { kind: 'fileFilter', filter: { scope: { kind: 'all' } } } as const;
const TARGETS: readonly AnalysisTarget[] = [
  { kind: 'files', fileIds: [I_BARE, I_AI, I_TEXT, I_PENDING, I_TRASHED, A_MANUAL, uuid(999)] },
  all,
  { kind: 'fileFilter', filter: { scope: { kind: 'inbox' } } },
  { kind: 'fileFilter', filter: { scope: { kind: 'all' }, caption: 'missing' } },
  { kind: 'fileFilter', filter: { scope: { kind: 'trash' } } },
  { kind: 'asset', assetId: ASSET_A },
  { kind: 'assetFilter', filter: { tagNames: ['hero'] } },
  { kind: 'assetFilter', filter: {} },
  { kind: 'fileFilter', filter: { scope: { kind: 'all' }, asset: { tagNames: ['Hero'] } } },
];

describe('caption target reader', () => {
  test('page answers the targets in id order with origin and queued', async () => {
    expect(await page({ kind: 'files', fileIds: [A_MANUAL, I_TRASHED, uuid(999), I_TEXT, I_AI, I_BARE] })).toEqual([
      { fileId: I_BARE, captionable: true, origin: null, queued: false },
      { fileId: I_AI, captionable: true, origin: 'ai', queued: false },
      { fileId: I_TEXT, captionable: false, origin: null, queued: false },
      { fileId: I_TRASHED, captionable: false, origin: 'manual', queued: false },
      { fileId: A_MANUAL, captionable: true, origin: 'manual', queued: false },
    ]);
    const missing = { kind: 'fileFilter', filter: { scope: { kind: 'all' }, caption: 'missing' } } as const;
    expect((await page(missing)).map((entry) => entry.fileId)).toEqual([I_BARE, A_BARE]);
    expect((await page({ kind: 'asset', assetId: ASSET_A })).map((entry) => entry.fileId)).toEqual([A_MANUAL, A_BARE]);
    expect((await page({ kind: 'assetFilter', filter: { tagNames: ['hero'] } })).map((entry) => entry.fileId)).toEqual([
      A_MANUAL,
      A_BARE,
    ]);
    expect((await page(all, { afterId: I_PENDING, limit: 2 })).map((entry) => entry.fileId)).toEqual([
      A_MANUAL,
      A_BARE,
    ]);
    expect(await page({ kind: 'files', fileIds: [] })).toEqual([]);
    expect(await page(all, { limit: 0 })).toEqual([]);
  });

  test('queued means an active vision.caption_file job', async () => {
    const captionJob = await queueJob(CAPTION_FILE_JOB, I_BARE);
    await queueJob(ANALYZE_FILE_JOB, I_AI);
    const failedJob = await queueJob(CAPTION_FILE_JOB, A_BARE);
    handle.prepare("update job set status = 'failed' where id = ?").run(failedJob);

    const queued = async (fileId: string) => (await page({ kind: 'files', fileIds: [fileId] }))[0]!.queued;
    expect(await queued(I_BARE)).toBe(true);
    expect(await queued(I_AI)).toBe(false);
    expect(await queued(A_BARE)).toBe(false);
    await db.jobs.cancelPending({ id: captionJob, now: T1 });
    expect(await queued(I_BARE)).toBe(false);
  });

  test('count matches the sum of the pages', async () => {
    await queueJob(CAPTION_FILE_JOB, I_AI);
    await queueJob(CAPTION_FILE_JOB, A_BARE);
    await queueJob(CAPTION_FILE_JOB, I_TEXT);
    expect(await count(all)).toEqual({ notAnalysable: 2, alreadyQueued: 2, missing: 1, ai: 1, manual: 1 });
    for (const target of TARGETS) expect(await count(target)).toEqual(countsOf(await allPages(target)));
  });

  test('the asset filter of a file filter target narrows by the file asset', async () => {
    const ofAsset = (asset: { query?: string; tagNames?: string[] }) =>
      ({ kind: 'fileFilter', filter: { scope: { kind: 'all' }, asset } }) as const;
    expect((await page(ofAsset({}))).map((entry) => entry.fileId)).toEqual([A_MANUAL, A_BARE, B_AI]);
    expect((await page(ofAsset({ query: 'valve' }))).map((entry) => entry.fileId)).toEqual([B_AI]);
    expect((await page(ofAsset({ tagNames: ['HERO'] }))).map((entry) => entry.fileId)).toEqual([A_MANUAL, A_BARE]);
  });

  test('a target that cannot match counts nothing', async () => {
    const zero = { notAnalysable: 0, alreadyQueued: 0, missing: 0, ai: 0, manual: 0 };
    expect(await count({ kind: 'files', fileIds: [] })).toEqual(zero);
    expect(await count({ kind: 'fileFilter', filter: { scope: { kind: 'all' }, tagNames: ['unknown'] } })).toEqual(
      zero,
    );
  });
});

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { CaptionRecord, WorkspaceDatabase } from '@assetforge/core';
import { MIGRATIONS_FOLDER, openWorkspaceDatabase } from '../src/index.js';

const T1 = '2026-01-01T00:00:00.000Z';
const T2 = '2026-01-02T00:00:00.000Z';
const T3 = '2026-01-03T00:00:00.000Z';
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const STORAGE = uuid(1);
const UNKNOWN = uuid(999);
const RECORD: CaptionRecord = { providerName: 'Local', model: 'vision-1', promptName: 'Default' };
const OTHER_RECORD: CaptionRecord = { providerName: 'Remote', model: 'vision-2', promptName: 'Short' };

let dir: string;
let db: WorkspaceDatabase;
let handle: Database.Database;
let nextId = 100;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'af-captions-'));
  const pragma = vi.spyOn(Database.prototype, 'pragma');
  try {
    db = await openWorkspaceDatabase(join(dir, 'ws.db'), MIGRATIONS_FOLDER);
    handle = pragma.mock.contexts[0] as Database.Database;
  } finally {
    pragma.mockRestore();
  }
  await db.storages.ensurePrimary({ id: STORAGE, createdAt: T1 });
});

afterEach(async () => {
  await db.close();
  await rm(dir, { recursive: true, force: true });
});

/** A complete inbox PNG. */
async function addFile(): Promise<string> {
  const id = uuid(nextId++);
  await db.files.insertPending({
    id,
    storageId: STORAGE,
    originalName: 'f.png',
    relativePath: `inbox/${id}/f.png`,
    mimeType: 'image/png',
    importedAt: T1,
    kind: 'image',
  });
  await db.files.markComplete(id, { sizeBytes: 1, sha256: 'a'.repeat(64), width: null, height: null });
  return id;
}

/** Moves a file into the trash directly. */
function trashFile(fileId: string): void {
  handle.prepare('update file set deleted_at = ? where id = ?').run(T2, fileId);
}

const captionRow = (fileId: string) => handle.prepare('select * from file_caption where file_id = ?').get(fileId);
const proposalRow = (fileId: string) =>
  handle.prepare('select * from file_caption_proposal where file_id = ?').get(fileId);

const saveManual = (fileId: string, text: string | null, baseUpdatedAt: string | null, now = T1) =>
  db.captions.saveManual({ fileId, text, baseUpdatedAt, now });
const applyJob = (fileId: string, force: boolean, now = T1, text = 'job text', record = RECORD) =>
  db.captions.applyJobResult({ fileId, text, record, force, now });

/** A file with a manual caption and a waiting proposal, both written through the repository. */
async function manualWithProposal(): Promise<string> {
  const id = await addFile();
  expect(await saveManual(id, 'hand text', null, T1)).toBe('saved');
  expect(await applyJob(id, true, T2, 'proposed text')).toBe('proposed');
  return id;
}

describe('caption repository', () => {
  test('get answers nothing for a file without a caption', async () => {
    const id = await addFile();
    expect(await db.captions.get(id)).toEqual({ caption: null, proposal: null });
  });

  test('saveManual writes origin manual and clears the record', async () => {
    const id = await addFile();
    expect(await db.captions.saveAi({ fileId: id, text: 'ai text', record: RECORD, now: T1 })).toBe('saved');
    const { caption } = await db.captions.get(id);
    expect(await saveManual(id, 'edited', caption!.updatedAt, T2)).toBe('saved');
    expect(captionRow(id)).toEqual({
      file_id: id,
      text: 'edited',
      origin: 'manual',
      provider_name: null,
      model: null,
      prompt_name: null,
      updated_at: T2,
    });
    expect((await db.captions.get(id)).caption).toEqual({
      fileId: id,
      text: 'edited',
      origin: 'manual',
      providerName: null,
      model: null,
      promptName: null,
      updatedAt: T2,
    });
  });

  test('saveManual refuses a stale base', async () => {
    const id = await addFile();
    expect(await saveManual(id, 'first', null, T1)).toBe('saved');
    expect(await saveManual(id, 'second', null, T2)).toBe('changed');
    expect(await saveManual(id, 'second', T3, T2)).toBe('changed');
    expect(captionRow(id)).toMatchObject({ text: 'first', updated_at: T1 });
    expect(await saveManual(id, 'second', T1, T2)).toBe('saved');
    expect(captionRow(id)).toMatchObject({ text: 'second', updated_at: T2 });
  });

  test('saveManual with a base refuses a caption that is gone', async () => {
    const id = await addFile();
    expect(await saveManual(id, 'text', T1, T2)).toBe('changed');
    expect(captionRow(id)).toBeUndefined();
  });

  test('two saves in one millisecond get distinct updatedAt', async () => {
    const id = await addFile();
    expect(await saveManual(id, 'first', null, T2)).toBe('saved');
    expect(await saveManual(id, 'second', T2, T2)).toBe('saved');
    const second = (await db.captions.get(id)).caption!.updatedAt;
    expect(second).toBe('2026-01-02T00:00:00.001Z');
    // The base of the first save no longer matches.
    expect(await saveManual(id, 'third', T2, T2)).toBe('changed');
    // A clock that went back still yields a newer stamp.
    expect(await saveManual(id, 'third', second, T1)).toBe('saved');
    expect((await db.captions.get(id)).caption!.updatedAt).toBe('2026-01-02T00:00:00.002Z');
  });

  test('saveManual with null removes caption and proposal', async () => {
    const id = await manualWithProposal();
    const { caption } = await db.captions.get(id);
    expect(await saveManual(id, null, caption!.updatedAt, T3)).toBe('saved');
    expect(await db.captions.get(id)).toEqual({ caption: null, proposal: null });
  });

  test('saveManual keeps the proposal of a manual caption', async () => {
    const id = await manualWithProposal();
    const before = proposalRow(id);
    const { caption } = await db.captions.get(id);
    expect(await saveManual(id, 'edited again', caption!.updatedAt, T3)).toBe('saved');
    expect(proposalRow(id)).toEqual(before);
    expect((await db.captions.get(id)).proposal).toEqual({
      fileId: id,
      text: 'proposed text',
      ...RECORD,
      createdAt: T2,
    });
  });

  test('a trashed or unknown file answers trashed or missing and writes nothing', async () => {
    const id = await addFile();
    trashFile(id);
    for (const [fileId, outcome] of [
      [id, 'trashed'],
      [UNKNOWN, 'missing'],
    ] as const) {
      expect(await saveManual(fileId, 'text', null)).toBe(outcome);
      expect(await saveManual(fileId, null, null)).toBe(outcome);
      expect(await db.captions.saveAi({ fileId, text: 'text', record: RECORD, now: T1 })).toBe(outcome);
      expect(await applyJob(fileId, false)).toBe(outcome);
      expect(await applyJob(fileId, true)).toBe(outcome);
      expect(await db.captions.acceptProposal({ fileId, createdAt: T1, now: T2 })).toBe(outcome);
    }
    expect(handle.prepare('select count(*) as n from file_caption').get()).toEqual({ n: 0 });
    expect(handle.prepare('select count(*) as n from file_caption_proposal').get()).toEqual({ n: 0 });
  });

  test('a trashed file keeps its caption and proposal and get still reads them', async () => {
    const id = await manualWithProposal();
    trashFile(id);
    expect(await saveManual(id, null, (await db.captions.get(id)).caption!.updatedAt, T3)).toBe('trashed');
    const rows = await db.captions.get(id);
    expect(rows.caption).toMatchObject({ text: 'hand text', origin: 'manual' });
    expect(rows.proposal).toMatchObject({ text: 'proposed text' });
  });

  test('applyJobResult follows the decision table', async () => {
    const none = await addFile();
    expect(await applyJob(none, false, T1, 'first')).toBe('captioned');
    expect(captionRow(none)).toEqual({
      file_id: none,
      text: 'first',
      origin: 'ai',
      provider_name: 'Local',
      model: 'vision-1',
      prompt_name: 'Default',
      updated_at: T1,
    });

    expect(await applyJob(none, false, T2, 'second')).toBe('already_captioned');
    expect(captionRow(none)).toMatchObject({ text: 'first', updated_at: T1 });

    expect(await applyJob(none, true, T2, 'second', OTHER_RECORD)).toBe('replaced');
    expect(captionRow(none)).toMatchObject({
      text: 'second',
      origin: 'ai',
      provider_name: 'Remote',
      model: 'vision-2',
      prompt_name: 'Short',
      updated_at: T2,
    });
    expect(proposalRow(none)).toBeUndefined();

    const manual = await addFile();
    expect(await saveManual(manual, 'hand text', null, T1)).toBe('saved');
    expect(await applyJob(manual, false, T2)).toBe('already_captioned');
    expect(captionRow(manual)).toMatchObject({ text: 'hand text', origin: 'manual' });
    expect(proposalRow(manual)).toBeUndefined();
  });

  test('applyJobResult with force on a manual caption writes only the proposal', async () => {
    const id = await addFile();
    expect(await saveManual(id, 'hand text', null, T1)).toBe('saved');
    const before = captionRow(id);

    expect(await applyJob(id, true, T2, 'first proposal')).toBe('proposed');
    expect(captionRow(id)).toEqual(before);
    expect(proposalRow(id)).toEqual({
      file_id: id,
      text: 'first proposal',
      provider_name: 'Local',
      model: 'vision-1',
      prompt_name: 'Default',
      created_at: T2,
    });

    expect(await applyJob(id, true, T3, 'second proposal', OTHER_RECORD)).toBe('proposed');
    expect(captionRow(id)).toEqual(before);
    expect(proposalRow(id)).toEqual({
      file_id: id,
      text: 'second proposal',
      provider_name: 'Remote',
      model: 'vision-2',
      prompt_name: 'Short',
      created_at: T3,
    });
  });

  test('a replacing proposal in the same millisecond gets a newer createdAt', async () => {
    const id = await manualWithProposal();
    expect(await applyJob(id, true, T2, 'again')).toBe('proposed');
    expect((await db.captions.get(id)).proposal!.createdAt).toBe('2026-01-02T00:00:00.001Z');
    expect(await db.captions.acceptProposal({ fileId: id, createdAt: T2, now: T3 })).toBe('stale');
  });

  test('every write that leaves no manual caption deletes the proposal', async () => {
    const viaSaveAi = await manualWithProposal();
    expect(await db.captions.saveAi({ fileId: viaSaveAi, text: 'described', record: OTHER_RECORD, now: T3 })).toBe(
      'saved',
    );
    expect(proposalRow(viaSaveAi)).toBeUndefined();
    expect(captionRow(viaSaveAi)).toMatchObject({ text: 'described', origin: 'ai', provider_name: 'Remote' });

    const viaRemove = await manualWithProposal();
    expect(await saveManual(viaRemove, null, T1, T3)).toBe('saved');
    expect(proposalRow(viaRemove)).toBeUndefined();
    expect(captionRow(viaRemove)).toBeUndefined();

    const viaAccept = await manualWithProposal();
    expect(await db.captions.acceptProposal({ fileId: viaAccept, createdAt: T2, now: T3 })).toBe('accepted');
    expect(proposalRow(viaAccept)).toBeUndefined();
  });

  test('acceptProposal', async () => {
    const id = await manualWithProposal();
    expect(await db.captions.acceptProposal({ fileId: id, createdAt: T1, now: T3 })).toBe('stale');
    expect(proposalRow(id)).toMatchObject({ text: 'proposed text' });
    expect(captionRow(id)).toMatchObject({ text: 'hand text', origin: 'manual' });

    expect(await db.captions.acceptProposal({ fileId: id, createdAt: T2, now: T3 })).toBe('accepted');
    expect(await db.captions.get(id)).toEqual({
      caption: { fileId: id, text: 'proposed text', origin: 'ai', ...RECORD, updatedAt: T3 },
      proposal: null,
    });

    expect(await db.captions.acceptProposal({ fileId: id, createdAt: T2, now: T3 })).toBe('missing');
    const bare = await addFile();
    expect(await db.captions.acceptProposal({ fileId: bare, createdAt: T2, now: T3 })).toBe('missing');
  });

  test('discardProposal deletes the proposal, keeps the caption and is idempotent', async () => {
    const id = await manualWithProposal();
    await db.captions.discardProposal(id);
    expect(proposalRow(id)).toBeUndefined();
    expect(captionRow(id)).toMatchObject({ text: 'hand text', origin: 'manual' });
    await db.captions.discardProposal(id);
    await db.captions.discardProposal(UNKNOWN);
  });
});

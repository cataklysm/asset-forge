import { describe, expect, it } from 'vitest';
import {
  NO_EXPORT_FOLDER_MESSAGE,
  TRAINING_SET_EXPORT_ACTIVE_MESSAGE,
  TRAINING_SET_EXPORT_JOB,
  TRAINING_SET_EXPORT_LANE,
  TrainingSetExportPayloadSchema,
  trainingSetExportDedupeKey,
  type TrainingSetExportPayload,
} from '@assetforge/contracts';
import {
  addTrainingSetFiles,
  createTrainingSet,
  exportFolderOf,
  previewTrainingSetExport,
  removeTrainingSetFiles,
  startTrainingSetExport,
  ValidationFailedError,
  type ExportFolders,
} from '../src/index.js';
import { setup, T0, UNKNOWN_ID, type Setup } from './analysis-setup.js';

const DIRECTORY = '/export';
const BASE = 'My_set 2026-11-29 0905';

/** A fake folder side: the names that exist in the directory, and an optional directory refusal. */
function fakeFolders(existing: string[] = [], refusal: string | null = null): ExportFolders {
  return {
    checkDirectory: async () => {
      if (refusal !== null) throw new ValidationFailedError(refusal);
    },
    exists: async (_directory: string, name: string) => existing.includes(name),
  } as unknown as ExportFolders;
}

/** The setup with a clock at 2026-11-29 09:05 local time. */
async function exportSetup(): Promise<Setup> {
  const c = await setup();
  (c.session as { now: () => Date }).now = () => new Date(2026, 10, 29, 9, 5);
  return c;
}

/** A set holding the files in order. */
async function setWith(c: Setup, name: string, files: { id: string }[]) {
  const set = await createTrainingSet(c.session, { name, description: '' });
  await addTrainingSetFiles(c.session, { setId: set.id, fileIds: files.map((f) => f.id) });
  return set;
}

/** Gives a file a caption. */
function caption(c: Setup, fileId: string): void {
  c.db.captions.captions.set(fileId, {
    fileId,
    text: 'secret caption text',
    origin: 'manual',
    providerName: null,
    model: null,
    promptName: null,
    updatedAt: T0,
  });
}

/** The payload of a queued export job. */
function payloadOf(c: Setup, jobId: string): TrainingSetExportPayload {
  return TrainingSetExportPayloadSchema.parse(c.db.jobs.rows.find((j) => j.id === jobId)!.payload);
}

/** A start request. */
function request(setId: string, missingCaption: 'skip' | 'empty' = 'skip', directory = DIRECTORY) {
  return { setId, directory, missingCaption };
}

describe('startTrainingSetExport', () => {
  it('[Ruling] numbers the available members 1..n without gaps', async () => {
    const c = await exportSetup();
    const [a, b, d] = [c.seedFile(), c.seedFile(), c.seedFile()] as const;
    const set = await setWith(c, 'My set', [a, b, d]);
    for (const f of [a, b, d]) caption(c, f.id);
    c.db.files.records.set(b.id, { ...b, deletedAt: T0 });
    const { jobId } = await startTrainingSetExport(c.session, fakeFolders(), request(set.id));
    expect(payloadOf(c, jobId).members).toEqual([
      { fileId: a.id, number: 1 },
      { fileId: d.id, number: 2 },
    ]);
  });

  it('[Ruling] skip leaves out files without a caption and counts them, empty numbers them', async () => {
    const c = await exportSetup();
    const [a, b, d] = [c.seedFile(), c.seedFile(), c.seedFile()] as const;
    caption(c, a.id);
    caption(c, d.id);
    const skip = await setWith(c, 'Skip', [a, b, d]);
    const first = await startTrainingSetExport(c.session, fakeFolders(), request(skip.id, 'skip'));
    expect(payloadOf(c, first.jobId)).toMatchObject({ withoutCaption: 1, missingCaption: 'skip' });
    expect(payloadOf(c, first.jobId).members.map((m) => m.number)).toEqual([1, 2]);
    const empty = await setWith(c, 'Empty', [a, b, d]);
    const second = await startTrainingSetExport(c.session, fakeFolders(), request(empty.id, 'empty'));
    expect(payloadOf(c, second.jobId).withoutCaption).toBe(0);
    expect(payloadOf(c, second.jobId).members.map((m) => m.fileId)).toEqual([a.id, b.id, d.id]);
  });

  it('[Ruling] keeps the stored snapshot when a member is removed after the enqueue', async () => {
    const c = await exportSetup();
    const a = c.seedFile();
    const set = await setWith(c, 'S', [a]);
    const { jobId } = await startTrainingSetExport(c.session, fakeFolders(), request(set.id, 'empty'));
    await removeTrainingSetFiles(c.session, { setId: set.id, fileIds: [a.id] });
    expect(payloadOf(c, jobId).members).toEqual([{ fileId: a.id, number: 1 }]);
  });

  it('queues the job in its lane without caption text, also for a set without members', async () => {
    const c = await exportSetup();
    const a = c.seedFile();
    caption(c, a.id);
    const set = await setWith(c, 'My set', [a]);
    const { jobId } = await startTrainingSetExport(c.session, fakeFolders(), request(set.id));
    const job = c.db.jobs.rows.find((j) => j.id === jobId)!;
    expect(job).toMatchObject({
      type: TRAINING_SET_EXPORT_JOB,
      resourceClass: 'io',
      lane: TRAINING_SET_EXPORT_LANE,
      fileId: null,
      dedupeKey: trainingSetExportDedupeKey(set.id),
    });
    expect(payloadOf(c, jobId)).toMatchObject({ setName: 'My set', directory: DIRECTORY, folderName: BASE });
    expect(JSON.stringify(job.payload)).not.toContain('secret caption text');
    const empty = await createTrainingSet(c.session, { name: 'Nothing', description: '' });
    const none = await startTrainingSetExport(c.session, fakeFolders(), request(empty.id));
    expect(payloadOf(c, none.jobId).members).toEqual([]);
  });

  it('picks a suffixed name when the folder or its .partial exists', async () => {
    const c = await exportSetup();
    const first = await setWith(c, 'My set', [c.seedFile()]);
    const folder = await startTrainingSetExport(c.session, fakeFolders([BASE]), request(first.id));
    expect(payloadOf(c, folder.jobId).folderName).toBe(`${BASE} (2)`);
    const second = await setWith(c, 'My  set', [c.seedFile()]);
    const existing = [`${BASE}.partial`, `${BASE} (2)`];
    const partial = await startTrainingSetExport(c.session, fakeFolders(existing), request(second.id, 'skip', '/x'));
    expect(payloadOf(c, partial.jobId).folderName).toBe(`${BASE} (3)`);
  });

  it('[Review Focus 3] gives two queued exports of equal cleaned names different folders', async () => {
    const c = await exportSetup();
    const one = await setWith(c, 'My set', [c.seedFile()]);
    const two = await setWith(c, 'My_set', [c.seedFile()]);
    const folders = fakeFolders();
    const first = await startTrainingSetExport(c.session, folders, request(one.id));
    const second = await startTrainingSetExport(c.session, folders, request(two.id));
    expect(payloadOf(c, first.jobId).folderName).toBe(BASE);
    expect(payloadOf(c, second.jobId).folderName).toBe(`${BASE} (2)`);
    const other = await setWith(c, 'My  set', [c.seedFile()]);
    const elsewhere = await startTrainingSetExport(c.session, folders, request(other.id, 'skip', '/other'));
    expect(payloadOf(c, elsewhere.jobId).folderName).toBe(BASE);
  });

  it('refuses a second start of the same set while one is active', async () => {
    const c = await exportSetup();
    const set = await setWith(c, 'S', [c.seedFile()]);
    await startTrainingSetExport(c.session, fakeFolders(), request(set.id));
    const error = await startTrainingSetExport(c.session, fakeFolders(), request(set.id)).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: 'invalid_operation', message: TRAINING_SET_EXPORT_ACTIVE_MESSAGE });
    expect(c.db.jobs.rows.filter((j) => j.type === TRAINING_SET_EXPORT_JOB)).toHaveLength(1);
  });

  it('answers the directory refusal and enqueues nothing', async () => {
    const c = await exportSetup();
    const set = await setWith(c, 'S', [c.seedFile()]);
    const error = await startTrainingSetExport(c.session, fakeFolders([], 'Not allowed here'), request(set.id)).catch(
      (e: unknown) => e,
    );
    expect(error).toMatchObject({ code: 'validation_failed', message: 'Not allowed here' });
    expect(c.db.jobs.rows.filter((j) => j.type === TRAINING_SET_EXPORT_JOB)).toHaveLength(0);
  });

  it('answers not_found for an unknown set', async () => {
    const c = await exportSetup();
    const error = await startTrainingSetExport(c.session, fakeFolders(), request(UNKNOWN_ID)).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: 'not_found' });
  });
});

describe('previewTrainingSetExport and exportFolderOf', () => {
  it('counts exportable, captionless and unavailable members with their bytes', async () => {
    const c = await exportSetup();
    const a = c.seedFile({ sizeBytes: 10 });
    const b = c.seedFile({ sizeBytes: 20 });
    const d = c.seedFile({ sizeBytes: 40 });
    caption(c, a.id);
    const set = await setWith(c, 'S', [a, b, d]);
    c.db.files.records.set(d.id, { ...d, deletedAt: T0 });
    expect(await previewTrainingSetExport(c.session, set.id)).toEqual({
      exportable: 1,
      withoutCaption: 1,
      unavailable: 1,
      bytes: 10,
      withoutCaptionBytes: 20,
    });
  });

  it('answers the folder of a succeeded export only', async () => {
    const c = await exportSetup();
    const set = await setWith(c, 'My set', [c.seedFile()]);
    const { jobId } = await startTrainingSetExport(c.session, fakeFolders(), request(set.id));
    const notDone = await exportFolderOf(c.session, jobId).catch((e: unknown) => e);
    expect(notDone).toMatchObject({ code: 'invalid_operation', message: NO_EXPORT_FOLDER_MESSAGE });
    const unknown = await exportFolderOf(c.session, UNKNOWN_ID).catch((e: unknown) => e);
    expect(unknown).toMatchObject({ code: 'not_found' });
    c.db.jobs.rows.find((j) => j.id === jobId)!.status = 'succeeded';
    expect(await exportFolderOf(c.session, jobId)).toEqual({ directory: DIRECTORY, folderName: BASE });
  });
});

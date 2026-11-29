import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TRAINING_SET_EXPORT_JOB, trainingSetExportDedupeKey } from '@assetforge/contracts';
import type { WorkspaceDatabase } from '@assetforge/core';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { MIGRATIONS_FOLDER, openWorkspaceDatabase } from '../src/index.js';
import { exportResultOf } from '../src/job-rows.js';

const NOW = '2026-11-29T10:00:00.000Z';
const LATER = '2026-11-29T11:00:00.000Z';
const SET = '00000000-0000-4000-8000-000000000200';
const JOB = '00000000-0000-4000-8000-000000000300';
const RESULT = { exported: 3, skippedUnavailable: 1, skippedNoCaption: 2, folderName: 'Hero 2026-11-29 1100' };

let dir: string;
let db: WorkspaceDatabase;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'af-export-result-'));
  db = await openWorkspaceDatabase(join(dir, 'ws.db'), MIGRATIONS_FOLDER);
  await db.jobs.enqueue({
    jobs: [
      {
        id: JOB,
        type: TRAINING_SET_EXPORT_JOB,
        resourceClass: 'io',
        fileId: null,
        lane: 'export:training-sets',
        dedupeKey: trainingSetExportDedupeKey(SET),
        payload: {
          v: 1,
          setId: SET,
          setName: 'Hero',
          directory: 'D:\\secret',
          folderName: 'Hero 2026-11-29 1100',
          missingCaption: 'skip',
          withoutCaption: 0,
          members: [],
        },
      },
    ],
    now: NOW,
  });
});

afterEach(async () => {
  await db.close();
  await rm(dir, { recursive: true, force: true });
});

/** Claims the export job so it is running. */
async function claim(): Promise<void> {
  const claimed = await db.jobs.claimNext({ resourceClass: 'io', types: [TRAINING_SET_EXPORT_JOB], now: NOW });
  expect(claimed?.id).toBe(JOB);
}

describe('the export result of a job', () => {
  test('is stored on a running job only and read back in the job view without the directory', async () => {
    expect(await db.jobs.setExportResult(JOB, { result: RESULT, now: LATER })).toBe(false);
    await claim();
    expect(await db.jobs.setExportResult(JOB, { result: RESULT, now: LATER })).toBe(true);
    await db.jobs.finish(JOB, { status: 'succeeded', errorCode: null, now: LATER });

    const page = await db.jobs.list({ offset: 0, limit: 10 });
    const view = page.items.find((item) => item.id === JOB)!;
    expect(view.result).toBeNull();
    expect(view.trainingSetExport).toEqual({
      setName: 'Hero',
      folderName: 'Hero 2026-11-29 1100',
      exported: 3,
      skippedUnavailable: 1,
      skippedNoCaption: 2,
    });
    expect(JSON.stringify(view)).not.toContain('secret');
  });

  test('the view has null counts while the job has no result', async () => {
    const view = (await db.jobs.list({ offset: 0, limit: 10 })).items[0]!;
    expect(view.trainingSetExport).toMatchObject({ setName: 'Hero', exported: null, skippedNoCaption: null });
  });

  test('a retry clears it', async () => {
    await claim();
    await db.jobs.setExportResult(JOB, { result: RESULT, now: LATER });
    await db.jobs.finish(JOB, { status: 'failed', errorCode: 'internal_error', now: LATER });
    await db.jobs.retry({ id: JOB, now: LATER });
    const view = (await db.jobs.list({ offset: 0, limit: 10 })).items[0]!;
    expect(view.trainingSetExport).toMatchObject({ exported: null, skippedUnavailable: null, skippedNoCaption: null });
  });

  test('exportResultOf reads only the stored object', () => {
    expect(exportResultOf(JSON.stringify(RESULT))).toEqual(RESULT);
    expect(exportResultOf('already_present')).toBeNull();
    expect(exportResultOf('{bad')).toBeNull();
    expect(exportResultOf('{"exported":1}')).toBeNull();
    expect(exportResultOf(null)).toBeNull();
  });
});

import {
  ANALYZE_FILE_JOB,
  CAPTION_FILE_JOB,
  FILE_DOWNLOAD_JOB,
  IMAGE_GENERATE_JOB,
  JobViewSchema,
  SITE_CRAWL_JOB,
  TRAINING_SET_EXPORT_JOB,
  TRAINING_SET_EXPORT_LANE,
} from '@assetforge/contracts';
import { describe, expect, it } from 'vitest';
import { jobViewOf, type Job } from '../src/index.js';

const T0 = '2026-01-01T00:00:00.000Z';

function jobOf(type: string, payload: unknown, lane: string | null): Job {
  return {
    id: 'j1',
    type,
    resourceClass: 'io',
    status: 'succeeded',
    fileId: 'f1',
    lane,
    payload,
    dedupeKey: null,
    attempt: 1,
    runAfter: null,
    errorCode: null,
    errorMessage: null,
    createdAt: T0,
    startedAt: T0,
    finishedAt: T0,
    updatedAt: T0,
  };
}

const generation = { providerName: 'Venice', model: 'edit-model' };

describe('jobViewOf', () => {
  it('keeps a gallery extraction host lane out of the provider fields and satisfies the IPC view contract', () => {
    const job = { ...jobOf(SITE_CRAWL_JOB, { v: 1, crawlId: 'crawl' }, 'example.com'), fileId: null };
    const view = jobViewOf(job, { fileName: null, generation: null, result: null, exportResult: null });
    expect(view).toMatchObject({
      type: SITE_CRAWL_JOB,
      providerId: null,
      providerName: null,
      model: null,
      mode: null,
      url: null,
      host: null,
    });
    expect(JobViewSchema.safeParse(view).success).toBe(true);
    expect(job.lane).toBe('example.com');
  });

  it('shows a download with its address and host and without a provider', () => {
    const job = jobOf(
      FILE_DOWNLOAD_JOB,
      { v: 1, url: 'https://cdn.example.com/a.png', target: null, skipDuplicates: true },
      'cdn',
    );
    const view = jobViewOf(job, { fileName: 'a.png', generation, result: 'already_present', exportResult: null });
    expect(view).toMatchObject({
      providerId: null,
      providerName: null,
      model: null,
      url: 'https://cdn.example.com/a.png',
      host: 'cdn.example.com',
      fileName: 'a.png',
      result: 'already_present',
    });
  });

  it('shows a generation with the provider and model of its record', () => {
    const view = jobViewOf(jobOf(IMAGE_GENERATE_JOB, { v: 1, generationId: 'g' }, 'p1'), {
      fileName: null,
      generation,
      result: null,
      exportResult: null,
    });
    expect(view).toMatchObject({ providerId: 'p1', providerName: 'Venice', model: 'edit-model', url: null });
    const gone = jobViewOf(jobOf(IMAGE_GENERATE_JOB, { v: 1, generationId: 'g' }, 'p1'), {
      fileName: null,
      generation: null,
      result: null,
      exportResult: null,
    });
    expect(gone).toMatchObject({ providerName: null, model: null });
  });

  it('shows an analysis job with the provider name and model of its payload', () => {
    const payload = { version: 4, model: 'm', mode: 'apply', prompt: null, providerName: 'RunPod' };
    const view = jobViewOf(jobOf(ANALYZE_FILE_JOB, payload, 'p2'), {
      fileName: 'x.png',
      generation,
      result: null,
      exportResult: null,
    });
    expect(view).toEqual({
      id: 'j1',
      type: ANALYZE_FILE_JOB,
      status: 'succeeded',
      attempt: 1,
      fileId: 'f1',
      fileName: 'x.png',
      errorCode: null,
      errorMessage: null,
      createdAt: T0,
      startedAt: T0,
      finishedAt: T0,
      runAfter: null,
      providerId: 'p2',
      providerName: 'RunPod',
      model: 'm',
      mode: 'apply',
      url: null,
      host: null,
      result: null,
      trainingSetExport: null,
    });
  });

  it('shows the mode of an analysis job and none for other jobs', () => {
    const propose = { version: 2, model: 'm', mode: 'propose' };
    const details = { fileName: null, generation, result: null, exportResult: null };
    expect(jobViewOf(jobOf(ANALYZE_FILE_JOB, propose, 'p2'), details).mode).toBe('propose');
    expect(jobViewOf(jobOf(ANALYZE_FILE_JOB, { version: 1 }, null), details).mode).toBe('apply');
    expect(jobViewOf(jobOf(IMAGE_GENERATE_JOB, { v: 1, generationId: 'g' }, 'p1'), details).mode).toBeNull();
    const download = { v: 1, url: 'https://cdn.example.com/a.png', target: null, skipDuplicates: true };
    expect(jobViewOf(jobOf(FILE_DOWNLOAD_JOB, download, 'cdn'), details).mode).toBeNull();
  });

  it('jobViewOf shows provider and model of a caption job', () => {
    const payload = {
      v: 1,
      providerId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      providerName: 'Local',
      model: 'mock-vision',
      prompt: { name: 'Caption', text: 'Describe this image.' },
      force: false,
    };
    const details = { fileName: 'x.png', generation, result: 'already_captioned' as const, exportResult: null };
    const job = {
      ...jobOf(CAPTION_FILE_JOB, payload, payload.providerId),
      fileId: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
    };
    const view = jobViewOf(job, details);
    expect(view).toMatchObject({
      type: CAPTION_FILE_JOB,
      providerId: payload.providerId,
      providerName: 'Local',
      model: 'mock-vision',
      mode: null,
      result: 'already_captioned',
    });
    expect(JobViewSchema.safeParse(view).success).toBe(true);
    expect(jobViewOf(jobOf(CAPTION_FILE_JOB, { v: 9 }, 'p2'), details)).toMatchObject({
      providerName: null,
      model: null,
    });
  });

  describe('training set export', () => {
    const directory = 'D:/secret/exports';
    const payload = {
      v: 1,
      setId: '11111111-1111-4111-8111-111111111111',
      setName: 'Set',
      directory,
      folderName: 'Set 2026-11-29 0905',
      missingCaption: 'skip',
      withoutCaption: 2,
      members: [{ fileId: '22222222-2222-4222-8222-222222222222', number: 1 }],
    };
    const exportJob = { ...jobOf(TRAINING_SET_EXPORT_JOB, payload, TRAINING_SET_EXPORT_LANE), fileId: null };

    it('shows the names and no counts before a result', () => {
      const view = jobViewOf(exportJob, { fileName: null, generation: null, result: null, exportResult: null });
      expect(view.trainingSetExport).toEqual({
        setName: 'Set',
        folderName: 'Set 2026-11-29 0905',
        exported: null,
        skippedUnavailable: null,
        skippedNoCaption: null,
      });
      expect(view).toMatchObject({ providerId: null, fileId: null, providerName: null, model: null });
      expect(JobViewSchema.safeParse(view).success).toBe(true);
    });

    it('carries the counts of a result and never the directory', () => {
      const exportResult = {
        exported: 3,
        skippedUnavailable: 1,
        skippedNoCaption: 2,
        folderName: 'Set 2026-11-29 0905',
      };
      const view = jobViewOf(exportJob, { fileName: null, generation: null, result: null, exportResult });
      expect(view.trainingSetExport).toMatchObject({ exported: 3, skippedUnavailable: 1, skippedNoCaption: 2 });
      expect(JSON.stringify(view)).not.toContain('secret');
    });

    it('answers empty names for an unreadable payload and null for other jobs', () => {
      const broken = { ...exportJob, payload: { v: 9 } };
      const details = { fileName: null, generation: null, result: null, exportResult: null };
      expect(jobViewOf(broken, details).trainingSetExport).toEqual({
        setName: '',
        folderName: '',
        exported: null,
        skippedUnavailable: null,
        skippedNoCaption: null,
      });
      expect(
        jobViewOf(jobOf(IMAGE_GENERATE_JOB, { v: 1, generationId: 'g' }, 'p1'), details).trainingSetExport,
      ).toBeNull();
    });
  });
});

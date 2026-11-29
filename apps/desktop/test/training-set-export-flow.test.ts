import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { JobView, TrainingSetDetail } from '@assetforge/contracts';
import { ExportTargetError, type ExportFolders } from '@assetforge/core';
import { createHarness, type Harness } from './analysis-harness.js';
import { pngOf } from './png-fixture.js';

// The training set export end to end: the real IPC handlers, a real workspace database, the real scheduler and the
// real export folder adapter. Only the full-size renditions are faked: they copy a fixture PNG.

interface RawDatabase {
  prepare(sql: string): { run(...parameters: unknown[]): unknown };
  close(): void;
}
const Database = createRequire(import.meta.url)('better-sqlite3') as new (
  path: string,
  options: { readonly: boolean; timeout?: number },
) => RawDatabase;

const EXPORT_FAILED = 'This training set is already being exported';

/** What a test controls of the fake rendition source. */
interface RenditionControl {
  /** While set, a rendition waits for it. */
  gate: Promise<void> | null;
  /** Paths of the fixture PNG written for renditions. */
  fixture: string;
  /** While set, the third write into the export folder fails like a full disk. */
  failWrites: boolean;
}

/**
 * Whether a job of the export type is in the given state.
 *
 * @param job the job view
 * @param status the status
 * @returns whether both hold
 */
function isExport(job: JobView, status: string): boolean {
  return job.type === 'training_set.export' && job.status === status;
}

/**
 * Wraps the folder adapter so that, on request, every text write fails like a full disk.
 *
 * @param folders the real adapter
 * @param control the switch
 * @returns the wrapped adapter
 */
function failingFolders(folders: ExportFolders, control: RenditionControl): ExportFolders {
  return {
    ...folders,
    writeTextInto: async (target, text) => {
      if (control.failWrites) throw new ExportTargetError({ noSpace: true });
      return folders.writeTextInto(target, text);
    },
  };
}

describe('training set export flow', () => {
  let h: Harness;
  let control: RenditionControl;
  let workspaceId: string;
  let sources: string;
  let exports: string;

  beforeEach(async () => {
    control = { gate: null, fixture: '', failWrites: false };
    h = await createHarness({
      fastRetries: true,
      wrapExportFolders: (folders) => failingFolders(folders, control),
      trainingImages: {
        fullRendition: async () => {
          if (control.gate !== null) await control.gate;
          return control.fixture;
        },
      },
    });
    sources = join(h.base, 'sources-flow');
    exports = join(h.base, 'exports');
    await mkdir(sources, { recursive: true });
    await mkdir(exports, { recursive: true });
    control.fixture = join(sources, 'rendition.png');
    await writeFile(control.fixture, pngOf(8, 8, 3));
    workspaceId = (await h.ok('workspace:create', { name: 'Sets', rootPath: join(h.base, 'workspace') })).id;
  });
  afterEach(async () => {
    await h.call('jobs:cancelAll', {});
    await h.close();
  });

  /**
   * Imports one file with the given name and content.
   *
   * @param name the file name
   * @param content the bytes
   * @returns the file id
   */
  async function importFile(name: string, content: Buffer | string): Promise<string> {
    const path = join(sources, name);
    await writeFile(path, content);
    const [result] = await h.ok('files:import', { sourcePaths: [path] });
    if (result?.file == null) throw new Error('The file could not be imported');
    return result.file.id;
  }

  /**
   * Saves a first manual caption.
   *
   * @param fileId the file
   * @param text the caption
   */
  async function caption(fileId: string, text: string): Promise<void> {
    await h.ok('captions:save', { fileId, text, baseUpdatedAt: null });
  }

  /**
   * Creates a set holding the files.
   *
   * @param name the set name
   * @param fileIds the members in order
   * @returns the set
   */
  async function createSet(name: string, fileIds: string[]): Promise<TrainingSetDetail> {
    const set = await h.ok('trainingSets:create', { name, description: '' });
    await h.ok('trainingSets:addFiles', { setId: set.id, fileIds });
    return set;
  }

  /**
   * Imports a PNG, a JPEG and a TIFF and gives the first two a caption.
   *
   * @returns the file ids in that order
   */
  async function threeFiles(): Promise<[string, string, string]> {
    const png = await importFile('one.png', pngOf(4, 4, 1));
    const jpg = await importFile('two.jpg', 'jpeg bytes');
    const tiff = await importFile('three.tiff', 'tiff bytes');
    await caption(png, 'first\ncaption');
    await caption(tiff, 'third caption');
    return [png, jpg, tiff];
  }

  /**
   * Lists the jobs of the export type.
   *
   * @returns the views, newest first as the list answers them
   */
  async function exportJobs(): Promise<JobView[]> {
    const page = await h.ok('jobs:list', { offset: 0, limit: 100 });
    return page.items.filter((job) => job.type === 'training_set.export');
  }

  /**
   * Waits until an export job reaches the status.
   *
   * @param status the status
   * @returns the job
   */
  async function waitForExport(status: string): Promise<JobView> {
    const deadline = Date.now() + 10_000;
    for (;;) {
      const job = (await exportJobs()).find((candidate) => isExport(candidate, status));
      if (job !== undefined) return job;
      if (Date.now() > deadline) throw new Error(`No export reached ${status}`);
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }

  /**
   * Starts an export under `skip`.
   *
   * @param setId the set
   * @returns the job id
   */
  async function startExport(setId: string): Promise<string> {
    return (await h.ok('trainingSets:export', { setId, directory: exports, missingCaption: 'skip' })).jobId;
  }

  it('writes the captioned members under skip and leaves no temporary entry', async () => {
    const [png, jpg, tiff] = await threeFiles();
    const set = await createSet('Flow set', [png, jpg, tiff]);
    await startExport(set.id);
    const job = await waitForExport('succeeded');

    expect(job.trainingSetExport).toMatchObject({ exported: 2, skippedUnavailable: 0, skippedNoCaption: 1 });
    const folders = await readdir(exports);
    expect(folders).toHaveLength(1);
    const names = (await readdir(join(exports, folders[0]!))).sort();
    expect(names).toEqual(['0001.png', '0001.txt', '0002.png', '0002.txt']);
    expect(await readFile(join(exports, folders[0]!, '0001.txt'), 'utf8')).toBe('first\ncaption');
    expect(names.some((name) => name.endsWith('.tmp') || name.endsWith('.partial'))).toBe(false);
    expect(folders[0]!.endsWith('.partial')).toBe(false);
  });

  it('streams a real JPEG original byte for byte and leaves no partial or temporary entry', async () => {
    const bytes = await sharp({ create: { width: 16, height: 16, channels: 3, background: '#a33' } })
      .jpeg()
      .toBuffer();
    const jpg = await importFile('real.jpg', bytes);
    await caption(jpg, 'a real jpeg');
    const set = await createSet('Real jpeg', [jpg]);
    await startExport(set.id);
    const job = await waitForExport('succeeded');

    expect(job.trainingSetExport).toMatchObject({ exported: 1, skippedUnavailable: 0 });
    const entries = await readdir(exports);
    expect(entries).toHaveLength(1);
    expect(entries.some((name) => name.endsWith('.partial'))).toBe(false);
    const folder = join(exports, entries[0]!);
    const names = (await readdir(folder)).sort();
    expect(names).toEqual(['0001.jpg', '0001.txt']);
    expect(await readFile(join(folder, '0001.jpg'))).toEqual(bytes);
    expect(await readFile(join(folder, '0001.txt'), 'utf8')).toBe('a real jpeg');
  });

  it('a write failure on the export target fails the job and keeps the folder partial', async () => {
    const [png, jpg, tiff] = await threeFiles();
    const set = await createSet('Full disk', [png, jpg, tiff]);
    control.failWrites = true;
    await startExport(set.id);
    const job = await waitForExport('failed');

    expect(job.errorCode).toBe('export_no_space');
    expect(await readdir(exports)).toEqual([expect.stringMatching(/.partial$/)]);
  });

  it('[Ruling] a run recovered after the final rename succeeds without writing, with the same counts', async () => {
    const [png, jpg, tiff] = await threeFiles();
    const set = await createSet('Recovered', [png, jpg, tiff]);
    await h.manager.read(async (session) => {
      session.database.jobs.setExportResult = async () => {
        throw new Error('simulated stop after the final rename');
      };
    });
    await startExport(set.id);
    await waitForExport('failed');
    const folders = await readdir(exports);
    expect(folders).toHaveLength(1);
    expect(folders[0]!.endsWith('.partial')).toBe(false);

    await h.ok('workspace:close', {});
    const raw = new Database(join(h.userData, 'workspaces', workspaceId, 'assetforge.sqlite'), {
      readonly: false,
      timeout: 5000,
    });
    try {
      raw
        .prepare(
          "UPDATE job SET status = 'running', error_code = NULL, error_message = NULL, finished_at = NULL WHERE type = 'training_set.export'",
        )
        .run();
    } finally {
      raw.close();
    }
    await h.ok('workspace:open', { rootPath: join(h.base, 'workspace') });

    const job = await waitForExport('succeeded');
    expect(job.trainingSetExport).toMatchObject({ exported: 2, skippedUnavailable: 0, skippedNoCaption: 1 });
    expect(await readdir(exports)).toEqual(folders);
  });

  it('counts a member trashed after the enqueue as unavailable', async () => {
    const [png, jpg, tiff] = await threeFiles();
    await caption(jpg, 'second caption');
    const set = await createSet('Trashed', [png, tiff, jpg]);
    let release!: () => void;
    control.gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await startExport(set.id);
    await waitForExport('running');
    await h.ok('files:trashMany', { fileIds: [jpg] });
    release();

    const job = await waitForExport('succeeded');
    expect(job.trainingSetExport).toMatchObject({ exported: 2, skippedUnavailable: 1, skippedNoCaption: 0 });
  });

  it('never pauses a host or lists the export under removed providers when the storage is unreachable', async () => {
    const [png, jpg, tiff] = await threeFiles();
    const set = await createSet('Unreachable', [png, jpg, tiff]);
    await h.manager.read(async (session) => {
      session.storage.isReachable = async () => false;
    });
    await startExport(set.id);
    await waitForExport('failed');

    const summary = await h.ok('jobs:summary', {});
    expect(summary.pausedHosts).toEqual([]);
    expect(summary.paused).toEqual([]);
    const removed = await h.ok('jobs:list', { offset: 0, limit: 100, providerRemoved: true });
    expect(removed.items).toEqual([]);
  });

  it('runs two exports of different sets one after the other', async () => {
    const [png, jpg, tiff] = await threeFiles();
    const first = await createSet('First', [png, tiff]);
    const second = await createSet('Second', [png, jpg, tiff]);
    let release!: () => void;
    control.gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await startExport(first.id);
    await startExport(second.id);
    await waitForExport('running');
    await new Promise((resolve) => setTimeout(resolve, 150));
    const during = await exportJobs();
    expect(during.filter((job) => job.status === 'running')).toHaveLength(1);
    release();

    const deadline = Date.now() + 10_000;
    for (;;) {
      const jobs = await exportJobs();
      expect(jobs.filter((job) => job.status === 'running').length).toBeLessThanOrEqual(1);
      if (jobs.length === 2 && jobs.every((job) => job.status === 'succeeded')) break;
      if (Date.now() > deadline) throw new Error('The exports did not finish');
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  });

  it('refuses a second export of the same set while the first is waiting', async () => {
    const [png, jpg, tiff] = await threeFiles();
    const set = await createSet('Twice', [png, jpg, tiff]);
    let release!: () => void;
    control.gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await startExport(set.id);
    const second = await h.call('trainingSets:export', { setId: set.id, directory: exports, missingCaption: 'skip' });
    expect(second.ok).toBe(false);
    if (!second.ok) expect(second.error.message).toBe(EXPORT_FAILED);
    release();
    await waitForExport('succeeded');
  });
});

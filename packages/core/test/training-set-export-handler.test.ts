import { describe, expect, it } from 'vitest';
import type { FileRecord, TrainingSetExportPayload, TrainingSetExportResult } from '@assetforge/contracts';
import {
  createExportProgressTracker,
  createTrainingSetExportHandler,
  JobError,
  type ExportFolders,
  type ExportFolderTarget,
  type ExportWriteOutcome,
  ExportTargetError,
  type Job,
  type TrainingImageSource,
  type WorkspaceSession,
} from '../src/index.js';

const SET = '22222222-2222-4222-8222-222222222222';
const JOB_ID = '33333333-3333-4333-8333-333333333333';
const FOLDER = 'Cats 2026-11-29 0905';
const DIRECTORY = '/export';

/** An in-memory export directory: folders hold file names. */
class FakeFolders implements ExportFolders {
  readonly folders = new Map<string, Set<string>>();
  readonly calls: string[] = [];
  readonly written = new Map<string, string>();
  checkError: Error | null = null;
  free: number | null = null;
  outcomes = new Map<string, ExportWriteOutcome>();
  copyThrows = false;
  copyFailure: Error | null = null;
  textFailure: Error | null = null;

  async checkDirectory(): Promise<void> {
    if (this.checkError !== null) throw this.checkError;
  }
  async exists(_directory: string, name: string): Promise<boolean> {
    return this.folders.has(name);
  }
  async freeBytes(): Promise<number | null> {
    return this.free;
  }
  async createPartial(_directory: string, folderName: string): Promise<boolean> {
    this.calls.push('createPartial');
    this.folders.set(`${folderName}.partial`, new Set());
    return true;
  }
  async copyInto(
    target: ExportFolderTarget & { name: string },
    source: { absolutePath: string; expectedSha256: string | null },
    _signal?: AbortSignal,
  ): Promise<ExportWriteOutcome> {
    this.calls.push(`copy ${target.name} ${source.absolutePath} ${source.expectedSha256 ?? 'none'}`);
    if (this.copyFailure !== null) throw this.copyFailure;
    if (this.copyThrows) throw new Error('disk gone');
    const outcome = this.outcomes.get(target.name) ?? 'written';
    if (outcome === 'written') this.folders.get(`${target.folderName}.partial`)!.add(target.name);
    return outcome;
  }
  async writeTextInto(target: ExportFolderTarget & { name: string }, text: string): Promise<void> {
    this.calls.push(`text ${target.name}`);
    if (this.textFailure !== null) throw this.textFailure;
    this.written.set(target.name, text);
    this.folders.get(`${target.folderName}.partial`)!.add(target.name);
  }
  async removeFromPartial(target: ExportFolderTarget, names: readonly string[]): Promise<void> {
    this.calls.push(`remove ${names.join(',')}`);
    for (const name of names) this.folders.get(`${target.folderName}.partial`)?.delete(name);
  }
  async listPartial(target: ExportFolderTarget): Promise<string[]> {
    return [...(this.folders.get(`${target.folderName}.partial`) ?? [])];
  }
  async finish(target: ExportFolderTarget): Promise<boolean> {
    this.calls.push('finish');
    if (this.folders.has(target.folderName)) return false;
    this.folders.set(target.folderName, this.folders.get(`${target.folderName}.partial`)!);
    this.folders.delete(`${target.folderName}.partial`);
    return true;
  }
  async listFinal(target: ExportFolderTarget): Promise<string[] | null> {
    const names = this.folders.get(target.folderName);
    return names === undefined ? null : [...names];
  }
}

/** One file record. */
function fileOf(id: string, mimeType: string, patch: Partial<FileRecord> = {}): FileRecord {
  return {
    id,
    relativePath: `a/${id}`,
    mimeType,
    sizeBytes: 100,
    sha256: `sha-${id}`,
    status: 'complete',
    deletedAt: null,
    assetTrashed: false,
    ...patch,
  } as FileRecord;
}

/** The harness: a fake session, folders, images and the handler. */
function harness() {
  const files = new Map<string, FileRecord>();
  const captions = new Map<string, string>();
  const results: { id: string; result: TrainingSetExportResult }[] = [];
  const logs: string[] = [];
  const state = { reachable: true, absolutePathThrows: false };
  const session = {
    now: () => new Date('2026-11-29T10:00:00.000Z'),
    log: (line: string) => logs.push(line),
    storage: {
      isReachable: async () => state.reachable,
      absolutePath: async (path: string) => `/ws/${path}`,
    },
    database: {
      files: { get: async (id: string) => files.get(id) ?? null },
      captions: {
        get: async (id: string) => ({
          caption: captions.has(id) ? { text: captions.get(id)! } : null,
          proposal: null,
        }),
      },
      jobs: {
        setExportResult: async (id: string, outcome: { result: TrainingSetExportResult }) => {
          results.push({ id, result: outcome.result });
          return true;
        },
      },
    },
  } as unknown as WorkspaceSession;
  const folders = new FakeFolders();
  const renditions = { path: '/cache/full.png' as string | null, wait: false, calls: 0 };
  const images: TrainingImageSource = {
    fullRendition: (_request, signal) => {
      renditions.calls += 1;
      if (!renditions.wait) return Promise.resolve(renditions.path);
      return new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason));
      });
    },
  };
  const progress = createExportProgressTracker();
  const handler = createTrainingSetExportHandler({ session, folders, images, progress });
  const payloadOf = (ids: string[], patch: Partial<TrainingSetExportPayload> = {}): TrainingSetExportPayload => ({
    v: 1,
    setId: SET,
    setName: 'Cats',
    directory: DIRECTORY,
    folderName: FOLDER,
    missingCaption: 'empty',
    withoutCaption: 0,
    members: ids.map((fileId, index) => ({ fileId, number: index + 1 })),
    ...patch,
  });
  const jobOf = (payload: unknown): Job => ({ id: JOB_ID, payload }) as unknown as Job;
  const run = (payload: unknown, signal = new AbortController().signal) => handler.run(jobOf(payload), signal);
  return { files, captions, results, logs, state, folders, images, renditions, progress, handler, payloadOf, run };
}

/** The error code of a rejection. */
async function codeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    return (error as JobError).code;
  }
  return 'none';
}

const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const C = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

/** Three files (PNG, JPEG, TIFF) with captions. */
function threeFiles(h: ReturnType<typeof harness>) {
  h.files.set(A, fileOf(A, 'image/png'));
  h.files.set(B, fileOf(B, 'image/jpeg'));
  h.files.set(C, fileOf(C, 'image/tiff'));
  h.captions.set(A, 'a cat');
  h.captions.set(B, 'line one\nline two');
  h.captions.set(C, 'a tiff');
}

describe('training set export handler', () => {
  it('has the shape of an io job that is requeued', () => {
    const h = harness();
    expect(h.handler.resourceClass).toBe('io');
    expect(h.handler.onInterrupted).toBe('requeue');
  });

  it('writes numbered images and texts and finishes last', async () => {
    const h = harness();
    threeFiles(h);
    await h.run(h.payloadOf([A, B, C]));
    expect([...h.folders.folders.get(FOLDER)!].sort()).toEqual([
      '0001.png',
      '0001.txt',
      '0002.jpg',
      '0002.txt',
      '0003.png',
      '0003.txt',
    ]);
    expect(h.folders.calls.at(-1)).toBe('finish');
    expect(h.folders.calls).toContain('copy 0001.png /ws/a/' + A + ' sha-' + A);
    expect(h.folders.calls).toContain('copy 0003.png /cache/full.png none');
    expect(h.results).toEqual([
      { id: JOB_ID, result: { exported: 3, skippedUnavailable: 0, skippedNoCaption: 0, folderName: FOLDER } },
    ]);
    expect(h.progress.current()).toBeNull();
  });

  it('passes a caption through unchanged and writes an empty text under empty', async () => {
    const h = harness();
    threeFiles(h);
    h.captions.delete(A);
    await h.run(h.payloadOf([A, B]));
    expect(h.folders.written.get('0001.txt')).toBe('');
    expect(h.folders.written.get('0002.txt')).toBe('line one\nline two');
  });

  it('reads the caption when the member is written', async () => {
    const h = harness();
    threeFiles(h);
    h.captions.set(A, 'changed later');
    await h.run(h.payloadOf([A]));
    expect(h.folders.written.get('0001.txt')).toBe('changed later');
  });

  it('skips a caption removed meanwhile under skip and removes its old files', async () => {
    const h = harness();
    threeFiles(h);
    h.captions.delete(A);
    h.folders.folders.set(`${FOLDER}.partial`, new Set(['0001.png', '0001.txt']));
    await h.run(h.payloadOf([A, B], { missingCaption: 'skip', withoutCaption: 2 }));
    expect(h.folders.calls).toContain('remove 0001.png,0001.jpg,0001.webp,0001.txt');
    expect(h.folders.folders.get(FOLDER)!.has('0001.png')).toBe(false);
    expect(h.results[0]!.result).toEqual({
      exported: 1,
      skippedUnavailable: 0,
      skippedNoCaption: 3,
      folderName: FOLDER,
    });
  });

  it('skips members that are no longer exportable', async () => {
    const h = harness();
    threeFiles(h);
    h.files.set(A, fileOf(A, 'image/png', { deletedAt: 'x' }));
    h.files.delete(B);
    h.files.set(C, fileOf(C, 'image/tiff', { assetTrashed: true }));
    await h.run(h.payloadOf([A, B, C]));
    expect(h.results[0]!.result.skippedUnavailable).toBe(3);
    expect(h.results[0]!.result.exported).toBe(0);
  });

  describe('recovery', () => {
    it('only the final folder exists: writes nothing and stores recomputed counts', async () => {
      const h = harness();
      threeFiles(h);
      h.folders.folders.set(FOLDER, new Set(['0001.png', '0001.txt', '0003.jpg', '0003.txt']));
      await h.run(h.payloadOf([A, B, C, A], { withoutCaption: 1 }));
      expect(h.folders.calls).toEqual([]);
      expect(h.results[0]!.result).toEqual({
        exported: 2,
        skippedNoCaption: 1,
        skippedUnavailable: 2,
        folderName: FOLDER,
      });
    });

    it('a partial folder is continued: no createPartial, no free-space check', async () => {
      const h = harness();
      threeFiles(h);
      h.folders.free = 0;
      h.folders.folders.set(`${FOLDER}.partial`, new Set(['0001.png']));
      await h.run(h.payloadOf([A, B]));
      expect(h.folders.calls).not.toContain('createPartial');
      expect(h.folders.calls.filter((call) => call.startsWith('copy')).length).toBe(2);
      expect(h.results[0]!.result.exported).toBe(2);
    });

    it('neither exists: creates the partial folder first', async () => {
      const h = harness();
      threeFiles(h);
      await h.run(h.payloadOf([A]));
      expect(h.folders.calls[0]).toBe('createPartial');
    });
  });

  describe('temporary files', () => {
    it('removes its own leftover .tmp names and leaves others alone', async () => {
      const h = harness();
      threeFiles(h);
      h.folders.folders.set(`${FOLDER}.partial`, new Set(['0002.png.tmp', 'notes.tmp']));
      await h.run(h.payloadOf([A]));
      const names = h.folders.folders.get(FOLDER)!;
      expect(names.has('0002.png.tmp')).toBe(false);
      expect(names.has('notes.tmp')).toBe(true);
      expect([...names].filter((name) => /^\d+\./.test(name) && name.endsWith('.tmp'))).toEqual([]);
    });
  });

  describe('storage', () => {
    it('skips a member whose binary is missing and succeeds', async () => {
      const h = harness();
      threeFiles(h);
      h.folders.outcomes.set('0001.png', 'source_missing');
      await h.run(h.payloadOf([A, B]));
      expect(h.results[0]!.result).toMatchObject({ exported: 1, skippedUnavailable: 1 });
    });

    it('fails with storage_unreachable before reading a binary, without finish or result', async () => {
      const h = harness();
      threeFiles(h);
      h.state.reachable = false;
      expect(await codeOf(h.run(h.payloadOf([A])))).toBe('storage_unreachable');
      expect(h.folders.calls).not.toContain('finish');
      expect(h.results).toEqual([]);
      expect(h.progress.current()).toBeNull();
    });

    it('a failing copy with unreachable storage is storage_unreachable, with reachable storage a skip', async () => {
      const h = harness();
      threeFiles(h);
      h.folders.copyThrows = true;
      await h.run(h.payloadOf([A]));
      expect(h.results[0]!.result.skippedUnavailable).toBe(1);
      const g = harness();
      threeFiles(g);
      g.folders.copyThrows = true;
      const copy = g.folders.copyInto.bind(g.folders);
      type CopyArguments = Parameters<FakeFolders['copyInto']>;
      g.folders.copyInto = async (...copyArguments: CopyArguments) => {
        g.state.reachable = false;
        return copy(...copyArguments);
      };
      expect(await codeOf(g.run(g.payloadOf([A])))).toBe('storage_unreachable');
    });

    it('a failed write to the target fails the job and leaves the partial folder', async () => {
      const noSpace = harness();
      threeFiles(noSpace);
      noSpace.folders.copyFailure = new ExportTargetError({ noSpace: true });
      expect(await codeOf(noSpace.run(noSpace.payloadOf([A, B])))).toBe('export_no_space');
      expect(noSpace.folders.calls).not.toContain('finish');
      expect(noSpace.folders.folders.has(`${FOLDER}.partial`)).toBe(true);
      expect(noSpace.results).toEqual([]);
      const gone = harness();
      threeFiles(gone);
      gone.folders.textFailure = new ExportTargetError({ noSpace: false });
      expect(await codeOf(gone.run(gone.payloadOf([A, B])))).toBe('export_location_unreachable');
      expect(gone.folders.calls).not.toContain('finish');
      expect(gone.results).toEqual([]);
    });

    it('a rendition that fails with unreachable storage is storage_unreachable', async () => {
      const h = harness();
      threeFiles(h);
      h.renditions.path = null;
      const rendition = h.images.fullRendition.bind(h.images);
      h.images.fullRendition = async (...renditionArguments) => {
        h.state.reachable = false;
        return rendition(...renditionArguments);
      };
      expect(await codeOf(h.run(h.payloadOf([C])))).toBe('storage_unreachable');
      expect(h.results).toEqual([]);
    });

    it('the retry continues into the same partial folder', async () => {
      const h = harness();
      threeFiles(h);
      h.state.reachable = false;
      await codeOf(h.run(h.payloadOf([A])));
      h.state.reachable = true;
      await h.run(h.payloadOf([A]));
      expect(h.folders.calls.filter((call) => call === 'createPartial').length).toBe(1);
      expect(h.results[0]!.result.exported).toBe(1);
    });

    it('a checksum mismatch counts as unavailable and leaves no file of that number', async () => {
      const h = harness();
      threeFiles(h);
      h.folders.outcomes.set('0001.png', 'mismatch');
      await h.run(h.payloadOf([A, B]));
      expect(h.results[0]!.result).toMatchObject({ exported: 1, skippedUnavailable: 1 });
      expect([...h.folders.folders.get(FOLDER)!].filter((name) => name.startsWith('0001'))).toEqual([]);
    });

    it('a rendition that cannot be made is unavailable', async () => {
      const h = harness();
      threeFiles(h);
      h.renditions.path = null;
      await h.run(h.payloadOf([C]));
      expect(h.results[0]!.result.skippedUnavailable).toBe(1);
    });
  });

  describe('cancel and failures', () => {
    it('stops while a rendition waits, keeps the partial folder and tracks cancelling', async () => {
      const h = harness();
      threeFiles(h);
      h.renditions.wait = true;
      const controller = new AbortController();
      const run = h.run(h.payloadOf([C]), controller.signal);
      while (h.renditions.calls === 0) await new Promise((resolve) => setTimeout(resolve, 0));
      controller.abort(new Error('cancelled'));
      await Promise.resolve();
      expect(h.progress.current()?.cancelling).toBe(true);
      await expect(run).rejects.toThrow('cancelled');
      expect(h.progress.current()).toBeNull();
      expect(h.folders.calls).not.toContain('finish');
      expect(h.folders.folders.has(`${FOLDER}.partial`)).toBe(true);
      expect(h.results).toEqual([]);
    });

    it('a port that throws leaves no progress, logs one line and ends as internal_error', async () => {
      const h = harness();
      threeFiles(h);
      h.folders.writeTextInto = async () => {
        throw new TypeError('secret /path');
      };
      expect(await codeOf(h.run(h.payloadOf([A])))).toBe('internal_error');
      expect(h.progress.current()).toBeNull();
      expect(h.logs).toHaveLength(1);
      expect(h.logs[0]).toContain('Training set export failed unexpectedly');
      expect(h.logs[0]).not.toContain('secret');
    });

    it('an unreadable payload is internal_error and writes nothing', async () => {
      const h = harness();
      expect(await codeOf(h.run({ v: 9 }))).toBe('internal_error');
      expect(h.logs).toEqual([]);
    });

    it('an unusable directory is export_location_unreachable', async () => {
      const h = harness();
      threeFiles(h);
      h.folders.checkError = new Error('nope');
      expect(await codeOf(h.run(h.payloadOf([A])))).toBe('export_location_unreachable');
      expect(h.folders.calls).toEqual([]);
    });

    it('too little free space on a fresh run is export_no_space and creates nothing', async () => {
      const h = harness();
      threeFiles(h);
      h.folders.free = 150;
      expect(await codeOf(h.run(h.payloadOf([A, B])))).toBe('export_no_space');
      expect(h.folders.calls).not.toContain('createPartial');
    });

    it('a final folder that appeared meanwhile fails the run without a result', async () => {
      const h = harness();
      threeFiles(h);
      const finish = h.folders.finish.bind(h.folders);
      h.folders.finish = async (target) => {
        h.folders.folders.set(target.folderName, new Set());
        return finish(target);
      };
      expect(await codeOf(h.run(h.payloadOf([A])))).toBe('export_location_unreachable');
      expect(h.results).toEqual([]);
    });
  });
});

import { describe, expect, it } from 'vitest';
import { ANALYZE_FILE_JOB, type AnalysisTarget } from '@assetforge/contracts';
import {
  ANALYSIS_PROMPT_VERSION,
  ENQUEUE_CHUNK,
  enqueueAnalysis,
  InvalidOperationError,
  previewAnalysis,
  trashAsset,
  createAsset,
  type JobControl,
  type NewJob,
} from '../src/index.js';
import { PROVIDER, setup, T0, UNKNOWN_ID, type Setup } from './analysis-setup.js';
import { trashForTest } from './fakes.js';

/** A job control that cancels nothing. */
const IDLE_CONTROL: JobControl = {
  wake() {},
  async cancel() {},
  async cancelAll() {
    return 0;
  },
};

const MODEL = 'llava:13b';

const PROMPT = { name: 'Detail', text: 'T', maxTags: 30 };

const ENTRY = { id: '11111111-1111-4111-8111-111111111111', name: 'RunPod' };

function request(
  target: AnalysisTarget,
  patch: {
    mode?: 'apply' | 'propose';
    force?: boolean;
    model?: string;
    prompt?: typeof PROMPT;
    entry?: typeof ENTRY;
  } = {},
) {
  return {
    target,
    model: MODEL,
    mode: 'apply' as const,
    force: false,
    provider: PROVIDER,
    prompt: PROMPT,
    entry: ENTRY,
    ...patch,
  };
}

function analysed(c: Setup, fileId: string, model = MODEL): void {
  const rec = c.db.files.records.get(fileId)!;
  c.db.analyses.rows.set(fileId, {
    fileId,
    sha256: rec.sha256!,
    provider: PROVIDER,
    model,
    promptVersion: ANALYSIS_PROMPT_VERSION,
    promptName: null,
    analysedAt: T0,
  });
}

/** Records every `jobs.enqueue` call. */
function spyEnqueue(c: Setup): NewJob[][] {
  const calls: NewJob[][] = [];
  const original = c.db.jobs.enqueue.bind(c.db.jobs);
  c.db.jobs.enqueue = async (r) => {
    calls.push([...r.jobs]);
    return original(r);
  };
  return calls;
}

describe('enqueueAnalysis', () => {
  it('enqueues a v4 job in the lane of the entry per analysable file and counts the rest', async () => {
    const c = await setup();
    const queued = await c.importOne('queued.png');
    const pending = c.seedFile({ status: 'pending', sha256: null });
    const blend = await c.importOne('scene.blend');
    await enqueueAnalysis(c.session, request({ kind: 'files', fileIds: [queued.id] }));

    const result = await enqueueAnalysis(
      c.session,
      request({ kind: 'files', fileIds: [c.file.id, UNKNOWN_ID, pending.id, blend.id, queued.id] }),
    );

    expect(result).toEqual({
      enqueued: 1,
      skipped: { notFound: 1, notAnalysable: 2, alreadyQueued: 1, alreadyAnalysed: 0 },
    });
    expect(c.db.jobs.rows.find((j) => j.fileId === c.file.id)).toMatchObject({
      type: ANALYZE_FILE_JOB,
      resourceClass: 'local_gpu',
      status: 'queued',
      lane: ENTRY.id,
      payload: { version: 4, model: MODEL, mode: 'apply', prompt: PROMPT, providerName: 'RunPod' },
      dedupeKey: `vision.analyze_file:${c.file.id}`,
    });
  });

  it('skips files analysed with the model unless forced', async () => {
    const c = await setup();
    const other = await c.importOne('other.png');
    analysed(c, c.file.id);
    analysed(c, other.id, 'another-model');
    const target: AnalysisTarget = { kind: 'files', fileIds: [c.file.id, other.id] };

    expect(await enqueueAnalysis(c.session, request(target))).toEqual({
      enqueued: 1,
      skipped: { notFound: 0, notAnalysable: 0, alreadyQueued: 0, alreadyAnalysed: 1 },
    });
    expect(c.db.jobs.rows.map((j) => j.fileId)).toEqual([other.id]);

    expect(await enqueueAnalysis(c.session, request(target, { force: true }))).toEqual({
      enqueued: 1,
      skipped: { notFound: 0, notAnalysable: 0, alreadyQueued: 1, alreadyAnalysed: 0 },
    });
    expect(c.db.jobs.rows.map((j) => j.fileId).sort()).toEqual([c.file.id, other.id].sort());
  });

  it('skips a file analysed with the model when another entry asks, and gives every job its entry', async () => {
    const c = await setup();
    const other = await c.importOne('other.png');
    analysed(c, c.file.id);
    const second = { id: '22222222-2222-4222-8222-222222222222', name: 'Second' };

    expect(
      await enqueueAnalysis(c.session, request({ kind: 'files', fileIds: [c.file.id, other.id] }, { entry: second })),
    ).toEqual({
      enqueued: 1,
      skipped: { notFound: 0, notAnalysable: 0, alreadyQueued: 0, alreadyAnalysed: 1 },
    });
    expect(c.db.jobs.rows).toHaveLength(1);
    expect(c.db.jobs.rows[0]).toMatchObject({
      fileId: other.id,
      lane: second.id,
      payload: { version: 4, model: MODEL, mode: 'apply', prompt: PROMPT, providerName: 'Second' },
    });
  });

  it('counts a file with a waiting proposal of the model as analysed', async () => {
    const c = await setup();
    await c.db.analyses.propose({
      fileId: c.file.id,
      sha256: c.file.sha256!,
      provider: PROVIDER,
      model: MODEL,
      promptVersion: ANALYSIS_PROMPT_VERSION,
      tags: [{ name: 'car', displayName: 'car' }],
      promptName: null,
      createdAt: T0,
    });
    const result = await enqueueAnalysis(c.session, request({ kind: 'files', fileIds: [c.file.id] }));
    expect(result.skipped.alreadyAnalysed).toBe(1);
  });

  it('proposes for one listed file, ignoring the fingerprint', async () => {
    const c = await setup();
    analysed(c, c.file.id);
    const result = await enqueueAnalysis(
      c.session,
      request({ kind: 'files', fileIds: [c.file.id] }, { mode: 'propose' }),
    );
    expect(result).toEqual({
      enqueued: 1,
      skipped: { notFound: 0, notAnalysable: 0, alreadyQueued: 0, alreadyAnalysed: 0 },
    });
    expect(c.db.jobs.rows[0]!.payload).toEqual({
      version: 4,
      model: MODEL,
      mode: 'propose',
      prompt: PROMPT,
      providerName: 'RunPod',
    });
  });

  it('refuses propose for anything but a one-file list', async () => {
    const c = await setup();
    const other = await c.importOne('other.png');
    const targets: AnalysisTarget[] = [
      { kind: 'files', fileIds: [c.file.id, other.id] },
      { kind: 'fileFilter', filter: { scope: { kind: 'all' } } },
      { kind: 'asset', assetId: UNKNOWN_ID },
      { kind: 'assetFilter', filter: {} },
    ];
    for (const target of targets) {
      await expect(enqueueAnalysis(c.session, request(target, { mode: 'propose' }))).rejects.toBeInstanceOf(
        InvalidOperationError,
      );
    }
    expect(c.db.jobs.rows).toEqual([]);
  });

  it('enqueues a large filter target in chunks of at most 500', async () => {
    const c = await setup();
    for (let i = 0; i < 1200; i++) c.seedFile();
    const calls = spyEnqueue(c);

    const result = await enqueueAnalysis(
      c.session,
      request({ kind: 'fileFilter', filter: { scope: { kind: 'all' } } }),
    );

    expect(ENQUEUE_CHUNK).toBe(500);
    expect(result).toEqual({
      enqueued: 1201,
      skipped: { notFound: 0, notAnalysable: 0, alreadyQueued: 0, alreadyAnalysed: 0 },
    });
    expect(calls.map((jobs) => jobs.length)).toEqual([500, 500, 201]);
    expect(new Set(calls.flat().map((job) => job.operation?.id)).size).toBe(1);
    expect(calls[0]![0]!.operation).toMatchObject({ name: 'Analysis' });
    expect(new Set(c.db.jobs.rows.map((j) => j.fileId)).size).toBe(1201);
  });

  it('enqueues the analysable files of an asset', async () => {
    const c = await setup();
    const assetId = crypto.randomUUID();
    const a = c.seedFile({ assetId, role: 'reference' });
    c.seedFile({ assetId, role: 'reference', mimeType: 'model/gltf-binary', kind: 'model' });
    c.seedFile();
    const result = await enqueueAnalysis(c.session, request({ kind: 'asset', assetId }));
    expect(result).toEqual({
      enqueued: 1,
      skipped: { notFound: 0, notAnalysable: 1, alreadyQueued: 0, alreadyAnalysed: 0 },
    });
    expect(c.db.jobs.rows.map((j) => j.fileId)).toEqual([a.id]);
  });

  it('writes the prompt into the payload of every job', async () => {
    const c = await setup();
    for (let i = 0; i < 3; i++) c.seedFile();
    await enqueueAnalysis(c.session, request({ kind: 'fileFilter', filter: { scope: { kind: 'all' } } }));
    expect(c.db.jobs.rows).toHaveLength(4);
    for (const job of c.db.jobs.rows)
      expect(job.payload).toEqual({ version: 4, model: MODEL, mode: 'apply', prompt: PROMPT, providerName: 'RunPod' });
  });

  it('counts a file analysed with another prompt as analysed unless forced', async () => {
    const c = await setup();
    analysed(c, c.file.id);
    c.db.analyses.rows.set(c.file.id, { ...c.db.analyses.rows.get(c.file.id)!, promptName: 'A' });
    const promptB = { name: 'B', text: 'Second', maxTags: 7 };

    expect(
      await enqueueAnalysis(c.session, request({ kind: 'files', fileIds: [c.file.id] }, { prompt: promptB })),
    ).toEqual({
      enqueued: 0,
      skipped: { notFound: 0, notAnalysable: 0, alreadyQueued: 0, alreadyAnalysed: 1 },
    });
    expect(
      await enqueueAnalysis(
        c.session,
        request({ kind: 'files', fileIds: [c.file.id] }, { prompt: promptB, force: true }),
      ),
    ).toEqual({ enqueued: 1, skipped: { notFound: 0, notAnalysable: 0, alreadyQueued: 0, alreadyAnalysed: 0 } });
    expect(c.db.jobs.rows[0]!.payload).toEqual({
      version: 4,
      model: MODEL,
      mode: 'apply',
      prompt: promptB,
      providerName: 'RunPod',
    });
  });

  it('does not call enqueue when nothing is to be queued', async () => {
    const c = await setup();
    const calls = spyEnqueue(c);
    analysed(c, c.file.id);
    await enqueueAnalysis(c.session, request({ kind: 'files', fileIds: [c.file.id] }));
    expect(calls).toEqual([]);
  });
});

describe('previewAnalysis', () => {
  it('counts the target with the fingerprint of the model', async () => {
    const c = await setup();
    const queued = await c.importOne('queued.png');
    const done = await c.importOne('done.png');
    await c.importOne('scene.blend');
    await enqueueAnalysis(c.session, request({ kind: 'files', fileIds: [queued.id] }));
    analysed(c, done.id);

    expect(
      await previewAnalysis(c.session, {
        target: { kind: 'fileFilter', filter: { scope: { kind: 'all' } } },
        model: MODEL,
        provider: PROVIDER,
        entry: ENTRY,
      }),
    ).toEqual({
      analysable: 1,
      alreadyAnalysed: 1,
      alreadyQueued: 1,
      notAnalysable: 1,
    });
    expect(
      (
        await previewAnalysis(c.session, {
          target: { kind: 'files', fileIds: [done.id] },
          model: 'another-model',
          provider: PROVIDER,
          entry: ENTRY,
        })
      ).analysable,
    ).toBe(1);
  });

  it('counts a file that is analysed and also queued as queued, as a forced enqueue answers it', async () => {
    const c = await setup();
    const fresh = await c.importOne('fresh.png');
    analysed(c, c.file.id);
    await enqueueAnalysis(c.session, request({ kind: 'files', fileIds: [c.file.id] }, { force: true }));
    const target: AnalysisTarget = { kind: 'files', fileIds: [c.file.id, fresh.id] };

    expect(await previewAnalysis(c.session, { target, model: MODEL, provider: PROVIDER, entry: ENTRY })).toEqual({
      analysable: 1,
      alreadyAnalysed: 0,
      alreadyQueued: 1,
      notAnalysable: 0,
    });
    expect(await enqueueAnalysis(c.session, request(target, { force: true }))).toEqual({
      enqueued: 1,
      skipped: { notFound: 0, notAnalysable: 0, alreadyQueued: 1, alreadyAnalysed: 0 },
    });
  });

  it('an enqueue without force counts an analysed and queued file as queued, as the preview does', async () => {
    const c = await setup();
    const fresh = await c.importOne('fresh.png');
    analysed(c, c.file.id);
    await enqueueAnalysis(c.session, request({ kind: 'files', fileIds: [c.file.id] }, { force: true }));
    const target: AnalysisTarget = { kind: 'files', fileIds: [c.file.id, fresh.id] };

    expect(await previewAnalysis(c.session, { target, model: MODEL, provider: PROVIDER, entry: ENTRY })).toMatchObject({
      alreadyAnalysed: 0,
      alreadyQueued: 1,
    });
    expect(await enqueueAnalysis(c.session, request(target))).toEqual({
      enqueued: 1,
      skipped: { notFound: 0, notAnalysable: 0, alreadyQueued: 1, alreadyAnalysed: 0 },
    });
  });
});

describe('trashed files', () => {
  it('enqueue counts a trashed file as not analysable and creates no job', async () => {
    const c = await setup();
    const live = await c.importOne('live.png');
    await trashForTest(c.session, [c.file.id]);

    const byIds = await enqueueAnalysis(c.session, request({ kind: 'files', fileIds: [c.file.id] }));
    expect(byIds).toEqual({
      enqueued: 0,
      skipped: { notFound: 0, notAnalysable: 1, alreadyQueued: 0, alreadyAnalysed: 0 },
    });
    const byFilter = await enqueueAnalysis(
      c.session,
      request({ kind: 'fileFilter', filter: { scope: { kind: 'all' } } }),
    );
    expect(byFilter.enqueued).toBe(1);
    expect(c.db.jobs.rows.map((j) => j.fileId)).toEqual([live.id]);
    expect(c.db.jobs.rows.some((j) => j.fileId === c.file.id)).toBe(false);
  });

  it('previewAnalysis counts agree', async () => {
    const c = await setup();
    await trashForTest(c.session, [c.file.id]);
    expect(
      await previewAnalysis(c.session, {
        target: { kind: 'files', fileIds: [c.file.id] },
        model: MODEL,
        provider: PROVIDER,
        entry: ENTRY,
      }),
    ).toEqual({
      analysable: 0,
      alreadyAnalysed: 0,
      alreadyQueued: 0,
      notAnalysable: 1,
    });
    expect(
      (
        await previewAnalysis(c.session, {
          target: { kind: 'fileFilter', filter: { scope: { kind: 'all' } } },
          model: MODEL,
          provider: PROVIDER,
          entry: ENTRY,
        })
      ).analysable,
    ).toBe(0);
  });
});

describe('the file scope of a trashed asset', () => {
  it('enqueues nothing and counts the files as not analysable', async () => {
    const c = await setup();
    const types = await c.db.assetTypes.list();
    const asset = await createAsset(c.session, { name: 'Pump', typeId: types[0]!.id });
    c.seedFile({ assetId: asset.id, role: 'reference' });
    await trashAsset(c.session, IDLE_CONTROL, asset.id);
    const target: AnalysisTarget = {
      kind: 'fileFilter',
      filter: { scope: { kind: 'trashedAsset', assetId: asset.id } },
    };

    const result = await enqueueAnalysis(c.session, request(target));

    expect(result.enqueued).toBe(0);
    expect(c.db.jobs.rows).toEqual([]);
    const preview = await previewAnalysis(c.session, { target, model: MODEL, provider: PROVIDER, entry: ENTRY });
    expect(preview.analysable).toBe(0);
  });
});

describe('an asset target in the trash', () => {
  it('is refused by the preview and the enqueue, while an unknown asset still counts nothing', async () => {
    const c = await setup();
    const types = await c.db.assetTypes.list();
    const asset = await createAsset(c.session, { name: 'Pump', typeId: types[0]!.id });
    await trashAsset(c.session, IDLE_CONTROL, asset.id);
    const trashed: AnalysisTarget = { kind: 'asset', assetId: asset.id };
    const preview = { target: trashed, model: MODEL, provider: PROVIDER, entry: ENTRY };

    await expect(previewAnalysis(c.session, preview)).rejects.toThrow('The asset is in the trash');
    await expect(enqueueAnalysis(c.session, request(trashed))).rejects.toBeInstanceOf(InvalidOperationError);

    const unknown: AnalysisTarget = { kind: 'asset', assetId: UNKNOWN_ID };
    expect((await enqueueAnalysis(c.session, request(unknown))).enqueued).toBe(0);
    await expect(previewAnalysis(c.session, { ...preview, target: unknown })).resolves.toBeDefined();
  });
});

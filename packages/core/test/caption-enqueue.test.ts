import { describe, expect, it } from 'vitest';
import { CAPTION_FILE_JOB, type AnalysisTarget } from '@assetforge/contracts';
import {
  createAsset,
  enqueueCaptions,
  previewCaptions,
  trashAsset,
  type EnqueueCaptionRequest,
  type JobControl,
} from '../src/index.js';
import { setup, T0, UNKNOWN_ID, type Setup } from './analysis-setup.js';
import { connectCaptions } from './memory-captions.js';

/** A job control that cancels nothing. */
const IDLE_CONTROL: JobControl = {
  wake() {},
  async cancel() {},
  async cancelAll() {
    return 0;
  },
};

const PROVIDER = { id: '11111111-1111-4111-8111-111111111111', name: 'Local' };
const ALL: AnalysisTarget = { kind: 'fileFilter', filter: { scope: { kind: 'all' } } };

/** A setup with connected caption fakes. */
async function captionSetup(): Promise<Setup> {
  const c = await setup();
  connectCaptions(c.db);
  return c;
}

/** A start of the target with the default provider, model and prompt. */
function request(target: AnalysisTarget, patch: Partial<EnqueueCaptionRequest> = {}): EnqueueCaptionRequest {
  return {
    target,
    force: false,
    model: 'mock-vision',
    provider: { ...PROVIDER },
    prompt: { name: 'Caption', text: 'Describe this image.' },
    ...patch,
  };
}

/** Gives the file a stored caption of that origin. */
function caption(c: Setup, fileId: string, origin: 'ai' | 'manual'): void {
  c.db.captions.captions.set(fileId, {
    fileId,
    text: 'Stored',
    origin,
    providerName: null,
    model: null,
    promptName: null,
    updatedAt: T0,
  });
}

/**
 * A workspace with one file of every group: the imported PNG without a caption, an ai and a manual caption, an SVG
 * that cannot carry one, and a queued file with a manual caption.
 */
async function mixedSetup() {
  const c = await captionSetup();
  const ai = c.seedFile().id;
  caption(c, ai, 'ai');
  const manual = c.seedFile().id;
  caption(c, manual, 'manual');
  c.seedFile({ mimeType: 'image/svg+xml', originalName: 'a.svg', previewable: false });
  const queued = c.seedFile().id;
  caption(c, queued, 'manual');
  await enqueueCaptions(c.session, request({ kind: 'files', fileIds: [queued] }, { force: true }));
  return { ...c, ai, manual, queued };
}

describe('previewCaptions', () => {
  it('preview without force', async () => {
    const c = await mixedSetup();
    expect(await previewCaptions(c.session, { target: ALL, force: false })).toEqual({
      toCaption: 1,
      toReplace: 0,
      toPropose: 0,
      alreadyCaptioned: 2,
      alreadyQueued: 1,
      notAnalysable: 1,
    });
  });

  it('preview with force', async () => {
    const c = await mixedSetup();
    expect(await previewCaptions(c.session, { target: ALL, force: true })).toEqual({
      toCaption: 1,
      toReplace: 1,
      toPropose: 1,
      alreadyCaptioned: 0,
      alreadyQueued: 1,
      notAnalysable: 1,
    });
  });

  it('a file with an active caption job counts as alreadyQueued whatever its caption', async () => {
    const c = await captionSetup();
    const target: AnalysisTarget = { kind: 'files', fileIds: [c.file.id] };
    await enqueueCaptions(c.session, request(target));
    for (const force of [false, true]) {
      expect(await previewCaptions(c.session, { target, force })).toMatchObject({ alreadyQueued: 1, toCaption: 0 });
    }
    caption(c, c.file.id, 'ai');
    expect(await previewCaptions(c.session, { target, force: false })).toMatchObject({
      alreadyQueued: 1,
      alreadyCaptioned: 0,
    });
  });
});

describe('enqueueCaptions', () => {
  it('keeps captions across chunks in one operation and a later start separate', async () => {
    const c = await captionSetup();
    for (let i = 0; i < 501; i++) c.seedFile();
    await enqueueCaptions(c.session, request(ALL));
    expect((await c.db.jobs.operations({ limit: 20, offset: 0 })).items).toMatchObject([
      { name: 'Captions', total: 502 },
    ]);
    const other = c.seedFile();
    await enqueueCaptions(c.session, request({ kind: 'files', fileIds: [other.id] }));
    expect((await c.db.jobs.operations({ limit: 20, offset: 0 })).total).toBe(2);
  });
  it('enqueue builds one job per file', async () => {
    const c = await captionSetup();
    for (let i = 0; i < 1200; i++) c.seedFile();
    const result = await enqueueCaptions(c.session, request(ALL));
    expect(result).toEqual({
      enqueued: 1201,
      skipped: { notFound: 0, notAnalysable: 0, alreadyQueued: 0, alreadyCaptioned: 0 },
    });
    expect(c.db.captionTargets.pageCalls).toBe(3);
    const job = c.db.jobs.rows.find((row) => row.fileId === c.file.id)!;
    expect(job).toMatchObject({
      type: CAPTION_FILE_JOB,
      resourceClass: 'local_gpu',
      lane: PROVIDER.id,
      dedupeKey: `vision.caption_file:${c.file.id}`,
      payload: {
        v: 1,
        providerId: PROVIDER.id,
        providerName: 'Local',
        model: 'mock-vision',
        prompt: { name: 'Caption', text: 'Describe this image.' },
        force: false,
      },
    });
    expect(new Set(c.db.jobs.rows.map((row) => row.fileId)).size).toBe(1201);
  });

  it('skips by group: without force captioned files, with force only queued and unusable ones', async () => {
    const c = await mixedSetup();
    const before = c.db.jobs.rows.length;
    expect(await enqueueCaptions(c.session, request(ALL))).toEqual({
      enqueued: 1,
      skipped: { notFound: 0, notAnalysable: 1, alreadyQueued: 1, alreadyCaptioned: 2 },
    });
    expect(c.db.jobs.rows.length).toBe(before + 1);

    const forced = await mixedSetup();
    expect(await enqueueCaptions(forced.session, request(ALL, { force: true }))).toEqual({
      enqueued: 3,
      skipped: { notFound: 0, notAnalysable: 1, alreadyQueued: 1, alreadyCaptioned: 0 },
    });
    const forcedJob = forced.db.jobs.rows.find((row) => row.fileId === forced.manual)!;
    expect(forcedJob.payload).toMatchObject({ force: true });
  });

  it('deduped jobs count as alreadyQueued', async () => {
    const c = await captionSetup();
    const target: AnalysisTarget = { kind: 'files', fileIds: [c.file.id] };
    await enqueueCaptions(c.session, request(target));
    expect(await enqueueCaptions(c.session, request(target, { force: true }))).toEqual({
      enqueued: 0,
      skipped: { notFound: 0, notAnalysable: 0, alreadyQueued: 1, alreadyCaptioned: 0 },
    });
  });

  it('a files target counts unknown ids as notFound', async () => {
    const c = await captionSetup();
    const result = await enqueueCaptions(
      c.session,
      request({ kind: 'files', fileIds: [c.file.id, UNKNOWN_ID, UNKNOWN_ID] }),
    );
    expect(result).toEqual({
      enqueued: 1,
      skipped: { notFound: 1, notAnalysable: 0, alreadyQueued: 0, alreadyCaptioned: 0 },
    });
  });

  it('the payload is a copy', async () => {
    const c = await captionSetup();
    const start = request({ kind: 'files', fileIds: [c.file.id] });
    await enqueueCaptions(c.session, start);
    start.prompt.text = 'Edited';
    start.provider.name = 'Renamed';
    expect(c.db.jobs.rows[0]!.payload).toMatchObject({
      providerName: 'Local',
      prompt: { text: 'Describe this image.' },
    });
  });
});

describe('the file scope of a trashed asset', () => {
  it('enqueues nothing and counts the files as not analysable', async () => {
    const c = await captionSetup();
    const types = await c.db.assetTypes.list();
    const asset = await createAsset(c.session, { name: 'Pump', typeId: types[0]!.id });
    c.seedFile({ assetId: asset.id, role: 'reference' });
    await trashAsset(c.session, IDLE_CONTROL, asset.id);
    const target: AnalysisTarget = {
      kind: 'fileFilter',
      filter: { scope: { kind: 'trashedAsset', assetId: asset.id } },
    };

    const result = await enqueueCaptions(c.session, request(target));

    expect(result.enqueued).toBe(0);
    expect(c.db.jobs.rows).toEqual([]);
    const preview = await previewCaptions(c.session, { target, force: false });
    expect(preview).toMatchObject({ toCaption: 0, toReplace: 0, toPropose: 0 });
  });
});

describe('an asset target in the trash', () => {
  it('is refused by the preview and the enqueue, while an unknown asset still counts nothing', async () => {
    const c = await captionSetup();
    const types = await c.db.assetTypes.list();
    const asset = await createAsset(c.session, { name: 'Pump', typeId: types[0]!.id });
    await trashAsset(c.session, IDLE_CONTROL, asset.id);
    const trashed: AnalysisTarget = { kind: 'asset', assetId: asset.id };

    await expect(previewCaptions(c.session, { target: trashed, force: false })).rejects.toThrow(
      'The asset is in the trash',
    );
    await expect(enqueueCaptions(c.session, request(trashed))).rejects.toThrow('The asset is in the trash');

    const unknown: AnalysisTarget = { kind: 'asset', assetId: UNKNOWN_ID };
    expect((await enqueueCaptions(c.session, request(unknown))).enqueued).toBe(0);
    expect((await previewCaptions(c.session, { target: unknown, force: false })).toCaption).toBe(0);
  });
});

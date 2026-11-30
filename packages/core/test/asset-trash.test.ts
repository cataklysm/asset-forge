import { Readable } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import {
  ANALYZE_FILE_JOB,
  CAPTION_FILE_JOB,
  FILE_DOWNLOAD_JOB,
  IMAGE_GENERATE_JOB,
  type StartGeneration,
} from '@assetforge/contracts';
import {
  addAssetSource,
  addAssetTag,
  addFileTag,
  addRelation,
  assignAsset,
  createAsset,
  createFileDownloadHandler,
  createProject,
  emptyTrash,
  getAsset,
  getWorkflow,
  InvalidOperationError,
  isAnalysable,
  getTrashedAsset,
  listTrashedAssets,
  mergeAssets,
  NotFoundError,
  purgeAsset,
  relocateFile,
  restoreAsset,
  restoreFiles,
  retryJob,
  setAssetCover,
  startGeneration,
  startWorkflow,
  trashAsset,
  trashedAssetCount,
  trashFiles,
  sweepTrash,
  updateAsset,
  updateWorkflowStep,
  type JobControl,
  type RemoteFileSource,
} from '../src/index.js';
import { expectJobError, runNext, setup, VENICE_ID, type Setup } from './generation-setup.js';

const IN_TRASH = 'The asset is in the trash';

/** A job control that cancels nothing, so every job stays as it is. */
const IDLE_CONTROL: JobControl = {
  wake() {},
  async cancel() {},
  async cancelAll() {
    return 0;
  },
};

const now = (t: Setup) => t.session.now().toISOString();

/** A new asset named `name` of the first asset type. */
async function newAsset(t: Setup, name: string) {
  const types = await t.db.assetTypes.list();
  return createAsset(t.session, { name, typeId: types[0]!.id });
}

/** The asset `Pump` with `face.png` attached as a reference. */
async function withAsset(t: Setup) {
  const asset = await newAsset(t, 'Pump');
  const file = await relocateFile(t.session, t.file.id, { assetId: asset.id, role: 'reference' });
  return { asset, file };
}

/** Imports `name` and attaches it to the asset as a reference. */
async function attach(t: Setup, assetId: string, name: string) {
  const file = await t.importOne(name);
  return relocateFile(t.session, file.id, { assetId, role: 'reference' });
}

/** Queues one job of a file; `running` claims it. */
async function fileJob(t: Setup, o: { id: string; type: string; fileId: string; running?: boolean }) {
  await t.db.jobs.enqueue({
    jobs: [
      {
        id: o.id,
        type: o.type,
        resourceClass: 'local_gpu',
        fileId: o.fileId,
        lane: null,
        payload: {},
        dedupeKey: null,
      },
    ],
    now: now(t),
  });
  if (o.running === true) await t.db.jobs.claimNext({ resourceClass: 'local_gpu', types: [o.type], now: now(t) });
}

/** Queues a download into the asset; `running` claims it. */
async function downloadJob(t: Setup, o: { id: string; url: string; assetId: string; running?: boolean }) {
  await t.db.jobs.enqueue({
    jobs: [
      {
        id: o.id,
        type: FILE_DOWNLOAD_JOB,
        resourceClass: 'io',
        fileId: null,
        lane: new URL(o.url).host,
        payload: { v: 1, url: o.url, target: { assetId: o.assetId, role: 'reference' }, skipDuplicates: true },
        dedupeKey: `url:${o.url}`,
      },
    ],
    now: now(t),
  });
  if (o.running !== true) return null;
  return t.db.jobs.claimNext({ resourceClass: 'io', types: [FILE_DOWNLOAD_JOB], now: now(t) });
}

const status = (t: Setup, jobId: string) => t.db.jobs.rows.find((r) => r.id === jobId)?.status;

const edit = (fileId: string): StartGeneration => ({
  kind: 'edit',
  fileId,
  providerId: VENICE_ID,
  model: 'mock-edit',
  prompt: 'turn the head to the left',
  aspectRatio: '1:1',
  safeMode: false,
});

/** Starts a generation of the file; answers its job id. */
async function startedJob(t: Setup, fileId: string): Promise<string> {
  const result = await startGeneration(t.session, t.deps, edit(fileId));
  if (!result.ok) throw new Error(`start answered ${result.code}`);
  return result.generation.jobId!;
}

describe('trashAsset', () => {
  it('cancels the queued analysis and caption jobs of its files', async () => {
    const t = await setup();
    const { asset, file } = await withAsset(t);
    await fileJob(t, { id: 'analysis', type: ANALYZE_FILE_JOB, fileId: file.id });
    await fileJob(t, { id: 'caption', type: CAPTION_FILE_JOB, fileId: file.id });

    await trashAsset(t.session, t.control, asset.id);

    expect(status(t, 'analysis')).toBe('cancelled');
    expect(status(t, 'caption')).toBe('cancelled');
  });

  it('cancels a queued generation only while pending and leaves a running one', async () => {
    const t = await setup();
    const { asset, file } = await withAsset(t);
    const running = await startedJob(t, file.id);
    await t.db.jobs.claimNext({ resourceClass: 'remote_api', types: [IMAGE_GENERATE_JOB], now: now(t) });
    const queued = await startedJob(t, file.id);

    await trashAsset(t.session, t.control, asset.id);

    expect(t.control.pendingOnly).toEqual([queued]);
    expect(status(t, queued)).toBe('cancelled');
    expect(status(t, running)).toBe('running');
  });

  it('cancels a queued download into the asset and leaves a running one', async () => {
    const t = await setup();
    const { asset } = await withAsset(t);
    await downloadJob(t, { id: 'running', url: 'https://a.example/1.png', assetId: asset.id, running: true });
    await downloadJob(t, { id: 'queued', url: 'https://b.example/2.png', assetId: asset.id });

    await trashAsset(t.session, t.control, asset.id);

    expect(status(t, 'queued')).toBe('cancelled');
    expect(status(t, 'running')).toBe('running');
    // A download that starts between the listing and the cancel finishes too.
    expect(t.control.pendingOnly).toEqual(['queued']);
  });

  it('refuses a second trash', async () => {
    const t = await setup();
    const { asset } = await withAsset(t);
    await trashAsset(t.session, t.control, asset.id);
    await expect(trashAsset(t.session, t.control, asset.id)).rejects.toThrow(IN_TRASH);
  });

  it('works while the storage cannot be reached', async () => {
    const t = await setup();
    const { asset } = await withAsset(t);
    t.storage.reachable = false;
    await trashAsset(t.session, t.control, asset.id);
    expect(await trashedAssetCount(t.session)).toBe(1);
  });
});

describe('an asset in the trash', () => {
  it('is not found and refuses every change', async () => {
    const t = await setup();
    const { asset, file } = await withAsset(t);
    const other = await newAsset(t, 'Valve');
    const project = await createProject(t.session, { name: 'Game' });
    const workflow =
      (await getWorkflow(t.session, asset.id)) ??
      (await startWorkflow(t.session, asset.id, (await t.db.workflowTemplates.findByKey('basic'))!.id));
    await trashAsset(t.session, t.control, asset.id);
    const inbox = await t.importOne('loose.png');

    await expect(getAsset(t.session, asset.id)).rejects.toBeInstanceOf(NotFoundError);
    const refusals = [
      updateAsset(t.session, asset.id, { name: 'Renamed' }),
      addAssetTag(t.session, { assetId: asset.id, name: 'metal' }),
      addAssetSource(t.session, { assetId: asset.id, url: 'https://example.com/pump' }),
      assignAsset(t.session, { projectId: project.id, assetId: asset.id }),
      addRelation(t.session, { fromAssetId: other.id, toAssetId: asset.id, kind: 'uses' }),
      updateWorkflowStep(t.session, workflow.steps[0]!.id, { notes: 'later' }),
      relocateFile(t.session, inbox.id, { assetId: asset.id, role: 'reference' }),
      t.manager.importFiles(['/src/loose.png'], { assetId: asset.id, role: 'reference' }),
      setAssetCover(t.session, { assetId: asset.id, fileId: file.id }),
    ];
    for (const refusal of refusals) await expect(refusal).rejects.toThrow(IN_TRASH);
  });

  it('takes a file only through the placement option of the job handlers', async () => {
    const t = await setup();
    const { asset } = await withAsset(t);
    await trashAsset(t.session, t.control, asset.id);
    const inbox = await t.importOne('late.png');

    const placed = await relocateFile(
      t.session,
      inbox.id,
      { assetId: asset.id, role: 'generated' },
      {
        intoTrashedAsset: true,
      },
    );

    expect(placed.assetId).toBe(asset.id);
  });

  it('refuses every use of its files', async () => {
    const t = await setup();
    const { asset, file } = await withAsset(t);
    await trashAsset(t.session, t.control, asset.id);

    const [item] = await trashFiles(t.session, t.control, [file.id]);
    expect(item!.error?.message).toBe(IN_TRASH);
    await expect(addFileTag(t.session, { fileId: file.id, name: 'metal' })).rejects.toThrow(IN_TRASH);
    await expect(startGeneration(t.session, t.deps, edit(file.id))).rejects.toBeInstanceOf(InvalidOperationError);
    expect(isAnalysable((await t.db.files.get(file.id))!)).toBe(false);
  });
});

describe('jobs running while the asset goes to the trash', () => {
  it('places the result of a running generation into the trashed asset', async () => {
    const t = await setup();
    const { asset, file } = await withAsset(t);
    await startedJob(t, file.id);
    const answer = t.providers.provider.answer;
    // The asset goes to the trash while the request is out.
    t.providers.provider.answer = async () => {
      await trashAsset(t.session, t.control, asset.id);
      return answer();
    };

    const { error } = await runNext(t);

    expect(error).toBeNull();
    expect(await trashedAssetCount(t.session)).toBe(1);
    const generated = [...t.db.files.records.values()].filter((f) => f.role === 'generated');
    expect(generated.map((f) => f.assetId)).toEqual([asset.id]);
  });

  it('fails a generation that reaches its source check after the trash', async () => {
    const t = await setup();
    const { asset, file } = await withAsset(t);
    await startedJob(t, file.id);
    await trashAsset(t.session, IDLE_CONTROL, asset.id);

    const { error } = await runNext(t);

    expectJobError(error, 'file_unavailable');
    expect(t.providers.provider.edits).toHaveLength(0);
  });

  it('places a running download into the trashed target', async () => {
    const t = await setup();
    const { asset } = await withAsset(t);
    const remote: RemoteFileSource = {
      async open(url) {
        return {
          stream: Readable.from([Buffer.from('downloaded')]),
          finalUrl: url,
          contentType: 'image/png',
          contentLength: null,
          dispositionName: null,
        };
      },
    };
    const handler = createFileDownloadHandler({ session: t.session, remote });
    const job = (await downloadJob(t, {
      id: 'dl',
      url: 'https://a.example/new.png',
      assetId: asset.id,
      running: true,
    }))!;
    await trashAsset(t.session, t.control, asset.id);

    await handler.run(job, new AbortController().signal);

    const downloaded = [...t.db.files.records.values()].filter((f) => f.originalName === 'new.png');
    expect(downloaded.map((f) => f.assetId)).toEqual([asset.id]);
  });
});

describe('a failed download of a merged-away source', () => {
  it('is retried into the merge target', async () => {
    const t = await setup();
    const { asset: source } = await withAsset(t);
    const target = await newAsset(t, 'Target');
    const remote: RemoteFileSource = {
      async open(url) {
        return {
          stream: Readable.from([Buffer.from('downloaded')]),
          finalUrl: url,
          contentType: 'image/png',
          contentLength: null,
          dispositionName: null,
        };
      },
    };
    await downloadJob(t, { id: 'dl', url: 'https://a.example/late.png', assetId: source.id });
    t.db.jobs.rows.find((row) => row.id === 'dl')!.status = 'failed';

    expect(await mergeAssets(t.session, { sourceId: source.id, targetId: target.id })).toMatchObject({ merged: true });
    await retryJob(t.session, 'dl');
    const job = (await t.db.jobs.claimNext({ resourceClass: 'io', types: [FILE_DOWNLOAD_JOB], now: now(t) }))!;
    await createFileDownloadHandler({ session: t.session, remote }).run(job, new AbortController().signal);

    const downloaded = [...t.db.files.records.values()].filter((f) => f.originalName === 'late.png');
    expect(downloaded.map((f) => f.assetId)).toEqual([target.id]);
  });
});

describe('restoreAsset', () => {
  it('answers the asset again, and refuses a live one', async () => {
    const t = await setup();
    const { asset } = await withAsset(t);
    await expect(restoreAsset(t.session, asset.id)).rejects.toThrow('The asset is not in the trash');
    await trashAsset(t.session, t.control, asset.id);

    const restored = await restoreAsset(t.session, asset.id);

    expect(restored.deletedAt).toBeNull();
    expect((await getAsset(t.session, asset.id)).id).toBe(asset.id);
  });
});

describe('purgeAsset', () => {
  it('deletes directly, retaining an exact-path journal for a failed binary removal until recovery', async () => {
    const t = await setup();
    const { asset, file } = await withAsset(t);
    await trashAsset(t.session, t.control, asset.id);
    const move = vi.spyOn(t.storage, 'move');
    const begin = vi.spyOn(t.db.fileMoves, 'begin');
    t.storage.failNext('remove', new Error('EBUSY'));

    expect(await purgeAsset(t.session, t.control, asset.id)).toEqual({ purged: true, failed: 0, cancelled: false });
    expect(move).not.toHaveBeenCalled();
    expect(begin).not.toHaveBeenCalled();
    expect(await t.db.files.get(file.id)).toBeNull();
    expect(await t.storage.exists(file.relativePath)).toBe(true);
    expect(await t.db.files.listPurgePaths()).toEqual([{ fileId: file.id, relativePath: file.relativePath }]);

    expect(await sweepTrash({ storage: t.storage, files: t.db.files })).toEqual({
      removed: [file.relativePath],
      skipped: [],
    });
    expect(await t.storage.exists(file.relativePath)).toBe(false);
    expect(await t.db.files.listPurgedIds()).toEqual([]);
  });

  it('retains direct-purge cleanup when a dropped share reports a successful removal', async () => {
    const t = await setup();
    const { asset, file } = await withAsset(t);
    await trashAsset(t.session, t.control, asset.id);
    vi.spyOn(t.storage, 'remove').mockImplementationOnce(async () => {
      t.storage.reachable = false;
    });
    expect(await purgeAsset(t.session, t.control, asset.id)).toMatchObject({ purged: true, failed: 0 });
    expect(await t.db.files.listPurgePaths()).toEqual([{ fileId: file.id, relativePath: file.relativePath }]);
    expect(await sweepTrash({ storage: t.storage, files: t.db.files })).toEqual({ removed: [], skipped: [] });
    t.storage.reachable = true;
    expect(await sweepTrash({ storage: t.storage, files: t.db.files })).toEqual({
      removed: [file.relativePath],
      skipped: [],
    });
  });

  it('purges every file, the asset and its directory', async () => {
    const t = await setup();
    const { asset } = await withAsset(t);
    await attach(t, asset.id, 'b.png');
    await attach(t, asset.id, 'c.png');
    await trashAsset(t.session, t.control, asset.id);

    expect(await purgeAsset(t.session, t.control, asset.id)).toEqual({ purged: true, failed: 0, cancelled: false });

    expect(t.db.files.records.size).toBe(0);
    expect([...t.storage.files.keys()].filter((path) => path.startsWith('assets/'))).toEqual([]);
    expect(await t.storage.exists(`assets/${asset.id}`)).toBe(false);
    expect(await t.db.assets.get(asset.id)).toBeNull();
  });

  it('stops at a file with a running generation and completes on a second run', async () => {
    const t = await setup();
    const { asset, file } = await withAsset(t);
    await attach(t, asset.id, 'b.png');
    const running = await startedJob(t, file.id);
    const job = (await t.db.jobs.claimNext({ resourceClass: 'remote_api', types: [IMAGE_GENERATE_JOB], now: now(t) }))!;
    await trashAsset(t.session, t.control, asset.id);

    expect(await purgeAsset(t.session, t.control, asset.id)).toEqual({ purged: false, failed: 1, cancelled: false });

    await t.db.jobs.finish(running, {
      status: 'failed',
      errorCode: 'internal_error',
      now: now(t),
      settled: () => t.handler.settled!(job, { status: 'failed', errorCode: 'internal_error' }),
    });
    expect(await purgeAsset(t.session, t.control, asset.id)).toEqual({ purged: true, failed: 0, cancelled: false });
  });

  it('keeps the asset in the trash while the storage cannot be reached', async () => {
    const t = await setup();
    const { asset } = await withAsset(t);
    await attach(t, asset.id, 'b.png');
    await trashAsset(t.session, t.control, asset.id);
    t.storage.reachable = false;

    expect(await purgeAsset(t.session, t.control, asset.id)).toEqual({ purged: false, failed: 2, cancelled: false });

    expect((await listTrashedAssets(t.session, { offset: 0, limit: 10 })).items.map((a) => a.id)).toEqual([asset.id]);
  });

  it('reads one trashed asset, and answers not_found for a live or unknown one', async () => {
    const t = await setup();
    const { asset } = await withAsset(t);
    await expect(getTrashedAsset(t.session, asset.id)).rejects.toMatchObject({
      code: 'not_found',
      message: 'The asset is not in the trash',
    });
    await trashAsset(t.session, t.control, asset.id);
    await expect(getTrashedAsset(t.session, asset.id)).resolves.toMatchObject({ id: asset.id, name: asset.name });
    await expect(getTrashedAsset(t.session, '00000000-0000-4000-8000-000000000999')).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it('purges a file placed during the purge in one more pass, and gives up after that pass', async () => {
    const t = await setup();
    const { asset } = await withAsset(t);
    await trashAsset(t.session, t.control, asset.id);
    const purge = t.db.assets.purge.bind(t.db.assets);
    let calls = 0;
    t.db.assets.purge = async (id) => {
      calls++;
      // A running download places its file into the trashed asset meanwhile.
      const late = await t.importOne(`late-${calls}.png`);
      Object.assign(t.db.files.records.get(late.id)!, { assetId: asset.id, role: 'reference' });
      return purge(id);
    };

    expect(await purgeAsset(t.session, t.control, asset.id)).toEqual({ purged: false, failed: 0, cancelled: false });
    expect(calls).toBe(2);

    t.db.assets.purge = purge;
    expect(await purgeAsset(t.session, t.control, asset.id)).toEqual({ purged: true, failed: 0, cancelled: false });
    expect(t.db.files.records.size).toBe(0);

    const second = await newAsset(t, 'Valve');
    await trashAsset(t.session, t.control, second.id);
    let once = 0;
    t.db.assets.purge = async (id) => {
      if (++once === 1) {
        const late = await t.importOne('late-once.png');
        Object.assign(t.db.files.records.get(late.id)!, { assetId: second.id, role: 'reference' });
      }
      return purge(id);
    };
    expect(await purgeAsset(t.session, t.control, second.id)).toEqual({ purged: true, failed: 0, cancelled: false });
    expect(once).toBe(2);
  });

  it('refuses a live asset', async () => {
    const t = await setup();
    const { asset } = await withAsset(t);
    await expect(purgeAsset(t.session, t.control, asset.id)).rejects.toThrow('The asset is not in the trash');
  });

  it('leaves a file that an open move row hands to another live asset', async () => {
    const t = await setup();
    const { asset, file } = await withAsset(t);
    const other = await newAsset(t, 'Valve');
    // The commit of the move to `Valve` and its resolve both fail, so the row stays open.
    t.db.fileMoves.failCommits(2);
    await expect(relocateFile(t.session, file.id, { assetId: other.id, role: 'reference' })).rejects.toThrow();
    expect(t.db.fileMoves.rows.has(file.id)).toBe(true);
    await trashAsset(t.session, t.control, asset.id);

    expect(await purgeAsset(t.session, t.control, asset.id)).toEqual({ purged: true, failed: 0, cancelled: false });

    const kept = t.db.files.records.get(file.id)!;
    expect(kept).toMatchObject({ assetId: other.id, deletedAt: null });
    expect(await t.storage.exists(kept.relativePath)).toBe(true);
  });
});

describe('a file trashed on its own before its asset', () => {
  /** The asset with two files, the first trashed on its own, then the asset trashed. */
  async function trashedBoth(t: Setup) {
    const { asset, file } = await withAsset(t);
    const other = await attach(t, asset.id, 'b.png');
    await trashFiles(t.session, t.control, [file.id]);
    await trashAsset(t.session, t.control, asset.id);
    return { asset, file, other };
  }

  it('is restored into the inbox, and the asset restore leaves it alone', async () => {
    const t = await setup();
    const { asset, file, other } = await trashedBoth(t);

    const [item] = await restoreFiles(t.session, [file.id]);
    expect(item!.error).toBeNull();
    expect(item!.file).toMatchObject({ assetId: null, trashedAssetId: null });

    await restoreAsset(t.session, asset.id);
    expect(await t.db.files.listIdsOfAsset(asset.id)).toEqual([other.id]);
    expect((await t.db.files.get(file.id))!.assetId).toBeNull();
  });

  it('stays in the file trash when the asset is purged', async () => {
    const t = await setup();
    const { asset, file } = await trashedBoth(t);

    expect(await purgeAsset(t.session, t.control, asset.id)).toEqual({ purged: true, failed: 0, cancelled: false });

    const left = (await t.db.files.get(file.id))!;
    expect(left.deletedAt).not.toBeNull();
    expect(left.trashedAssetId).toBeNull();
  });
});

describe('emptyTrash with trashed assets', () => {
  it('purges the trashed files, then every trashed asset with its files', async () => {
    const t = await setup();
    const loose = await t.importOne('loose.png');
    await trashFiles(t.session, t.control, [loose.id]);
    const { asset } = await withAsset(t);
    await attach(t, asset.id, 'b.png');
    await trashAsset(t.session, t.control, asset.id);

    expect(await emptyTrash(t.session, t.control)).toEqual({ purged: 4, failed: 0 });

    expect(t.db.files.records.size).toBe(0);
    expect(await trashedAssetCount(t.session)).toBe(0);
  });
});

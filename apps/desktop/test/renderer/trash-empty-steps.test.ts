import { expect, it } from 'vitest';
import { EMPTY_FILE_STEP, emptyTrashInSteps } from '../../src/renderer/src/trash-empty-steps';
import { fakeError, installFakeApi } from './fake-api';
import { pageOf, trashedAsset, trashedRecord } from './fixtures';
import { trashedProject } from './trash-fixtures';

/** Serves a trash and records every step report. */
function setup(options: { files: number; assets?: string[]; projects?: number }) {
  const files = Array.from({ length: options.files }, () => trashedRecord());
  const assets = (options.assets ?? []).map((name) => trashedAsset({ name }));
  const projects = Array.from({ length: options.projects ?? 0 }, () => trashedProject());
  const page =
    <T>(items: T[]) =>
    (r: { offset: number; limit: number }) =>
      pageOf(items.slice(r.offset, r.offset + r.limit), items.length);
  const api = installFakeApi({
    'files:list': page(files),
    'assets:listTrashed': page(assets),
    'projects:listTrashed': page(projects),
    'files:purgeMany': (r: { fileIds: string[] }) => ({
      items: r.fileIds.map((fileId) => ({ fileId, file: null, error: null })),
    }),
    'assets:purge': ({ assetId }: { assetId: string }) => {
      const name = assets.find((asset) => asset.id === assetId)?.name;
      if (name === 'gone') throw fakeError('invalid_operation', 'The asset is not in the trash');
      if (name === 'locked') throw fakeError('invalid_operation', 'The file is locked');
      return { purged: name !== 'unfinished', failed: 0, cancelled: false };
    },
    'projects:purge': () => null,
  });
  const steps: [number, number][] = [];
  return { api, files, steps, onStep: (done: number, total: number) => steps.push([done, total]) };
}

it('deletes the files in batches, then every asset and project on its own, and reports every step', async () => {
  const { api, files, steps, onStep } = setup({ files: EMPTY_FILE_STEP + 2, assets: ['a'], projects: 1 });
  const outcome = await emptyTrashInSteps({ onStep, isCancelled: () => false });
  const total = EMPTY_FILE_STEP + 4;
  expect(outcome).toEqual({ purged: total, failed: 0, firstFailure: null, cancelled: false, stopped: null });
  const batches = api.calls.filter((c) => c.channel === 'files:purgeMany').map((c) => c.request);
  expect(batches).toEqual([
    { fileIds: files.slice(0, EMPTY_FILE_STEP).map((file) => file.id) },
    { fileIds: files.slice(EMPTY_FILE_STEP).map((file) => file.id) },
  ]);
  expect(steps).toEqual([
    [0, total],
    [EMPTY_FILE_STEP, total],
    [EMPTY_FILE_STEP + 2, total],
    [EMPTY_FILE_STEP + 3, total],
    [total, total],
  ]);
});

it('skips an item that left the trash meanwhile and counts real failures with the first message', async () => {
  const { onStep } = setup({ files: 0, assets: ['gone', 'locked', 'unfinished', 'fine'] });
  const outcome = await emptyTrashInSteps({ onStep, isCancelled: () => false });
  expect(outcome).toEqual({
    purged: 1,
    failed: 2,
    firstFailure: 'The file is locked',
    cancelled: false,
    stopped: null,
  });
});

it('a cancel stops before the next step', async () => {
  const { api, onStep } = setup({ files: 1, assets: ['a', 'b'] });
  let steps = 0;
  const outcome = await emptyTrashInSteps({
    onStep: (done, total) => {
      onStep(done, total);
      steps += 1;
    },
    isCancelled: () => steps >= 2,
  });
  expect(outcome).toMatchObject({ purged: 1, cancelled: true, stopped: null });
  expect(api.calls.filter((c) => c.channel === 'assets:purge')).toHaveLength(0);
});

it('a request that fails as a whole stops the run without rejecting', async () => {
  setup({ files: 1 });
  installFakeApi({
    'files:list': () => {
      throw fakeError('invalid_operation', 'Storage is not reachable');
    },
  });
  const outcome = await emptyTrashInSteps({ onStep: () => {}, isCancelled: () => false });
  expect(outcome).toEqual({
    purged: 0,
    failed: 0,
    firstFailure: null,
    cancelled: false,
    stopped: 'Storage is not reachable',
  });
});

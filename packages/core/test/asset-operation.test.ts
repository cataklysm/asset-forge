import { describe, expect, it } from 'vitest';
import {
  createAsset,
  createAssetOperationTracker,
  mergeAssets,
  purgeAsset,
  relocateFile,
  trashAsset,
  trashAssets,
  type AssetOperationHooks,
} from '../src/index.js';
import { setup, UNKNOWN_ID, type Setup } from './generation-setup.js';

/** A new asset named `name` of the first asset type. */
async function newAsset(t: Setup, name: string) {
  const types = await t.db.assetTypes.list();
  return createAsset(t.session, { name, typeId: types[0]!.id });
}

/** Imports `name` and attaches it to the asset as a reference. */
async function attach(t: Setup, assetId: string, name: string) {
  return relocateFile(t.session, (await t.importOne(name)).id, { assetId, role: 'reference' });
}

/** The asset `Pump` with `count` files and the empty asset `Pump copy`. */
async function pair(t: Setup, count: number) {
  const source = await newAsset(t, 'Pump');
  const target = await newAsset(t, 'Pump copy');
  for (let index = 0; index < count; index++) await attach(t, source.id, `file-${index}.png`);
  return { source, target };
}

/** Hooks that only record what the operation reports. */
function recording(): { hooks: AssetOperationHooks; log: string[] } {
  const log: string[] = [];
  const hooks: AssetOperationHooks = {
    onTotal: (count) => log.push(`total+${count}`),
    onFileDone: () => log.push('done'),
    isCancelled: () => false,
  };
  return { hooks, log };
}

describe('createAssetOperationTracker', () => {
  it('follows one operation, answers copies and forgets it on end', () => {
    const tracker = createAssetOperationTracker();
    expect(tracker.current()).toBeNull();
    expect(tracker.cancel()).toBe(false);

    const hooks = tracker.begin('merge', 'a1');
    hooks.onTotal(3);
    hooks.onFileDone();
    const copy = tracker.current()!;
    expect(copy).toEqual({ kind: 'merge', assetId: 'a1', done: 1, total: 3, cancelling: false });
    copy.done = 99;
    expect(tracker.current()!.done).toBe(1);

    expect(tracker.cancel()).toBe(true);
    expect(tracker.current()!.cancelling).toBe(true);
    expect(hooks.isCancelled()).toBe(true);

    tracker.end();
    expect(tracker.current()).toBeNull();
    expect(tracker.cancel()).toBe(false);
  });

  it('starts the next operation uncancelled and ignores the hooks of the earlier one', () => {
    const tracker = createAssetOperationTracker();
    const first = tracker.begin('purge', 'a1');
    tracker.cancel();
    tracker.end();

    const second = tracker.begin('merge', 'a2');
    expect(second.isCancelled()).toBe(false);
    expect(tracker.current()).toEqual({ kind: 'merge', assetId: 'a2', done: 0, total: 0, cancelling: false });
    first.onTotal(5);
    first.onFileDone();
    expect(first.isCancelled()).toBe(false);
    expect(tracker.current()).toEqual({ kind: 'merge', assetId: 'a2', done: 0, total: 0, cancelling: false });
  });
});

describe('mergeAssets with hooks', () => {
  it('adds the files of every pass to the total and counts a failed file as done', async () => {
    const t = await setup();
    const { source, target } = await pair(t, 3);
    const late = await t.importOne('late.png');
    const merge = t.db.assets.merge.bind(t.db.assets);
    let calls = 0;
    t.db.assets.merge = async (request) => {
      if (++calls === 1) await relocateFile(t.session, late.id, { assetId: source.id, role: 'reference' });
      return merge(request);
    };
    const { hooks, log } = recording();

    const result = await mergeAssets(t.session, { sourceId: source.id, targetId: target.id }, undefined, hooks);

    expect(result).toEqual({ merged: true, moved: 4, failed: 0, cancelled: false });
    expect(log).toEqual(['total+3', 'done', 'done', 'done', 'total+1', 'done']);

    const failing = await pair(t, 2);
    t.storage.failNext('move', new Error('disk busy'));
    const second = recording();
    const outcome = await mergeAssets(
      t.session,
      { sourceId: failing.source.id, targetId: failing.target.id },
      undefined,
      second.hooks,
    );
    expect(outcome).toMatchObject({ merged: false, moved: 1, failed: 1, cancelled: false });
    expect(second.log).toEqual(['total+2', 'done', 'done']);
  });

  it('stops before the next file on a cancel: the moved files stay, the source stays', async () => {
    const t = await setup();
    const { source, target } = await pair(t, 3);
    const merge = t.db.assets.merge.bind(t.db.assets);
    let transactions = 0;
    t.db.assets.merge = async (request) => {
      transactions++;
      return merge(request);
    };
    const tracker = createAssetOperationTracker();
    const inner = tracker.begin('merge', source.id);
    const hooks: AssetOperationHooks = {
      ...inner,
      onFileDone: () => {
        inner.onFileDone();
        if (tracker.current()!.done === 1) tracker.cancel();
      },
    };

    const result = await mergeAssets(t.session, { sourceId: source.id, targetId: target.id }, undefined, hooks);

    expect(result).toEqual({ merged: false, moved: 1, failed: 0, cancelled: true });
    expect(tracker.current()).toMatchObject({ done: 1, total: 3, cancelling: true });
    expect(transactions).toBe(0);
    expect(await t.db.files.listIdsOfAsset(source.id)).toHaveLength(2);
    expect(await t.db.files.listIdsOfAsset(target.id)).toHaveLength(1);
    expect(await t.db.assets.get(source.id)).not.toBeNull();

    // Running it again, uncancelled, finishes the merge.
    expect(await mergeAssets(t.session, { sourceId: source.id, targetId: target.id })).toEqual({
      merged: true,
      moved: 2,
      failed: 0,
      cancelled: false,
    });
  });

  it('answers cancelled false for a cancel that arrives after the last file', async () => {
    const t = await setup();
    const { source, target } = await pair(t, 2);
    const tracker = createAssetOperationTracker();
    const hooks = tracker.begin('merge', source.id);
    const merge = t.db.assets.merge.bind(t.db.assets);
    t.db.assets.merge = async (request) => {
      tracker.cancel();
      return merge(request);
    };

    const result = await mergeAssets(t.session, { sourceId: source.id, targetId: target.id }, undefined, hooks);

    expect(result).toEqual({ merged: true, moved: 2, failed: 0, cancelled: false });
    tracker.end();
  });

  it('stops a second pass that a cancel between the passes reaches', async () => {
    const t = await setup();
    const { source, target } = await pair(t, 1);
    const tracker = createAssetOperationTracker();
    const hooks = tracker.begin('merge', source.id);
    const late = await t.importOne('late.png');
    const merge = t.db.assets.merge.bind(t.db.assets);
    let calls = 0;
    t.db.assets.merge = async (request) => {
      if (++calls === 1) {
        await relocateFile(t.session, late.id, { assetId: source.id, role: 'reference' });
        tracker.cancel();
      }
      return merge(request);
    };

    const result = await mergeAssets(t.session, { sourceId: source.id, targetId: target.id }, undefined, hooks);

    expect(result).toEqual({ merged: false, moved: 1, failed: 0, cancelled: true });
    expect(tracker.current()).toMatchObject({ done: 1, total: 2, cancelling: true });
    expect(await t.db.files.listIdsOfAsset(source.id)).toEqual([late.id]);
  });

  it('does not let a cancel of a finished merge reach the next one', async () => {
    const t = await setup();
    const { source, target } = await pair(t, 1);
    const tracker = createAssetOperationTracker();
    const first = tracker.begin('merge', source.id);
    expect(await mergeAssets(t.session, { sourceId: source.id, targetId: target.id }, undefined, first)).toMatchObject({
      merged: true,
    });
    expect(tracker.cancel()).toBe(true);
    tracker.end();
    expect(tracker.cancel()).toBe(false);

    const next = await pair(t, 2);
    const hooks = tracker.begin('merge', next.source.id);
    expect(
      await mergeAssets(t.session, { sourceId: next.source.id, targetId: next.target.id }, undefined, hooks),
    ).toEqual({
      merged: true,
      moved: 2,
      failed: 0,
      cancelled: false,
    });
  });
});

describe('purgeAsset with hooks', () => {
  it('counts the files and stops on a cancel, leaving the asset in the trash with its remaining files', async () => {
    const t = await setup();
    const asset = await newAsset(t, 'Pump');
    for (const name of ['a.png', 'b.png', 'c.png']) await attach(t, asset.id, name);
    await trashAsset(t.session, t.control, asset.id);
    const tracker = createAssetOperationTracker();
    const hooks = tracker.begin('purge', asset.id);
    const counted: AssetOperationHooks = {
      ...hooks,
      onFileDone: () => {
        hooks.onFileDone();
        if (tracker.current()!.done === 1) tracker.cancel();
      },
    };

    const result = await purgeAsset(t.session, t.control, asset.id, undefined, counted);

    expect(result).toEqual({ purged: false, failed: 0, cancelled: true });
    expect(tracker.current()).toMatchObject({ done: 1, total: 3 });
    expect(await t.db.files.listIdsOfAsset(asset.id)).toHaveLength(2);
    const stored = await t.db.assets.get(asset.id);
    expect(stored?.deletedAt).not.toBeNull();
    tracker.end();

    expect(await purgeAsset(t.session, t.control, asset.id)).toEqual({ purged: true, failed: 0, cancelled: false });
  });

  it('answers cancelled false for a cancel that arrives after the last file', async () => {
    const t = await setup();
    const asset = await newAsset(t, 'Pump');
    await attach(t, asset.id, 'a.png');
    await trashAsset(t.session, t.control, asset.id);
    const tracker = createAssetOperationTracker();
    const hooks = tracker.begin('purge', asset.id);
    const purge = t.db.assets.purge.bind(t.db.assets);
    t.db.assets.purge = async (id) => {
      tracker.cancel();
      return purge(id);
    };

    expect(await purgeAsset(t.session, t.control, asset.id, undefined, hooks)).toEqual({
      purged: true,
      failed: 0,
      cancelled: false,
    });
  });
});

describe('trashAssets', () => {
  it('trashes the live assets and reports a trashed and an unknown one by item', async () => {
    const t = await setup();
    const first = await newAsset(t, 'One');
    const second = await newAsset(t, 'Two');
    const third = await newAsset(t, 'Three');
    await trashAsset(t.session, t.control, second.id);

    const items = await trashAssets(t.session, t.control, [first.id, second.id, UNKNOWN_ID, third.id]);

    expect(items.map((item) => [item.assetId, item.error === null])).toEqual([
      [first.id, true],
      [second.id, false],
      [UNKNOWN_ID, false],
      [third.id, true],
    ]);
    expect(items[1]!.error!.message).toBe('The asset is in the trash');
    expect((await t.db.assets.get(first.id))!.deletedAt).not.toBeNull();
    expect((await t.db.assets.get(third.id))!.deletedAt).not.toBeNull();
  });
});

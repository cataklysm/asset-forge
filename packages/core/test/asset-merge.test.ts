import { describe, expect, it } from 'vitest';
import {
  addAssetTag,
  createAsset,
  getAsset,
  getAssetDetail,
  mergeAssets,
  NotFoundError,
  relocateFile,
  trashAsset,
} from '../src/index.js';
import { setup, UNKNOWN_ID, type Setup } from './generation-setup.js';

/** A new asset named `name` of the first asset type. */
async function newAsset(t: Setup, name: string) {
  const types = await t.db.assetTypes.list();
  return createAsset(t.session, { name, typeId: types[0]!.id });
}

/** The source `Pump` with three files in different roles, and the target `Pump copy`. */
async function twoAssets(t: Setup) {
  const source = await newAsset(t, 'Pump');
  const target = await newAsset(t, 'Pump copy');
  await relocateFile(t.session, t.file.id, { assetId: source.id, role: 'reference' });
  await relocateFile(t.session, (await t.importOne('b.png')).id, { assetId: source.id, role: 'concept' });
  await relocateFile(t.session, (await t.importOne('c.png')).id, { assetId: source.id, role: 'generated' });
  await addAssetTag(t.session, { assetId: source.id, name: 'metal' });
  return { source, target };
}

describe('mergeAssets', () => {
  it('refuses an asset merged into itself, a trashed asset and an unknown one', async () => {
    const t = await setup();
    const { source, target } = await twoAssets(t);

    await expect(mergeAssets(t.session, { sourceId: source.id, targetId: source.id })).rejects.toThrow(
      'An asset cannot be merged into itself',
    );
    await expect(mergeAssets(t.session, { sourceId: UNKNOWN_ID, targetId: target.id })).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await trashAsset(t.session, t.control, target.id);
    await expect(mergeAssets(t.session, { sourceId: source.id, targetId: target.id })).rejects.toThrow(
      'The asset is in the trash',
    );
  });

  it('moves every file with its role and deletes the source', async () => {
    const t = await setup();
    const { source, target } = await twoAssets(t);
    const roles = [...t.db.files.records.values()].map((f) => f.role).sort();

    expect(await mergeAssets(t.session, { sourceId: source.id, targetId: target.id })).toEqual({
      merged: true,
      moved: 3,
      failed: 0,
      cancelled: false,
    });

    const files = [...t.db.files.records.values()];
    expect(files.every((f) => f.assetId === target.id)).toBe(true);
    expect(files.map((f) => f.role).sort()).toEqual(roles);
    await expect(getAsset(t.session, source.id)).rejects.toBeInstanceOf(NotFoundError);
    expect(await t.storage.exists(`assets/${source.id}`)).toBe(false);
  });

  it('stops when a binary cannot be moved and continues on a second run', async () => {
    const t = await setup();
    const { source, target } = await twoAssets(t);
    t.storage.failNext('move', new Error('disk busy'));

    expect(await mergeAssets(t.session, { sourceId: source.id, targetId: target.id })).toEqual({
      merged: false,
      moved: 2,
      failed: 1,
      cancelled: false,
    });
    expect(await t.db.files.listIdsOfAsset(source.id)).toHaveLength(1);
    expect((await getAssetDetail(t.session, source.id)).tags.map((tag) => tag.name)).toEqual(['metal']);

    expect(await mergeAssets(t.session, { sourceId: source.id, targetId: target.id })).toEqual({
      merged: true,
      moved: 1,
      failed: 0,
      cancelled: false,
    });
  });

  it('reports every file that could not be moved, with its error', async () => {
    const t = await setup();
    const { source, target } = await twoAssets(t);
    const failing = new Error('unexpected');
    t.db.fileMoves.begin = async () => {
      throw failing;
    };
    const reports: [string, Error][] = [];

    const result = await mergeAssets(t.session, { sourceId: source.id, targetId: target.id }, (fileId, error) =>
      reports.push([fileId, error]),
    );

    expect(result).toEqual({ merged: false, moved: 0, failed: 3, cancelled: false });
    const ids = await t.db.files.listIdsOfAsset(source.id);
    expect(reports.map(([fileId]) => fileId).sort()).toEqual([...ids].sort());
    expect(reports.every(([, error]) => error === failing)).toBe(true);
  });

  it('moves a file that arrived during the merge in one more pass', async () => {
    const t = await setup();
    const { source, target } = await twoAssets(t);
    const late = await t.importOne('late.png');
    const merge = t.db.assets.merge.bind(t.db.assets);
    let calls = 0;
    t.db.assets.merge = async (request) => {
      if (++calls === 1) await relocateFile(t.session, late.id, { assetId: source.id, role: 'reference' });
      return merge(request);
    };

    expect(await mergeAssets(t.session, { sourceId: source.id, targetId: target.id })).toEqual({
      merged: true,
      moved: 4,
      failed: 0,
      cancelled: false,
    });
    expect(calls).toBe(2);
    expect(t.db.files.records.get(late.id)!.assetId).toBe(target.id);
  });

  it('gives up after the one extra pass when files keep arriving', async () => {
    const t = await setup();
    const { source, target } = await twoAssets(t);
    const merge = t.db.assets.merge.bind(t.db.assets);
    let calls = 0;
    t.db.assets.merge = async (request) => {
      calls++;
      const late = await t.importOne(`late-${calls}.png`);
      await relocateFile(t.session, late.id, { assetId: source.id, role: 'reference' });
      return merge(request);
    };

    expect(await mergeAssets(t.session, { sourceId: source.id, targetId: target.id })).toEqual({
      merged: false,
      moved: 4,
      failed: 0,
      cancelled: false,
    });
    expect(calls).toBe(2);
  });

  it('keeps the merge going when the report throws', async () => {
    const t = await setup();
    const { source, target } = await twoAssets(t);
    t.storage.failNext('move', new Error('disk busy'));

    const result = await mergeAssets(t.session, { sourceId: source.id, targetId: target.id }, () => {
      throw new Error('broken log');
    });

    expect(result).toEqual({ merged: false, moved: 2, failed: 1, cancelled: false });
  });
});

import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { addAsset, addFile, closeFixture, openFixture, trashFile, uuid, type Fixture } from './asset-trash-fixtures.js';

// The file scope `trashedAsset`, the file count of a trashed asset and the same-name lookup with `excludeId`.

const ROCK = uuid(100);
const OTHER = uuid(101);
const LIVE = uuid(102);
const DELETED = '2026-02-01T00:00:00.000Z';

let fixture: Fixture;

beforeEach(async () => {
  fixture = await openFixture();
  await addAsset(fixture, ROCK, 'Rock');
  await addAsset(fixture, OTHER, 'Other');
  await addAsset(fixture, LIVE, 'Live');
});

afterEach(async () => {
  await closeFixture(fixture);
});

/** The ids the scope lists, in the order of the page. */
async function listed(assetId: string, extra: { offset?: number; limit?: number } = {}) {
  const page = await fixture.db.files.list({
    scope: { kind: 'trashedAsset', assetId },
    offset: extra.offset ?? 0,
    limit: extra.limit ?? 100,
  });
  return { ids: page.items.map((item) => item.id), total: page.total };
}

describe('the file scope trashedAsset', () => {
  test('lists the files attached to a trashed asset, never a file in the file trash', async () => {
    const first = await addFile(fixture, 'a.png', { assetId: ROCK, role: 'reference' });
    const second = await addFile(fixture, 'b.png', { assetId: ROCK, role: 'concept' });
    const gone = await addFile(fixture, 'c.png', { assetId: ROCK, role: 'reference' });
    await addFile(fixture, 'o.png', { assetId: OTHER, role: 'reference' });
    await trashFile(fixture, gone);
    await fixture.db.assets.trash(ROCK, DELETED);

    const result = await listed(ROCK);

    expect(result.total).toBe(2);
    expect([...result.ids].sort()).toEqual([first, second].sort());
  });

  test('lists nothing for a live asset, an unknown asset or after a restore', async () => {
    await addFile(fixture, 'a.png', { assetId: LIVE, role: 'reference' });
    await addFile(fixture, 'b.png', { assetId: ROCK, role: 'reference' });
    await fixture.db.assets.trash(ROCK, DELETED);

    expect(await listed(LIVE)).toEqual({ ids: [], total: 0 });
    expect(await listed(uuid(999))).toEqual({ ids: [], total: 0 });

    await fixture.db.assets.restore(ROCK, DELETED);
    expect(await listed(ROCK)).toEqual({ ids: [], total: 0 });
  });

  test('pages in the order of the asset scope, with the same total', async () => {
    const ids: string[] = [];
    for (const name of ['a.png', 'b.png', 'c.png']) {
      ids.push(await addFile(fixture, name, { assetId: ROCK, role: 'reference' }));
    }
    const before = await fixture.db.files.list({
      scope: { kind: 'asset', assetId: ROCK },
      offset: 0,
      limit: 100,
    });
    await fixture.db.assets.trash(ROCK, DELETED);

    const all = await listed(ROCK);
    const firstPage = await listed(ROCK, { offset: 0, limit: 2 });
    const secondPage = await listed(ROCK, { offset: 2, limit: 2 });

    expect(all.ids).toEqual(before.items.map((item) => item.id));
    expect(all.total).toBe(before.total);
    expect([...firstPage.ids, ...secondPage.ids]).toEqual(all.ids);
    expect(firstPage.total).toBe(3);
    expect(secondPage.ids).toHaveLength(1);
    expect([...all.ids].sort()).toEqual([...ids].sort());
  });
});

describe('the scope and the file count agree', () => {
  test('a pending and a failed file are not listed and the total equals fileCount', async () => {
    const complete = await addFile(fixture, 'a.png', { assetId: ROCK, role: 'reference' });
    const pending = await addFile(fixture, 'p.png', undefined, false);
    const failed = await addFile(fixture, 'f.png', undefined, false);
    fixture.handle.prepare("update file set asset_id = ?, role = 'reference' where id = ?").run(ROCK, pending);
    fixture.handle
      .prepare("update file set asset_id = ?, role = 'reference', status = 'failed' where id = ?")
      .run(ROCK, failed);
    await fixture.db.assets.trash(ROCK, DELETED);

    const result = await listed(ROCK);
    const asset = (await fixture.db.assets.listTrashed({ offset: 0, limit: 10 })).items.find(
      (item) => item.id === ROCK,
    );

    expect(result.ids).toEqual([complete]);
    expect(result.total).toBe(asset?.fileCount);
  });
});

describe('TrashedAsset.fileCount', () => {
  test('counts complete files outside the file trash only', async () => {
    await addFile(fixture, 'a.png', { assetId: ROCK, role: 'reference' });
    await addFile(fixture, 'b.png', { assetId: ROCK, role: 'reference' });
    const trashed = await addFile(fixture, 'c.png', { assetId: ROCK, role: 'reference' });
    const pending = await addFile(fixture, 'p.png', undefined, false);
    const failed = await addFile(fixture, 'f.png', undefined, false);
    fixture.handle.prepare("update file set asset_id = ?, role = 'reference' where id = ?").run(ROCK, pending);
    fixture.handle
      .prepare("update file set asset_id = ?, role = 'reference', status = 'failed' where id = ?")
      .run(ROCK, failed);
    await trashFile(fixture, trashed);
    await fixture.db.assets.trash(ROCK, DELETED);

    const page = await fixture.db.assets.listTrashed({ offset: 0, limit: 10 });

    expect(page.items.find((item) => item.id === ROCK)?.fileCount).toBe(2);
  });
});

describe('findByName with excludeId', () => {
  test('never matches the excluded asset and does not let it use up the limit', async () => {
    const excluded = uuid(200);
    await addAsset(fixture, excluded, 'pebble');
    for (let index = 0; index < 5; index++) await addAsset(fixture, uuid(210 + index), 'pebble');

    const matches = await fixture.db.assets.findByName('pebble', 5, excluded);

    expect(matches).toHaveLength(5);
    expect(matches.map((match) => match.id)).not.toContain(excluded);
    expect(await fixture.db.assets.findByName('pebble', 5)).toHaveLength(5);
    expect((await fixture.db.assets.findByName('pebble', 10, excluded)).length).toBe(5);
  });
});

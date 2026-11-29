import { FileListFilterSchema } from '@assetforge/contracts';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { addAsset, addFile, closeFixture, openFixture, trashFile, uuid, type Fixture } from './asset-trash-fixtures.js';

// The file scope `trainingSet`: members in position order, trashed ones included and marked.

const NOW = '2026-11-29T10:00:00.000Z';
const SET = uuid(200);
const OTHER_SET = uuid(201);

let fixture: Fixture;

beforeEach(async () => {
  fixture = await openFixture();
  await fixture.db.trainingSets.insert({ id: SET, name: 'Hero', nameKey: 'hero', description: '', now: NOW });
  await fixture.db.trainingSets.insert({ id: OTHER_SET, name: 'Other', nameKey: 'other', description: '', now: NOW });
});

afterEach(async () => {
  await closeFixture(fixture);
});

/** The files of the scope with the given extra filter. */
const listed = (extra: { caption?: 'missing'; offset?: number; limit?: number } = {}, setId = SET) =>
  fixture.db.files.list({ scope: { kind: 'trainingSet', setId }, offset: 0, limit: 100, ...extra });

describe('the file scope trainingSet', () => {
  test('lists the members in position order, not import order, and never a member of another set', async () => {
    const a = await addFile(fixture, 'a.png');
    const b = await addFile(fixture, 'b.png');
    const c = await addFile(fixture, 'c.png');
    await fixture.db.trainingSets.addMembers({ setId: SET, fileIds: [c, a], now: NOW, max: 10 });
    await fixture.db.trainingSets.addMembers({ setId: OTHER_SET, fileIds: [b], now: NOW, max: 10 });
    const page = await listed();
    expect(page.items.map((item) => item.id)).toEqual([c, a]);
    expect(page.total).toBe(2);
    expect((await listed({}, OTHER_SET)).items.map((item) => item.id)).toEqual([b]);
  });

  test('a trashed member carries deletedAt and a member of a trashed asset carries assetTrashed', async () => {
    const asset = uuid(300);
    await addAsset(fixture, asset, 'Rock');
    const live = await addFile(fixture, 'a.png');
    const inTrash = await addFile(fixture, 'b.png');
    const ofTrashedAsset = await addFile(fixture, 'c.png', { assetId: asset, role: 'reference' });
    await trashFile(fixture, inTrash);
    await fixture.db.assets.trash(asset, NOW);
    const fileIds = [live, inTrash, ofTrashedAsset];
    await fixture.db.trainingSets.addMembers({ setId: SET, fileIds, now: NOW, max: 10 });
    const page = await listed();
    expect(page.items.map((item) => item.id)).toEqual([live, inTrash, ofTrashedAsset]);
    expect(page.items[0]).toMatchObject({ deletedAt: null, assetTrashed: false });
    expect(page.items[1]!.deletedAt).not.toBeNull();
    expect(page.items[2]).toMatchObject({ assetTrashed: true });
    expect(page.total).toBe(3);
  });

  test('caption missing narrows to the members without a caption', async () => {
    const a = await addFile(fixture, 'a.png');
    const b = await addFile(fixture, 'b.png');
    fixture.handle
      .prepare("insert into file_caption (file_id, text, origin, updated_at) values (?, 'x', 'manual', ?)")
      .run(a, NOW);
    await fixture.db.trainingSets.addMembers({ setId: SET, fileIds: [a, b], now: NOW, max: 10 });
    const page = await listed({ caption: 'missing' });
    expect(page.items.map((item) => item.id)).toEqual([b]);
    expect(page.total).toBe(1);
  });

  test('paging keeps the position order', async () => {
    const a = await addFile(fixture, 'a.png');
    const b = await addFile(fixture, 'b.png');
    const c = await addFile(fixture, 'c.png');
    await fixture.db.trainingSets.addMembers({ setId: SET, fileIds: [c, a, b], now: NOW, max: 10 });
    const second = await listed({ offset: 1, limit: 1 });
    expect(second.items.map((item) => item.id)).toEqual([a]);
    expect(second.total).toBe(3);
  });

  test('combining the scope with the asset filter is refused', () => {
    const scope = { kind: 'trainingSet', setId: SET };
    expect(FileListFilterSchema.safeParse({ scope, asset: {} }).success).toBe(false);
    expect(FileListFilterSchema.safeParse({ scope }).success).toBe(true);
  });
});

import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import {
  addAsset,
  addFile,
  addSource,
  addWorkflow,
  assign,
  closeFixture,
  countWhere,
  openFixture,
  relate,
  rows,
  searchIds,
  tagAsset,
  trashFile,
  uuid,
  type Fixture,
} from './asset-trash-fixtures.js';

const ROCK = uuid(100);
const OTHER = uuid(101);
const PROJECT = uuid(102);
const DELETED = '2026-02-01T00:00:00.000Z';
const RESTORED = '2026-03-01T00:00:00.000Z';

let fixture: Fixture;

beforeEach(async () => {
  fixture = await openFixture();
  await addAsset(fixture, ROCK, 'Rock');
  await addAsset(fixture, OTHER, 'Other');
});

afterEach(async () => {
  await closeFixture(fixture);
});

const searchRows = (assetId: string) => countWhere(fixture, 'asset_search_map', 'asset_id', assetId);
const ftsRows = () => (rows(fixture, 'select rowid from asset_search') as unknown[]).length;
const deletedAt = (assetId: string) =>
  (rows(fixture, 'select deleted_at as d from asset where id = ?', assetId)[0] as { d: string | null } | undefined)?.d;

describe('trash', () => {
  test('sets deleted_at and deletes the search rows together', async () => {
    const before = ftsRows();
    await expect(fixture.db.assets.trash(ROCK, DELETED)).resolves.toBe(true);
    expect(deletedAt(ROCK)).toBe(DELETED);
    expect(searchRows(ROCK)).toBe(0);
    expect(ftsRows()).toBe(before - 1);
    expect(searchRows(OTHER)).toBe(1);
  });

  test('answers false for an unknown or already trashed asset and changes nothing', async () => {
    await expect(fixture.db.assets.trash(uuid(999), DELETED)).resolves.toBe(false);
    await fixture.db.assets.trash(ROCK, DELETED);
    await expect(fixture.db.assets.trash(ROCK, RESTORED)).resolves.toBe(false);
    expect(deletedAt(ROCK)).toBe(DELETED);
  });
});

describe('restore', () => {
  test('clears deleted_at, sets updated_at and writes the search row', async () => {
    await fixture.db.assets.trash(ROCK, DELETED);
    const restored = await fixture.db.assets.restore(ROCK, RESTORED);
    expect(restored).toMatchObject({ id: ROCK, deletedAt: null, updatedAt: RESTORED });
    expect(searchRows(ROCK)).toBe(1);
    await expect(searchIds(fixture, 'rock')).resolves.toEqual([ROCK]);
  });

  test('answers null for a live or an unknown asset', async () => {
    await expect(fixture.db.assets.restore(ROCK, RESTORED)).resolves.toBeNull();
    await expect(fixture.db.assets.restore(uuid(999), RESTORED)).resolves.toBeNull();
    expect((await fixture.db.assets.get(ROCK))?.updatedAt).not.toBe(RESTORED);
  });

  test('Review Focus 1: a tag renamed while only the trashed asset carried it shows its new name after restore', async () => {
    await tagAsset(fixture, ROCK, 'granite');
    await fixture.db.assets.trash(ROCK, DELETED);
    await fixture.db.tags.rename({ from: 'granite', name: 'basalt', displayName: 'Basalt', merge: false });
    await fixture.db.assets.restore(ROCK, RESTORED);
    const detail = await fixture.db.assets.getDetail(ROCK);
    expect(detail?.tags.map((tag) => tag.displayName)).toEqual(['Basalt']);
    await expect(searchIds(fixture, 'basalt')).resolves.toEqual([ROCK]);
    await expect(searchIds(fixture, 'granite')).resolves.toEqual([]);
  });
});

describe('purge', () => {
  test('answers not_trashed for a live asset and missing for an unknown one', async () => {
    await expect(fixture.db.assets.purge(ROCK)).resolves.toBe('not_trashed');
    await expect(fixture.db.assets.purge(uuid(999))).resolves.toBe('missing');
  });

  test('answers has_files while a file is attached, in any status', async () => {
    const pending = await addFile(fixture, 'p.png', undefined, false);
    fixture.handle.prepare("update file set asset_id = ?, role = 'reference' where id = ?").run(ROCK, pending);
    await fixture.db.assets.trash(ROCK, DELETED);
    await expect(fixture.db.assets.purge(ROCK)).resolves.toBe('has_files');
    expect(deletedAt(ROCK)).toBe(DELETED);
  });

  test('answers open_move while a file move targets the asset', async () => {
    const inboxFile = await addFile(fixture, 'm.png');
    await fixture.db.fileMoves.begin({
      fileId: inboxFile,
      kind: 'relocate',
      targetRelativePath: `assets/${ROCK}/${inboxFile}_m.png`,
      targetAssetId: ROCK,
      targetRole: 'reference',
      createdAt: DELETED,
    });
    await fixture.db.assets.trash(ROCK, DELETED);
    await expect(fixture.db.assets.purge(ROCK)).resolves.toBe('open_move');
    expect(deletedAt(ROCK)).toBe(DELETED);
  });

  test('deletes the asset with everything it owns', async () => {
    await tagAsset(fixture, ROCK, 'only-rock');
    await tagAsset(fixture, ROCK, 'shared');
    await tagAsset(fixture, OTHER, 'shared');
    await addSource(fixture, ROCK, 'https://example.com/rock');
    await relate(fixture, ROCK, OTHER, 'uses');
    await relate(fixture, OTHER, ROCK, 'part_of');
    await assign(fixture, PROJECT, ROCK, 'n');
    const workflow = await addWorkflow(fixture, ROCK);
    const remembered = await addFile(fixture, 'r.png', { assetId: ROCK, role: 'reference' });
    await trashFile(fixture, remembered);
    await fixture.db.assets.trash(ROCK, DELETED);

    await expect(fixture.db.assets.purge(ROCK)).resolves.toBe('purged');
    expect(await fixture.db.assets.get(ROCK)).toBeNull();
    expect(countWhere(fixture, 'asset_tag', 'asset_id', ROCK)).toBe(0);
    expect(countWhere(fixture, 'asset_source', 'asset_id', ROCK)).toBe(0);
    expect(countWhere(fixture, 'asset_relation', 'from_asset_id', ROCK)).toBe(0);
    expect(countWhere(fixture, 'asset_relation', 'to_asset_id', ROCK)).toBe(0);
    expect(countWhere(fixture, 'project_asset', 'asset_id', ROCK)).toBe(0);
    expect(countWhere(fixture, 'asset_workflow', 'asset_id', ROCK)).toBe(0);
    expect(countWhere(fixture, 'asset_workflow_step', 'asset_workflow_id', workflow)).toBe(0);
    expect(searchRows(ROCK)).toBe(0);
    expect(rows(fixture, "select name from tag where name = 'only-rock'")).toEqual([]);
    expect(rows(fixture, "select name from tag where name = 'shared'")).toHaveLength(1);
    expect(rows(fixture, 'select trashed_asset_id as t from file where id = ?', remembered)).toEqual([{ t: null }]);
    expect(countWhere(fixture, 'asset_tag', 'asset_id', OTHER)).toBe(1);
  });
});

describe('listing', () => {
  test('lists newest deletion first with file count and effective cover, in pages', async () => {
    const third = uuid(103);
    await addAsset(fixture, third, 'Third');
    const rockFile = await addFile(fixture, 'a.png', { assetId: ROCK, role: 'reference' });
    await addFile(fixture, 'b.png', { assetId: ROCK, role: 'reference' });
    const chosen = await addFile(fixture, 'c.png', { assetId: OTHER, role: 'reference' });
    await addFile(fixture, 'd.png', { assetId: OTHER, role: 'reference' });
    await fixture.db.assets.setCover(OTHER, chosen, DELETED);
    await fixture.db.assets.trash(ROCK, '2026-02-01T00:00:00.000Z');
    await fixture.db.assets.trash(OTHER, '2026-02-03T00:00:00.000Z');
    await fixture.db.assets.trash(third, '2026-02-02T00:00:00.000Z');

    const all = await fixture.db.assets.listTrashed({ offset: 0, limit: 10 });
    expect(all.total).toBe(3);
    expect(all.items).toEqual([
      {
        id: OTHER,
        name: 'Other',
        typeId: expect.any(String),
        deletedAt: '2026-02-03T00:00:00.000Z',
        fileCount: 2,
        coverFileId: chosen,
      },
      expect.objectContaining({ id: third, fileCount: 0, coverFileId: null }),
      expect.objectContaining({ id: ROCK, fileCount: 2, coverFileId: rockFile }),
    ]);
    const page = await fixture.db.assets.listTrashed({ offset: 1, limit: 1 });
    expect(page).toEqual({ items: [all.items[1]], total: 3 });
    await expect(fixture.db.assets.countTrashed()).resolves.toBe(3);
    expect((await fixture.db.assets.listTrashedIds()).sort()).toEqual([ROCK, OTHER, third].sort());
  });

  test('getTrashed reads one asset like a list item, and null for a live or unknown one', async () => {
    const file = await addFile(fixture, 'a.png', { assetId: ROCK, role: 'reference' });
    await fixture.db.assets.trash(ROCK, '2026-02-01T00:00:00.000Z');
    const listed = await fixture.db.assets.listTrashed({ offset: 0, limit: 10 });
    await expect(fixture.db.assets.getTrashed(ROCK)).resolves.toEqual(listed.items[0]);
    await expect(fixture.db.assets.getTrashed(ROCK)).resolves.toMatchObject({ fileCount: 1, coverFileId: file });
    await expect(fixture.db.assets.getTrashed(OTHER)).resolves.toBeNull();
    await expect(fixture.db.assets.getTrashed(uuid(199))).resolves.toBeNull();
  });

  test('a live asset is not listed', async () => {
    await expect(fixture.db.assets.listTrashed({ offset: 0, limit: 10 })).resolves.toEqual({ items: [], total: 0 });
    await expect(fixture.db.assets.countTrashed()).resolves.toBe(0);
    await expect(fixture.db.assets.listTrashedIds()).resolves.toEqual([]);
  });
});

describe('findByName', () => {
  test('matches the trimmed name regardless of case, live only, at most the limit, by name then id', async () => {
    const lower = uuid(110);
    const upper = uuid(111);
    await addAsset(fixture, upper, 'ROCK');
    await addAsset(fixture, lower, 'rock');
    await addAsset(fixture, uuid(112), 'rocks');
    const trashed = uuid(113);
    await addAsset(fixture, trashed, 'Rock');
    await fixture.db.assets.trash(trashed, DELETED);

    const matches = await fixture.db.assets.findByName(' Rock ', 5);
    expect(matches.map((match) => match.id).sort()).toEqual([ROCK, lower, upper].sort());
    expect(matches).toHaveLength(3);
    const ordered = [...matches].sort(
      (a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()) || a.id.localeCompare(b.id),
    );
    expect(matches).toEqual(ordered);
    expect(matches.find((match) => match.id === upper)).toEqual({ id: upper, name: 'ROCK' });
  });

  test('folds umlauts and accents beyond ASCII', async () => {
    const mueller = uuid(130);
    await addAsset(fixture, mueller, 'Müller');
    await addAsset(fixture, uuid(131), 'Café');
    expect(await fixture.db.assets.findByName('MÜLLER', 5)).toEqual([{ id: mueller, name: 'Müller' }]);
    expect((await fixture.db.assets.findByName('cafe', 5)).map((match) => match.name)).toEqual(['Café']);
  });

  test('answers at most the limit', async () => {
    for (let index = 0; index < 7; index++) await addAsset(fixture, uuid(120 + index), 'rock');
    const matches = await fixture.db.assets.findByName('rock', 5);
    expect(matches).toHaveLength(5);
    expect(matches.map((match) => match.id)).toEqual([...matches.map((match) => match.id)].sort());
  });
});

describe('file repository', () => {
  test('listIdsOfAsset answers every row attached to the asset in any status', async () => {
    const complete = await addFile(fixture, 'a.png', { assetId: ROCK, role: 'reference' });
    const pending = await addFile(fixture, 'p.png', undefined, false);
    fixture.handle.prepare("update file set asset_id = ?, role = 'reference' where id = ?").run(ROCK, pending);
    await addFile(fixture, 'o.png', { assetId: OTHER, role: 'reference' });
    expect((await fixture.db.files.listIdsOfAsset(ROCK)).sort()).toEqual([complete, pending].sort());
    await expect(fixture.db.files.listIdsOfAsset(uuid(999))).resolves.toEqual([]);
  });
});

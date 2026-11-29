import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { addAsset, addFile, closeFixture, openFixture, trashFile, uuid, type Fixture } from './asset-trash-fixtures.js';

const NOW = '2026-11-29T10:00:00.000Z';
const LATER = '2026-11-29T11:00:00.000Z';
const SET = uuid(200);
const OTHER_SET = uuid(201);

let fixture: Fixture;

beforeEach(async () => {
  fixture = await openFixture();
});

afterEach(async () => {
  await closeFixture(fixture);
});

/** Inserts a set whose key is the lower-cased name. */
async function addSet(id: string, name: string, description = ''): Promise<void> {
  await fixture.db.trainingSets.insert({ id, name, nameKey: name.toLowerCase(), description, now: NOW });
}

/** Adds three complete files. */
async function threeFiles(): Promise<[string, string, string]> {
  return [await addFile(fixture, 'a.png'), await addFile(fixture, 'b.png'), await addFile(fixture, 'c.png')];
}

describe('the rows of a training set', () => {
  test('a second insert with the same name key answers name_taken', async () => {
    await addSet(SET, 'Hero');
    const row = { id: OTHER_SET, name: 'HERO', nameKey: 'hero', description: '', now: NOW };
    expect(await fixture.db.trainingSets.insert(row)).toBe('name_taken');
  });

  test('an update onto a taken key answers name_taken, onto its own key updated', async () => {
    await addSet(SET, 'Hero');
    await addSet(OTHER_SET, 'Villain');
    const taken = await fixture.db.trainingSets.update(OTHER_SET, { name: 'HERO', nameKey: 'hero', now: LATER });
    expect(taken).toBe('name_taken');
    const own = await fixture.db.trainingSets.update(SET, {
      name: 'HERO',
      nameKey: 'hero',
      description: 'd',
      now: LATER,
    });
    expect(own).toBe('updated');
    expect(await fixture.db.trainingSets.get(SET)).toMatchObject({ name: 'HERO', description: 'd', updatedAt: LATER });
    expect(await fixture.db.trainingSets.update(uuid(999), { name: 'x', nameKey: 'x', now: LATER })).toBe('missing');
  });

  test('list is ordered by name, searches every folded word and counts members', async () => {
    await addSet(uuid(210), 'Zebra');
    await addSet(uuid(211), 'Edith Alpha');
    await addSet(uuid(212), 'alpha two');
    const file = await addFile(fixture, 'a.png');
    await fixture.db.trainingSets.addMembers({ setId: uuid(210), fileIds: [file], now: NOW, max: 10 });

    const all = await fixture.db.trainingSets.list({ offset: 0, limit: 10 });
    expect(all.items.map((item) => item.name)).toEqual(['alpha two', 'Edith Alpha', 'Zebra']);
    expect(all.items.map((item) => item.memberCount)).toEqual([0, 0, 1]);
    expect(all.total).toBe(3);

    const found = await fixture.db.trainingSets.list({ query: 'édith ALPHA', offset: 0, limit: 10 });
    expect(found.items.map((item) => item.name)).toEqual(['Edith Alpha']);
    expect(found.total).toBe(1);
    const paged = await fixture.db.trainingSets.list({ offset: 1, limit: 1 });
    expect(paged.items.map((item) => item.name)).toEqual(['Edith Alpha']);
  });

  test('remove answers false for an unknown set', async () => {
    await addSet(SET, 'Hero');
    expect(await fixture.db.trainingSets.remove(SET)).toBe(true);
    expect(await fixture.db.trainingSets.remove(SET)).toBe(false);
    expect(await fixture.db.trainingSets.get(SET)).toBeNull();
  });
});

describe('the members of a training set', () => {
  test('positions follow the order of fileIds after the highest existing one, present members are skipped', async () => {
    await addSet(SET, 'Hero');
    const [a, b, c] = await threeFiles();
    const d = await addFile(fixture, 'd.png');
    const first = await fixture.db.trainingSets.addMembers({ setId: SET, fileIds: [c, a], now: NOW, max: 10 });
    expect(first).toEqual({ added: [c, a] });
    const second = await fixture.db.trainingSets.addMembers({ setId: SET, fileIds: [a, d, b], now: LATER, max: 10 });
    expect(second).toEqual({ added: [d, b] });
    const states = await fixture.db.trainingSets.memberStates(SET);
    expect(states.map((state) => state.fileId)).toEqual([c, a, d, b]);
    const positions = states.map((state) => state.position);
    expect(positions).toEqual([...positions].sort((x, y) => x - y));
    expect(new Set(positions).size).toBe(4);
    expect(await fixture.db.trainingSets.get(SET)).toMatchObject({ memberCount: 4, updatedAt: LATER });
  });

  test('exceeding max answers full and writes nothing; an unknown set answers missing', async () => {
    await addSet(SET, 'Hero');
    const [a, b, c] = await threeFiles();
    await fixture.db.trainingSets.addMembers({ setId: SET, fileIds: [a], now: NOW, max: 2 });
    const full = await fixture.db.trainingSets.addMembers({ setId: SET, fileIds: [a, b, c], now: LATER, max: 2 });
    expect(full).toBe('full');
    expect((await fixture.db.trainingSets.memberStates(SET)).map((state) => state.fileId)).toEqual([a]);
    expect(await fixture.db.trainingSets.get(SET)).toMatchObject({ updatedAt: NOW });
    const missing = await fixture.db.trainingSets.addMembers({ setId: uuid(999), fileIds: [a], now: NOW, max: 2 });
    expect(missing).toBe('missing');
  });

  test('adding only present members leaves updated_at alone; removing touches it', async () => {
    await addSet(SET, 'Hero');
    const [a, b] = await threeFiles();
    await fixture.db.trainingSets.addMembers({ setId: SET, fileIds: [a, b], now: NOW, max: 10 });
    const again = await fixture.db.trainingSets.addMembers({ setId: SET, fileIds: [a], now: LATER, max: 10 });
    expect(again).toEqual({ added: [] });
    expect(await fixture.db.trainingSets.get(SET)).toMatchObject({ updatedAt: NOW });
    expect(await fixture.db.trainingSets.removeMembers({ setId: SET, fileIds: [a, uuid(999)], now: LATER })).toBe(1);
    expect(await fixture.db.trainingSets.get(SET)).toMatchObject({ memberCount: 1, updatedAt: LATER });
    const nothing = await fixture.db.trainingSets.removeMembers({
      setId: SET,
      fileIds: [a],
      now: '2026-12-01T00:00:00.000Z',
    });
    expect(nothing).toBe(0);
    expect(await fixture.db.trainingSets.get(SET)).toMatchObject({ updatedAt: LATER });
  });

  test('get counts members without a caption and unavailable ones; memberStates marks them', async () => {
    await addSet(SET, 'Hero');
    const asset = uuid(300);
    await addAsset(fixture, asset, 'Rock');
    const captioned = await addFile(fixture, 'a.png');
    const plain = await addFile(fixture, 'b.png');
    const inTrash = await addFile(fixture, 'c.png');
    const inTrashedAsset = await addFile(fixture, 'd.png', { assetId: asset, role: 'reference' });
    const pending = await addFile(fixture, 'e.png', undefined, false);
    fixture.handle
      .prepare("insert into file_caption (file_id, text, origin, updated_at) values (?, 'x', 'manual', ?)")
      .run(captioned, NOW);
    await trashFile(fixture, inTrash);
    await fixture.db.assets.trash(asset, NOW);
    const fileIds = [captioned, plain, inTrash, inTrashedAsset, pending];
    await fixture.db.trainingSets.addMembers({ setId: SET, fileIds, now: NOW, max: 10 });

    const states = await fixture.db.trainingSets.memberStates(SET);
    expect(states.map((state) => [state.fileId, state.available, state.hasCaption])).toEqual([
      [captioned, true, true],
      [plain, true, false],
      [inTrash, false, false],
      [inTrashedAsset, false, false],
      [pending, false, false],
    ]);
    expect(states[0]!.sizeBytes).toBe(1);
    expect(await fixture.db.trainingSets.get(SET)).toMatchObject({ memberCount: 5, withoutCaption: 1, unavailable: 3 });
  });

  test('setsOfFile answers the sets ordered by name', async () => {
    await addSet(SET, 'Zed');
    await addSet(OTHER_SET, 'alpha');
    await addSet(uuid(202), 'unrelated');
    const file = await addFile(fixture, 'a.png');
    await fixture.db.trainingSets.addMembers({ setId: SET, fileIds: [file], now: NOW, max: 10 });
    await fixture.db.trainingSets.addMembers({ setId: OTHER_SET, fileIds: [file], now: NOW, max: 10 });
    expect(await fixture.db.trainingSets.setsOfFile(file)).toEqual([
      { id: OTHER_SET, name: 'alpha' },
      { id: SET, name: 'Zed' },
    ]);
    expect(await fixture.db.trainingSets.setsOfFile(uuid(999))).toEqual([]);
  });
});

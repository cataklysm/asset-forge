import { afterEach, beforeEach, expect, it } from 'vitest';
import { addAsset, addFile, closeFixture, openFixture, trashFile, uuid, type Fixture } from './asset-trash-fixtures.js';

let fixture: Fixture;
beforeEach(async () => {
  fixture = await openFixture();
});
afterEach(async () => {
  await closeFixture(fixture);
});
function repository(): any {
  const value = (fixture.db as unknown as { duplicates?: unknown }).duplicates;
  expect(value).toBeDefined();
  return value;
}
const signature = {
  version: 1 as const,
  width: 800,
  height: 600,
  phash: '0000000000000000',
  dhash: '0000000000000000',
  colorHistogram: 'ff' + '00'.repeat(63),
};

it('keeps transport bounded for a 12,001-file group while the main event loop continues', async () => {
  const source = await addFile(fixture, 'large.png');
  const statement = fixture.handle
    .prepare(`insert into file(id,storage_id,relative_path,original_name,mime_type,size_bytes,sha256,kind,width,height,status,imported_at)
    select ?,storage_id,?,'copy.png',mime_type,size_bytes,sha256,kind,width,height,status,imported_at from file where id=?`);
  fixture.handle.transaction(() => {
    for (let index = 0; index < 12000; index++) {
      const id = uuid(100000 + index);
      statement.run(id, `inbox/${id}/copy.png`, source);
    }
  })();
  let ticks = 0;
  const timer = setInterval(() => ticks++, 1);
  try {
    const query = { mode: 'all', sensitivity: 'strict', includeIgnored: false, offset: 0, limit: 25 };
    const page = await repository().search(query);
    expect(page.items[0].count).toBe(12001);
    expect(JSON.stringify(page).length).toBeLessThan(8000);
    expect(ticks).toBeGreaterThan(0);
    const detail = await repository().group({ ...query, id: page.items[0].id, limit: 50 });
    expect(detail.items).toHaveLength(50);
    expect(detail.total).toBe(12001);
  } finally {
    clearInterval(timer);
  }
});

it('indexes one pending image per content hash, persists unavailable and pause state', async () => {
  await addFile(fixture, 'a.png');
  await addFile(fixture, 'b.png');
  const repo = repository();
  await repo.prepare();
  expect(await repo.pending()).toHaveLength(1);
  await repo.put('a'.repeat(64), null);
  expect(await repo.pending()).toHaveLength(0);
  expect(await repo.stats()).toMatchObject({ total: 1, unavailable: 1, pending: 0, paused: false });
  await repo.setPaused(true);
  expect(await repo.stats()).toMatchObject({ paused: true });
  await repo.retryUnavailable();
  expect(await repo.pending()).toHaveLength(1);
});

it('searches through a real read worker, returns bounded groups and excludes trash', async () => {
  const a = await addFile(fixture, 'a.png');
  const b = await addFile(fixture, 'b.png');
  const repo = repository();
  await repo.prepare();
  await repo.put('a'.repeat(64), signature);
  const query = { mode: 'all', sensitivity: 'strict', includeIgnored: false, offset: 0, limit: 1 };
  const groups = await repo.search(query);
  expect(groups.total).toBe(1);
  expect(groups.items[0].count).toBe(2);
  const details = await repo.group({ ...query, id: groups.items[0].id });
  expect(details.items).toHaveLength(1);
  expect(details.total).toBe(2);
  await trashFile(fixture, b);
  expect(await repo.search(query)).toEqual({ items: [], total: 0 });
  expect(await fixture.db.files.get(a)).not.toBeNull();
});

it('persists unordered non-duplicate decisions and retains other asset locations in scoped results', async () => {
  const asset = uuid(820);
  await addAsset(fixture, asset, 'Oak');
  await addFile(fixture, 'a.png', { assetId: asset, role: 'reference' });
  const b = await addFile(fixture, 'b.png');
  fixture.handle.prepare('update file set sha256=? where id=?').run('b'.repeat(64), b);
  const repo = repository();
  await repo.prepare();
  await repo.put('a'.repeat(64), signature);
  await repo.put('b'.repeat(64), signature);
  const query = { mode: 'visual', sensitivity: 'strict', includeIgnored: false, assetId: asset, offset: 0, limit: 20 };
  expect((await repo.search(query)).items[0].count).toBe(2);
  await repo.ignore('b'.repeat(64), 'a'.repeat(64), true);
  expect((await repo.search(query)).total).toBe(0);
  expect((await repo.search({ ...query, includeIgnored: true })).total).toBe(1);
  await repo.ignore('a'.repeat(64), 'b'.repeat(64), false);
  expect((await repo.search(query)).total).toBe(1);
});

it('resets completed and unavailable fingerprints, resumes indexing and keeps dismissed pairs by default', async () => {
  const first = await addFile(fixture, 'first.png');
  const second = await addFile(fixture, 'second.png');
  fixture.handle.prepare('update file set sha256=? where id=?').run('b'.repeat(64), second);
  const repo = fixture.db.duplicates;
  await repo.prepare();
  await repo.put('a'.repeat(64), signature);
  await repo.put('b'.repeat(64), null);
  await repo.ignore('a'.repeat(64), 'b'.repeat(64), true);
  await repo.setPaused(true);
  const before = await repo.stats();
  const files = await Promise.all([fixture.db.files.get(first), fixture.db.files.get(second)]);
  await repo.reset(false);
  expect(await repo.stats()).toMatchObject({ indexed: 0, unavailable: 0, pending: 2, paused: false });
  expect((await repo.stats()).revision).toBeGreaterThan(before.revision);
  await repo.prepare();
  expect(await repo.pending()).toHaveLength(2);
  expect(fixture.handle.prepare('select count(*) count from duplicate_ignored').get()).toEqual({ count: 1 });
  expect(await Promise.all([fixture.db.files.get(first), fixture.db.files.get(second)])).toEqual(files);
});

it('can also clear dismissed pairs and invalidates cached matches when the index is empty', async () => {
  await addFile(fixture, 'first.png');
  await fixture.db.duplicates.ignore('a'.repeat(64), 'b'.repeat(64), true);
  const repo = fixture.db.duplicates;
  const before = await repo.stats();
  await repo.reset(true);
  expect(fixture.handle.prepare('select count(*) count from duplicate_ignored').get()).toEqual({ count: 0 });
  expect((await repo.stats()).revision).toBeGreaterThan(before.revision);
});

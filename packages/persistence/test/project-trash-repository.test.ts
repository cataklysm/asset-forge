import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import {
  addAsset,
  assign,
  closeFixture,
  countWhere,
  openFixture,
  TS,
  uuid,
  type Fixture,
} from './asset-trash-fixtures.js';

// The project trash in the repository: the mark, restore with untouched assignments, purge, the trash list, every
// reader's live rule and the merge of two members of a trashed project.

const P1 = uuid(300);
const P2 = uuid(301);
const A1 = uuid(310);
const A2 = uuid(311);
const T1 = '2026-02-01T00:00:00.000Z';
const T2 = '2026-02-02T00:00:00.000Z';
const T3 = '2026-02-03T00:00:00.000Z';

let fixture: Fixture;

beforeEach(async () => {
  fixture = await openFixture();
  await addAsset(fixture, A1, 'Alpha');
  await addAsset(fixture, A2, 'Beta');
  await assign(fixture, P1, A1, 'note one');
  await assign(fixture, P2, A1);
  await assign(fixture, P1, A2);
});

afterEach(async () => {
  await closeFixture(fixture);
});

describe('trash and restore', () => {
  test('trash sets the mark once; an unknown id answers false', async () => {
    await expect(fixture.db.projects.trash(P1, T1)).resolves.toBe(true);
    await expect(fixture.db.projects.trash(P1, T2)).resolves.toBe(false);
    await expect(fixture.db.projects.trash(uuid(999), T2)).resolves.toBe(false);
    expect((await fixture.db.projects.get(P1))?.deletedAt).toBe(T1);
  });

  test('trash also sets the update time', async () => {
    await fixture.db.projects.trash(P1, T1);
    expect(await fixture.db.projects.get(P1)).toMatchObject({ deletedAt: T1, updatedAt: T1 });
  });

  test('restore returns the row and keeps every assignment field', async () => {
    const before = await fixture.db.projectAssets.get({ projectId: P1, assetId: A1 });
    await fixture.db.projects.trash(P1, T1);
    const restored = await fixture.db.projects.restore(P1, T2);
    expect(restored).toMatchObject({ id: P1, deletedAt: null, updatedAt: T2 });
    const after = await fixture.db.projectAssets.get({ projectId: P1, assetId: A1 });
    expect(after).toEqual(before);
    expect(after).toMatchObject({
      priority: 'high',
      intendedUse: 'x',
      approvalStatus: 'pending',
      notes: 'note one',
      assignedAt: TS,
      updatedAt: TS,
    });
    await expect(fixture.db.projects.restore(P1, T3)).resolves.toBeNull();
    await expect(fixture.db.projects.restore(uuid(999), T3)).resolves.toBeNull();
  });
});

describe('purge', () => {
  test('deletes the project and its assignments, never an asset', async () => {
    await fixture.db.projects.trash(P1, T1);
    await expect(fixture.db.projects.purge(P1)).resolves.toBe('purged');
    await expect(fixture.db.projects.get(P1)).resolves.toBeNull();
    expect(countWhere(fixture, 'project_asset', 'project_id', P1)).toBe(0);
    expect(countWhere(fixture, 'project_asset', 'project_id', P2)).toBe(1);
    await expect(fixture.db.assets.get(A1)).resolves.not.toBeNull();
  });

  test('a live or an unknown project writes nothing', async () => {
    await expect(fixture.db.projects.purge(P1)).resolves.toBe('not_trashed');
    await expect(fixture.db.projects.purge(uuid(999))).resolves.toBe('missing');
    expect(countWhere(fixture, 'project_asset', 'project_id', P1)).toBe(2);
  });
});

describe('the trash list', () => {
  test('newest first, then id; assetCount leaves trashed assets out', async () => {
    await fixture.db.projects.trash(P1, T1);
    await fixture.db.projects.trash(P2, T2);
    await fixture.db.assets.trash(A2, T3);
    const page = await fixture.db.projects.listTrashed({ offset: 0, limit: 10 });
    expect(page.total).toBe(2);
    expect(page.items.map((item) => [item.id, item.deletedAt, item.assetCount])).toEqual([
      [P2, T2, 1],
      [P1, T1, 1],
    ]);
    await expect(fixture.db.projects.listTrashedIds()).resolves.toEqual([P2, P1]);
    await expect(fixture.db.projects.countTrashed()).resolves.toBe(2);
  });
});

describe('readers leave a trashed project out', () => {
  beforeEach(async () => {
    await fixture.db.projects.trash(P1, T1);
  });

  test('projects:list page and total', async () => {
    const page = await fixture.db.projects.list({ offset: 0, limit: 10 });
    expect(page.items.map((item) => item.id)).toEqual([P2]);
    expect(page.total).toBe(1);
  });

  test('listByAsset, the summary count and the project filter', async () => {
    const assignments = await fixture.db.projectAssets.listByAsset(A1);
    expect(assignments.map((item) => item.projectId)).toEqual([P2]);
    const summary = (await fixture.db.assets.list({ offset: 0, limit: 10 })).items.find((item) => item.id === A1);
    expect(summary?.projectCount).toBe(1);
    await expect(fixture.db.assets.list({ offset: 0, limit: 10, projectId: P1 })).resolves.toMatchObject({ total: 0 });
    await expect(fixture.db.assets.list({ offset: 0, limit: 10, projectId: P2 })).resolves.toMatchObject({ total: 1 });
  });

  test('listByProject still answers for the repository', async () => {
    const members = await fixture.db.projectAssets.listByProject(P1, { offset: 0, limit: 10 });
    expect(members.total).toBe(2);
  });
});

describe('merging two members of a trashed project', () => {
  test('the restored project holds the target once with its own data', async () => {
    await assign(fixture, P1, A1, 'source note');
    await fixture.db.projectAssets.update({ projectId: P1, assetId: A2 }, { notes: 'target note', updatedAt: T1 });
    await fixture.db.projects.trash(P1, T1);
    await expect(fixture.db.assets.merge({ sourceId: A1, targetId: A2, now: T2 })).resolves.toBe('merged');
    await fixture.db.projects.restore(P1, T3);
    const members = await fixture.db.projectAssets.listByProject(P1, { offset: 0, limit: 10 });
    expect(members.items.map((item) => [item.assetId, item.notes])).toEqual([[A2, 'target note']]);
    const second = await fixture.db.projectAssets.listByProject(P2, { offset: 0, limit: 10 });
    expect(second.items.map((item) => item.assetId)).toEqual([A2]);
  });
});

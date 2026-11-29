import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import {
  addAsset,
  addDownloadJob,
  addFile,
  addSource,
  addWorkflow,
  assign,
  closeFixture,
  countWhere,
  jobTarget,
  openFixture,
  OTHER_TYPE_ID,
  relate,
  rows,
  searchIds,
  tagAsset,
  TS,
  trashFile,
  uuid,
  type Fixture,
} from './asset-trash-fixtures.js';

const SOURCE = uuid(200);
const TARGET = uuid(201);
const THIRD = uuid(202);
const PROJECT = uuid(203);
const NOW = '2026-04-01T00:00:00.000Z';

let fixture: Fixture;

beforeEach(async () => {
  fixture = await openFixture();
  await addAsset(fixture, SOURCE, 'Source', { description: 'from source', status: 'completed', typeId: OTHER_TYPE_ID });
  await addAsset(fixture, TARGET, 'Target');
  await addAsset(fixture, THIRD, 'Third');
});

afterEach(async () => {
  await closeFixture(fixture);
});

const merge = () => fixture.db.assets.merge({ sourceId: SOURCE, targetId: TARGET, now: NOW });

describe('merge refusals', () => {
  test('has_files while the source still has an attached file, nothing changed', async () => {
    await addFile(fixture, 'a.png', { assetId: SOURCE, role: 'reference' });
    await tagAsset(fixture, SOURCE, 'stone');
    await expect(merge()).resolves.toBe('has_files');
    expect(await fixture.db.assets.get(SOURCE)).not.toBeNull();
    expect(countWhere(fixture, 'asset_tag', 'asset_id', SOURCE)).toBe(1);
    expect(countWhere(fixture, 'asset_tag', 'asset_id', TARGET)).toBe(0);
    expect((await fixture.db.assets.get(TARGET))?.updatedAt).not.toBe(NOW);
  });

  test('open_move while a file move targets the source', async () => {
    const inboxFile = await addFile(fixture, 'm.png');
    await fixture.db.fileMoves.begin({
      fileId: inboxFile,
      kind: 'relocate',
      targetRelativePath: `assets/${SOURCE}/${inboxFile}_m.png`,
      targetAssetId: SOURCE,
      targetRole: 'reference',
      createdAt: NOW,
    });
    await expect(merge()).resolves.toBe('open_move');
    expect(await fixture.db.assets.get(SOURCE)).not.toBeNull();
  });

  test('missing when either asset is unknown or trashed, or both are the same', async () => {
    const unknown = uuid(999);
    await expect(fixture.db.assets.merge({ sourceId: unknown, targetId: TARGET, now: NOW })).resolves.toBe('missing');
    await expect(fixture.db.assets.merge({ sourceId: SOURCE, targetId: unknown, now: NOW })).resolves.toBe('missing');
    await expect(fixture.db.assets.merge({ sourceId: SOURCE, targetId: SOURCE, now: NOW })).resolves.toBe('missing');
    await fixture.db.assets.trash(THIRD, NOW);
    await expect(fixture.db.assets.merge({ sourceId: THIRD, targetId: TARGET, now: NOW })).resolves.toBe('missing');
    await expect(fixture.db.assets.merge({ sourceId: SOURCE, targetId: THIRD, now: NOW })).resolves.toBe('missing');
    expect(await fixture.db.assets.get(SOURCE)).not.toBeNull();
  });
});

describe('merge table', () => {
  test('name, type, status and chosen cover of the source are dropped', async () => {
    const targetCover = await addFile(fixture, 't.png', { assetId: TARGET, role: 'reference' });
    await fixture.db.assets.setCover(TARGET, targetCover, '2026-01-02T00:00:00.000Z');
    await expect(merge()).resolves.toBe('merged');
    expect(await fixture.db.assets.get(TARGET)).toMatchObject({
      name: 'Target',
      status: 'draft',
      typeId: expect.not.stringMatching(OTHER_TYPE_ID),
    });
    await expect(fixture.db.assets.getCover(TARGET)).resolves.toEqual({
      coverFileId: targetCover,
      coverIsChosen: true,
    });
  });

  test('an empty target description takes the source description', async () => {
    await expect(merge()).resolves.toBe('merged');
    expect((await fixture.db.assets.get(TARGET))?.description).toBe('from source');
  });

  test('a target description stays', async () => {
    await fixture.db.assets.update(TARGET, { description: 'own', updatedAt: NOW });
    await merge();
    expect((await fixture.db.assets.get(TARGET))?.description).toBe('own');
  });

  test('tags are united: one link per tag, manual wins, the earlier created_at', async () => {
    await tagAsset(fixture, SOURCE, 'only-source', 'ai', '2026-01-05T00:00:00.000Z');
    await tagAsset(fixture, SOURCE, 'both', 'manual', '2026-01-09T00:00:00.000Z');
    await tagAsset(fixture, TARGET, 'both', 'ai', '2026-01-07T00:00:00.000Z');
    await tagAsset(fixture, SOURCE, 'early', 'ai', '2026-01-02T00:00:00.000Z');
    await tagAsset(fixture, TARGET, 'early', 'manual', '2026-01-08T00:00:00.000Z');
    await merge();
    expect(
      rows(
        fixture,
        `select t.name as name, at.origin as origin, at.created_at as createdAt from asset_tag at
         join tag t on t.id = at.tag_id where at.asset_id = ? order by t.name`,
        TARGET,
      ),
    ).toEqual([
      { name: 'both', origin: 'manual', createdAt: '2026-01-07T00:00:00.000Z' },
      { name: 'early', origin: 'manual', createdAt: '2026-01-02T00:00:00.000Z' },
      { name: 'only-source', origin: 'ai', createdAt: '2026-01-05T00:00:00.000Z' },
    ]);
    expect(countWhere(fixture, 'asset_tag', 'asset_id', SOURCE)).toBe(0);
  });

  test('sources are united by URL with the earlier created_at, beyond the limit per asset', async () => {
    await addSource(fixture, SOURCE, 'https://example.com/shared', '2026-01-02T00:00:00.000Z');
    await addSource(fixture, TARGET, 'https://example.com/shared', '2026-01-05T00:00:00.000Z');
    for (let index = 0; index < 50; index++) await addSource(fixture, TARGET, `https://example.com/t${index}`);
    await addSource(fixture, SOURCE, 'https://example.com/only-source', '2026-01-03T00:00:00.000Z');
    await merge();
    const sources = await fixture.db.assetSources.listByAsset(TARGET);
    expect(sources).toHaveLength(52);
    expect(sources.filter((source) => source.url === 'https://example.com/shared')).toEqual([
      expect.objectContaining({ createdAt: '2026-01-02T00:00:00.000Z' }),
    ]);
    expect(sources.some((source) => source.url === 'https://example.com/only-source')).toBe(true);
    expect(countWhere(fixture, 'asset_source', 'asset_id', SOURCE)).toBe(0);
  });

  test('a project only the source is in moves with its data', async () => {
    await assign(fixture, PROJECT, SOURCE, 'source notes');
    await merge();
    expect(await fixture.db.projectAssets.get({ projectId: PROJECT, assetId: TARGET })).toMatchObject({
      notes: 'source notes',
      priority: 'high',
      intendedUse: 'x',
    });
    expect(countWhere(fixture, 'project_asset', 'asset_id', SOURCE)).toBe(0);
  });

  test('relations are re-pointed to the target', async () => {
    await relate(fixture, SOURCE, THIRD, 'uses');
    await relate(fixture, THIRD, SOURCE, 'part_of');
    await merge();
    expect(
      rows(fixture, 'select from_asset_id as f, to_asset_id as t, kind from asset_relation order by kind'),
    ).toEqual([
      { f: THIRD, t: TARGET, kind: 'part_of' },
      { f: TARGET, t: THIRD, kind: 'uses' },
    ]);
  });

  test('the source workflow moves when the target has none', async () => {
    const workflow = await addWorkflow(fixture, SOURCE);
    await merge();
    expect(rows(fixture, 'select id from asset_workflow where asset_id = ?', TARGET)).toEqual([{ id: workflow }]);
    expect(countWhere(fixture, 'asset_workflow_step', 'asset_workflow_id', workflow)).toBe(2);
  });

  test('the source workflow is dropped with its steps when the target has one', async () => {
    const dropped = await addWorkflow(fixture, SOURCE);
    const kept = await addWorkflow(fixture, TARGET);
    await merge();
    expect(rows(fixture, 'select id from asset_workflow where asset_id = ?', TARGET)).toEqual([{ id: kept }]);
    expect(countWhere(fixture, 'asset_workflow', 'id', dropped)).toBe(0);
    expect(countWhere(fixture, 'asset_workflow_step', 'asset_workflow_id', dropped)).toBe(0);
  });

  test('files in the file trash remembering the source remember the target', async () => {
    const remembered = await addFile(fixture, 'r.png', { assetId: SOURCE, role: 'concept' });
    await trashFile(fixture, remembered);
    await merge();
    expect(rows(fixture, 'select trashed_asset_id as t from file where id = ?', remembered)).toEqual([{ t: TARGET }]);
  });

  test('waiting download jobs targeting the source target the target, a running one is untouched', async () => {
    const queuedV1 = addDownloadJob(fixture, SOURCE, 'queued', 1);
    const waitingV2 = addDownloadJob(fixture, SOURCE, 'retry_wait', 2);
    const running = addDownloadJob(fixture, SOURCE, 'running', 1);
    const elsewhere = addDownloadJob(fixture, THIRD, 'queued', 2);
    await merge();
    expect(jobTarget(fixture, queuedV1)).toBe(TARGET);
    expect(jobTarget(fixture, waitingV2)).toBe(TARGET);
    expect(jobTarget(fixture, running)).toBe(SOURCE);
    expect(jobTarget(fixture, elsewhere)).toBe(THIRD);
    const payload = JSON.parse(
      (rows(fixture, 'select payload from job where id = ?', waitingV2)[0] as { payload: string }).payload,
    ) as Record<string, unknown>;
    expect(payload).toMatchObject({ v: 2, siteProfileId: expect.any(String), target: { role: 'reference' } });
  });

  test('failed and cancelled downloads of the source are retargeted without a new updated_at, others are untouched', async () => {
    const failed = addDownloadJob(fixture, SOURCE, 'failed', 1);
    const cancelled = addDownloadJob(fixture, SOURCE, 'cancelled', 2);
    const queued = addDownloadJob(fixture, SOURCE, 'queued', 1);
    const running = addDownloadJob(fixture, SOURCE, 'running', 1);
    const succeeded = addDownloadJob(fixture, SOURCE, 'succeeded', 1);
    await merge();
    for (const id of [failed, cancelled, queued]) expect(jobTarget(fixture, id)).toBe(TARGET);
    expect(jobTarget(fixture, running)).toBe(SOURCE);
    expect(jobTarget(fixture, succeeded)).toBe(SOURCE);
    const updatedAt = (id: string) =>
      (rows(fixture, 'select updated_at as u from job where id = ?', id)[0] as { u: string }).u;
    expect(updatedAt(failed)).toBe(TS);
    expect(updatedAt(cancelled)).toBe(TS);
    expect(updatedAt(queued)).toBe(NOW);
    expect(updatedAt(running)).toBe(TS);
  });

  test('search rows and the asset row of the source are deleted; the target is reindexed and updated', async () => {
    await tagAsset(fixture, SOURCE, 'obsidian');
    await expect(merge()).resolves.toBe('merged');
    expect(await fixture.db.assets.get(SOURCE)).toBeNull();
    expect(countWhere(fixture, 'asset_search_map', 'asset_id', SOURCE)).toBe(0);
    expect((rows(fixture, 'select rowid from asset_search') as unknown[]).length).toBe(2);
    await expect(searchIds(fixture, 'obsidian')).resolves.toEqual([TARGET]);
    expect((await fixture.db.assets.get(TARGET))?.updatedAt).toBe(NOW);
  });
});

describe('merge review focus', () => {
  test('Review Focus 2: relations between the two and a shared project', async () => {
    await relate(fixture, SOURCE, TARGET, 'uses');
    await relate(fixture, TARGET, SOURCE, 'variant_of');
    await relate(fixture, SOURCE, TARGET, 'derived_from');
    await assign(fixture, PROJECT, SOURCE, 'source notes');
    await assign(fixture, PROJECT, TARGET, 'target notes');
    const before = await fixture.db.projectAssets.get({ projectId: PROJECT, assetId: TARGET });
    await expect(merge()).resolves.toBe('merged');
    expect(
      rows(fixture, 'select * from asset_relation where from_asset_id = ? or to_asset_id = ?', SOURCE, SOURCE),
    ).toEqual([]);
    expect(rows(fixture, 'select * from asset_relation where from_asset_id = to_asset_id')).toEqual([]);
    await expect(fixture.db.projectAssets.get({ projectId: PROJECT, assetId: TARGET })).resolves.toEqual(before);
    expect(countWhere(fixture, 'project_asset', 'asset_id', SOURCE)).toBe(0);
  });

  test('a relation S → X where T → X of the same kind exists yields one row', async () => {
    await relate(fixture, SOURCE, THIRD, 'uses');
    await relate(fixture, TARGET, THIRD, 'uses');
    await relate(fixture, THIRD, SOURCE, 'part_of');
    await relate(fixture, THIRD, TARGET, 'part_of');
    await merge();
    expect(
      rows(fixture, 'select from_asset_id as f, to_asset_id as t, kind from asset_relation order by kind'),
    ).toEqual([
      { f: THIRD, t: TARGET, kind: 'part_of' },
      { f: TARGET, t: THIRD, kind: 'uses' },
    ]);
  });

  test('the target is found by a tag only the source carried; the source has no search rows', async () => {
    await tagAsset(fixture, SOURCE, 'malachite');
    await expect(searchIds(fixture, 'malachite')).resolves.toEqual([SOURCE]);
    await merge();
    await expect(searchIds(fixture, 'malachite')).resolves.toEqual([TARGET]);
    expect(countWhere(fixture, 'asset_search_map', 'asset_id', SOURCE)).toBe(0);
  });
});

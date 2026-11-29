import { afterEach, expect, it } from 'vitest';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createHarness, type Harness } from './analysis-harness.js';

let harness: Harness | undefined;
afterEach(async () => {
  await harness?.close();
  harness = undefined;
});
it('indexes new imports through the production job host, validates job/list contracts, pauses and resumes', async () => {
  harness = await createHarness({
    fingerprints: {
      fingerprint: async () => ({
        version: 1,
        width: 800,
        height: 600,
        phash: '0'.repeat(16),
        dhash: '0'.repeat(16),
        colorHistogram: 'ff' + '00'.repeat(63),
      }),
    },
  });
  const workspace = await harness.ok('workspace:create', {
    name: 'Duplicates',
    rootPath: join(harness.base, 'workspace'),
  });
  expect(workspace.name).toBe('Duplicates');
  await harness.importPng({ name: 'one.png', width: 80, height: 60, shade: 10 });
  await harness.importPng({ name: 'two.png', width: 40, height: 30, shade: 11 });
  const deadline = Date.now() + 10_000;
  while ((await harness.ok('duplicates:status', {})).pending && Date.now() < deadline) await delay(50);
  expect(await harness.ok('duplicates:status', {})).toMatchObject({ total: 2, indexed: 2, pending: 0 });
  const query = { offset: 0, limit: 25, mode: 'all' as const, sensitivity: 'strict' as const, includeIgnored: false };
  const groups = await harness.ok('duplicates:list', query);
  expect(await harness.call('duplicates:list', { ...query, limit: 5000 })).toMatchObject({
    ok: false,
    error: { code: 'invalid_request' },
  });
  expect(groups.total).toBe(1);
  expect(groups.items[0]?.count).toBe(2);
  const detail = await harness.ok('duplicates:group', { ...query, id: groups.items[0]!.id });
  await harness.ok('duplicates:dismiss', {
    referenceId: detail.reference!.id,
    fileId: detail.items[1]!.file.id,
    ignored: true,
  });
  expect((await harness.ok('duplicates:list', query)).total).toBe(0);
  expect((await harness.ok('duplicates:list', { ...query, includeIgnored: true })).total).toBe(1);
  await harness.ok('duplicates:setPaused', { paused: true });
  const beforeReset = await harness.ok('duplicates:status', {});
  expect(await harness.call('duplicates:reset', { clearDismissed: 'yes' })).toMatchObject({
    ok: false,
    error: { code: 'invalid_request' },
  });
  await harness.ok('duplicates:reset', { clearDismissed: false });
  expect(await harness.ok('duplicates:status', {})).toMatchObject({ indexed: 0, pending: 2, paused: false });
  expect((await harness.ok('duplicates:status', {})).revision).toBeGreaterThan(beforeReset.revision);
  const preserved = Date.now() + 10_000;
  while ((await harness.ok('duplicates:status', {})).pending && Date.now() < preserved) await delay(50);
  expect((await harness.ok('duplicates:list', query)).total).toBe(0);
  await harness.ok('duplicates:reset', { clearDismissed: true });
  const rescanned = Date.now() + 10_000;
  while ((await harness.ok('duplicates:status', {})).pending && Date.now() < rescanned) await delay(50);
  expect((await harness.ok('duplicates:list', query)).total).toBe(1);
  expect((await harness.ok('files:list', { scope: { kind: 'inbox' }, offset: 0, limit: 10 })).total).toBe(2);
  await harness.ok('jobs:list', { offset: 0, limit: 50 });
  await harness.ok('duplicates:setPaused', { paused: true });
  await harness.importPng({ name: 'three.png', width: 20, height: 15, shade: 12 });
  await delay(250);
  expect(await harness.ok('duplicates:status', {})).toMatchObject({ paused: true, pending: 1 });
  await harness.ok('duplicates:setPaused', { paused: false });
  const resumed = Date.now() + 10_000;
  while ((await harness.ok('duplicates:status', {})).pending && Date.now() < resumed) await delay(50);
  expect(await harness.ok('duplicates:status', {})).toMatchObject({ indexed: 3, pending: 0 });
  await harness.ok('files:trashMany', { fileIds: [detail.items[1]!.file.id] });
  expect(
    await harness.call('duplicates:dismiss', {
      referenceId: detail.reference!.id,
      fileId: detail.items[1]!.file.id,
      ignored: true,
    }),
  ).toMatchObject({ ok: false, error: { code: 'not_found' } });
}, 30_000);

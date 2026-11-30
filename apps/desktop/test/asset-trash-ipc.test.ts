import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { IpcChannel } from '@assetforge/contracts';
import type { WorkspaceManager, WorkspaceSession } from '@assetforge/core';
import { MIGRATIONS_FOLDER } from '@assetforge/persistence';
import { createWorkspaceManager } from '../src/main/composition.js';
import { createAssetTrashHandlers } from '../src/main/asset-trash-handlers.js';
import { dispatch, type IpcHandlers } from '../src/main/ipc.js';
import { createWorkspaceHandlers } from '../src/main/workspace-handlers.js';
import { idleJobHost, idleServices, noopHost } from './idle-job-host.js';

let base: string;
let manager: WorkspaceManager;
let handlers: IpcHandlers;

const uuid = '3f2b8c1e-5d4a-4b6e-8f10-1a2b3c4d5e6f';
const otherUuid = '7a1c2d3e-4f50-4a6b-9c7d-8e9f0a1b2c3d';

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'af-asset-trash-ipc-'));
  manager = createWorkspaceManager({
    userDataPath: join(base, 'userData'),
    migrationsFolder: MIGRATIONS_FOLDER,
    databaseWorkerUrl: new URL('../.test-build/database-worker.mjs', import.meta.url),
  });
  handlers = createWorkspaceHandlers(
    manager,
    {
      pickDirectory: async () => null,
      pickExportDirectory: async () => null,
      pickFiles: async () => [],
      confirmRemoveWorkspace: async () => 'cancel',
      confirmRemoveWithoutBackup: async () => false,
      confirmRemoveWorkflow: async () => false,
    },
    noopHost,
    idleJobHost,
    idleServices,
  );
});
afterEach(async () => {
  await manager.close();
  await rm(base, { recursive: true, force: true });
});

async function call(channel: IpcChannel, request: unknown) {
  return dispatch(handlers, channel, request);
}

async function ok<T = any>(channel: IpcChannel, request: unknown): Promise<T> {
  const result = await call(channel, request);
  if (!result.ok) throw new Error(`${channel} failed: ${result.error.code}`);
  return result.value as T;
}

async function errorCode(channel: IpcChannel, request: unknown): Promise<string | null> {
  const result = await call(channel, request);
  return result.ok ? null : result.error.code;
}

async function openWorkspace() {
  await ok('workspace:create', { name: 'Test', rootPath: join(base, 'workspace') });
}

async function newAsset(name: string): Promise<{ id: string }> {
  const types = await ok<{ id: string }[]>('assetTypes:list', {});
  return ok('assets:create', { name, typeId: types[0]!.id });
}

const channelRequests: Partial<Record<IpcChannel, unknown>> = {
  'assets:trash': { assetId: uuid },
  'assets:trashMany': { assetIds: [uuid] },
  'assets:restore': { assetId: uuid },
  'assets:purge': { assetId: uuid },
  'assets:listTrashed': { offset: 0, limit: 10 },
  'assets:getTrashed': { assetId: uuid },
  'assets:merge': { sourceId: uuid, targetId: otherUuid },
  'assets:findByName': { name: 'Pump' },
};

describe('asset trash IPC', () => {
  it('answers no_workspace_open for every new channel when nothing is open', async () => {
    for (const [channel, request] of Object.entries(channelRequests)) {
      expect(await errorCode(channel as IpcChannel, request), channel).toBe('no_workspace_open');
    }
  });

  it('answers invalid_request for a missing id', async () => {
    await openWorkspace();
    expect(await errorCode('assets:trash', {})).toBe('invalid_request');
    expect(await errorCode('assets:trashMany', {})).toBe('invalid_request');
    expect(await errorCode('assets:trashMany', { assetIds: [] })).toBe('invalid_request');
    expect(await errorCode('assets:restore', {})).toBe('invalid_request');
    expect(await errorCode('assets:purge', {})).toBe('invalid_request');
    expect(await errorCode('assets:merge', { sourceId: uuid })).toBe('invalid_request');
    expect(await errorCode('assets:merge', { targetId: uuid })).toBe('invalid_request');
    expect(await errorCode('assets:findByName', {})).toBe('invalid_request');
    expect(await errorCode('assets:listTrashed', {})).toBe('invalid_request');
    expect(await errorCode('assets:getTrashed', {})).toBe('invalid_request');
  });

  it('answers not_found for an unknown asset', async () => {
    await openWorkspace();
    expect(await errorCode('assets:trash', { assetId: uuid })).toBe('not_found');
    expect(await errorCode('assets:restore', { assetId: uuid })).toBe('not_found');
    expect(await errorCode('assets:getTrashed', { assetId: uuid })).toBe('not_found');
    expect(await errorCode('assets:purge', { assetId: uuid })).toBe('not_found');
  });

  it('refuses a live asset for restore and purge, and a merge into itself', async () => {
    await openWorkspace();
    const asset = await newAsset('Pump');
    expect(await errorCode('assets:restore', { assetId: asset.id })).toBe('invalid_operation');
    expect(await errorCode('assets:purge', { assetId: asset.id })).toBe('invalid_operation');
    expect(await errorCode('assets:merge', { sourceId: asset.id, targetId: asset.id })).toBe('invalid_operation');
  });

  it('answers no match for an empty name', async () => {
    await openWorkspace();
    expect(await ok('assets:findByName', { name: '   ' })).toEqual({ matches: [] });
  });
});

describe('asset trash IPC with the asset repository', () => {
  it('trashes, lists and restores an asset', async () => {
    await openWorkspace();
    const asset = await newAsset('Pump');

    expect(await ok('assets:trash', { assetId: asset.id })).toBeNull();
    const listed = await ok<{ items: { id: string }[]; total: number }>('assets:listTrashed', {
      offset: 0,
      limit: 10,
    });
    expect(listed.total).toBe(1);
    expect(listed.items.map((item) => item.id)).toEqual([asset.id]);
    expect(await ok('assets:getTrashed', { assetId: asset.id })).toEqual(listed.items[0]);
    expect(await errorCode('assets:get', { id: asset.id })).toBe('not_found');

    const restored = await ok<{ id: string; deletedAt: string | null }>('assets:restore', { assetId: asset.id });
    expect(restored).toMatchObject({ id: asset.id, deletedAt: null });
    expect((await ok('assets:listTrashed', { offset: 0, limit: 10 })).total).toBe(0);
    expect(await errorCode('assets:getTrashed', { assetId: asset.id })).toBe('not_found');
  });

  it('answers the counts of files and assets in the trash', async () => {
    await openWorkspace();
    expect(await ok('trash:summary', {})).toEqual({ count: 0, assetCount: 0, projectCount: 0 });
    const asset = await newAsset('Pump');
    await ok('assets:trash', { assetId: asset.id });
    expect(await ok('trash:summary', {})).toEqual({ count: 0, assetCount: 1, projectCount: 0 });
  });

  it('purges a trashed asset', async () => {
    await openWorkspace();
    const asset = await newAsset('Pump');
    await ok('assets:trash', { assetId: asset.id });
    expect(await ok('assets:purge', { assetId: asset.id })).toEqual({ purged: true, failed: 0, cancelled: false });
    expect(await errorCode('assets:restore', { assetId: asset.id })).toBe('not_found');
  });

  it('merges one asset into another and finds live assets by name', async () => {
    await openWorkspace();
    const source = await newAsset('Pump');
    const target = await newAsset('pump');
    expect((await ok('assets:findByName', { name: 'PUMP' })).matches).toHaveLength(2);
    expect(await ok('assets:merge', { sourceId: source.id, targetId: target.id })).toEqual({
      merged: true,
      moved: 0,
      failed: 0,
      cancelled: false,
    });
    expect(await ok('assets:findByName', { name: 'pump' })).toEqual({ matches: [{ id: target.id, name: 'pump' }] });
  });
});

describe('asset batch trash and operation progress', () => {
  it('trashes the live assets of a batch and reports a trashed and an unknown one by item', async () => {
    await openWorkspace();
    const first = await newAsset('One');
    const second = await newAsset('Two');
    await ok('assets:trash', { assetId: second.id });

    const result = await ok<{ items: { assetId: string; error: { code: string } | null }[] }>('assets:trashMany', {
      assetIds: [first.id, second.id, uuid],
    });

    expect(result.items.map((item) => [item.assetId, item.error?.code ?? null])).toEqual([
      [first.id, null],
      [second.id, 'invalid_operation'],
      [uuid, 'not_found'],
    ]);
    expect(await errorCode('assets:get', { id: first.id })).toBe('not_found');
  });

  it('answers nothing running and a cancel of nothing without a workspace', async () => {
    expect(await ok('assets:operationProgress', {})).toBeNull();
    expect(await ok('assets:cancelOperation', {})).toEqual({ cancelling: false });
  });

  it('reports and cancels a merge while it holds the queue, and starts the next one uncancelled', async () => {
    await openWorkspace();
    const source = await newAsset('Pump');
    const target = await newAsset('Pump copy');
    const paths = [join(base, 'a.png'), join(base, 'b.png')];
    for (const path of paths) await writeFile(path, path);
    await ok('files:import', { sourcePaths: paths, target: { assetId: source.id, role: 'reference' } });

    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    let reached: () => void = () => {};
    const stalled = new Promise<void>((resolve) => (reached = resolve));
    let first = true;
    const gated: WorkspaceManager = Object.create(manager, {
      exclusive: {
        value: <T>(run: (session: WorkspaceSession) => Promise<T>) =>
          manager.exclusive((session) => {
            const files = Object.create(session.database.files, {
              get: {
                value: async (id: string) => {
                  if (first) {
                    first = false;
                    reached();
                    await gate;
                  }
                  return session.database.files.get(id);
                },
              },
            });
            return run({ ...session, database: { ...session.database, files } } as WorkspaceSession);
          }),
      },
    });
    const idle = { cancel: async () => {}, cancelAll: async () => 0, changed: () => {}, wake: () => {} };
    const trash = createAssetTrashHandlers(gated, idle);

    const merging = trash['assets:merge']({ sourceId: source.id, targetId: target.id });
    await stalled;
    expect(await trash['assets:operationProgress']({})).toEqual({
      kind: 'merge',
      assetId: source.id,
      done: 0,
      total: 2,
      cancelling: false,
    });
    expect(await trash['assets:cancelOperation']({})).toEqual({ cancelling: true });
    release();

    expect(await merging).toEqual({ merged: false, moved: 1, failed: 0, cancelled: true });
    expect(await trash['assets:operationProgress']({})).toBeNull();
    expect(await trash['assets:cancelOperation']({})).toEqual({ cancelling: false });

    expect(await trash['assets:merge']({ sourceId: source.id, targetId: target.id })).toEqual({
      merged: true,
      moved: 1,
      failed: 0,
      cancelled: false,
    });
  });

  it('cancels a purge while it holds the queue: the asset stays in the trash', async () => {
    await openWorkspace();
    const asset = await newAsset('Pump');
    const paths = [join(base, 'c.png'), join(base, 'd.png')];
    for (const path of paths) await writeFile(path, path);
    await ok('files:import', { sourcePaths: paths, target: { assetId: asset.id, role: 'reference' } });
    await ok('assets:trash', { assetId: asset.id });

    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    let reached: () => void = () => {};
    const stalled = new Promise<void>((resolve) => (reached = resolve));
    const gated: WorkspaceManager = Object.create(manager, {
      exclusive: {
        value: <T>(run: (session: WorkspaceSession) => Promise<T>) =>
          manager.exclusive((session) => {
            const files = Object.create(session.database.files, {
              listIdsOfAsset: {
                value: async (id: string) => {
                  reached();
                  await gate;
                  return session.database.files.listIdsOfAsset(id);
                },
              },
            });
            return run({ ...session, database: { ...session.database, files } } as WorkspaceSession);
          }),
      },
    });
    const idle = { cancel: async () => {}, cancelAll: async () => 0, changed: () => {}, wake: () => {} };
    const trash = createAssetTrashHandlers(gated, idle);

    const purging = trash['assets:purge']({ assetId: asset.id });
    await stalled;
    expect(await trash['assets:operationProgress']({})).toMatchObject({ kind: 'purge', assetId: asset.id });
    expect(await trash['assets:cancelOperation']({})).toEqual({ cancelling: true });
    release();

    expect(await purging).toEqual({ purged: false, failed: 0, cancelled: true });
    expect(await trash['assets:operationProgress']({})).toBeNull();
    const listed = await ok<{ items: { id: string }[] }>('assets:listTrashed', { offset: 0, limit: 10 });
    expect(listed.items.map((item) => item.id)).toEqual([asset.id]);
  });
});

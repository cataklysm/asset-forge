import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { IpcChannel } from '@assetforge/contracts';
import type { WorkspaceManager } from '@assetforge/core';
import { MIGRATIONS_FOLDER } from '@assetforge/persistence';
import { createWorkspaceManager } from '../src/main/composition.js';
import { dispatch, type IpcHandlers } from '../src/main/ipc.js';
import { createWorkspaceHandlers } from '../src/main/workspace-handlers.js';
import { idleJobHost, idleServices, noopHost } from './idle-job-host.js';

// The project trash channels through the real dispatcher and a real workspace.

let base: string;
let manager: WorkspaceManager;
let handlers: IpcHandlers;

const uuid = '3f2b8c1e-5d4a-4b6e-8f10-1a2b3c4d5e6f';
const IN_TRASH = 'The project is in the trash';
const NOT_IN_TRASH = 'The project is not in the trash';

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'af-project-trash-ipc-'));
  manager = createWorkspaceManager({ userDataPath: join(base, 'userData'), migrationsFolder: MIGRATIONS_FOLDER });
  handlers = createWorkspaceHandlers(
    manager,
    {
      pickDirectory: async () => null,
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

/** Dispatches a channel and answers the raw result. */
const call = (channel: IpcChannel, request: unknown) => dispatch(handlers, channel, request);

/** Dispatches a channel that must succeed. */
async function ok<T = any>(channel: IpcChannel, request: unknown): Promise<T> {
  const result = await call(channel, request);
  if (!result.ok) throw new Error(`${channel} failed: ${result.error.code}`);
  return result.value as T;
}

/** Dispatches a channel that must fail and answers its code and message. */
async function failure(channel: IpcChannel, request: unknown): Promise<{ code: string; message: string } | null> {
  const result = await call(channel, request);
  return result.ok ? null : { code: result.error.code, message: result.error.message };
}

/** Opens a workspace with one project. */
async function openWithProject(): Promise<{ id: string }> {
  await ok('workspace:create', { name: 'Test', rootPath: join(base, 'workspace') });
  return ok('projects:create', { name: 'Game' });
}

describe('project trash IPC', () => {
  it('answers no_workspace_open for every channel when nothing is open', async () => {
    const requests: [IpcChannel, unknown][] = [
      ['projects:trash', { projectId: uuid }],
      ['projects:restore', { projectId: uuid }],
      ['projects:purge', { projectId: uuid }],
      ['projects:listTrashed', { offset: 0, limit: 10 }],
    ];
    for (const [channel, request] of requests) {
      expect((await failure(channel, request))?.code, channel).toBe('no_workspace_open');
    }
  });

  it('answers invalid_request for a missing id', async () => {
    await openWithProject();
    expect((await failure('projects:trash', {}))?.code).toBe('invalid_request');
    expect((await failure('projects:restore', {}))?.code).toBe('invalid_request');
    expect((await failure('projects:purge', {}))?.code).toBe('invalid_request');
    expect((await failure('projects:listTrashed', {}))?.code).toBe('invalid_request');
  });

  it('answers not_found for an unknown project', async () => {
    await openWithProject();
    expect((await failure('projects:trash', { projectId: uuid }))?.code).toBe('not_found');
    expect((await failure('projects:restore', { projectId: uuid }))?.code).toBe('not_found');
    expect((await failure('projects:purge', { projectId: uuid }))?.code).toBe('not_found');
  });

  it('refuses a live project for restore and purge with the fixed message', async () => {
    const project = await openWithProject();
    const request = { projectId: project.id };
    expect(await failure('projects:restore', request)).toEqual({ code: 'invalid_operation', message: NOT_IN_TRASH });
    expect(await failure('projects:purge', request)).toEqual({ code: 'invalid_operation', message: NOT_IN_TRASH });
  });

  it('trashes, hides, lists and restores a project', async () => {
    const project = await openWithProject();
    const request = { projectId: project.id };
    expect(await ok('projects:trash', request)).toBeNull();
    expect(await failure('projects:trash', request)).toEqual({ code: 'invalid_operation', message: IN_TRASH });
    expect(await failure('projects:get', { id: project.id })).toMatchObject({ code: 'not_found' });
    expect(await failure('projects:update', { id: project.id, patch: { name: 'X' } })).toEqual({
      code: 'invalid_operation',
      message: IN_TRASH,
    });
    expect((await ok('projects:list', { offset: 0, limit: 10 })).total).toBe(0);
    expect(await ok('trash:summary', {})).toEqual({ count: 0, assetCount: 0, projectCount: 1 });
    const listed = await ok('projects:listTrashed', { offset: 0, limit: 10 });
    expect(listed.items).toMatchObject([{ id: project.id, name: 'Game', assetCount: 0 }]);

    expect(await ok('projects:restore', request)).toMatchObject({ id: project.id, deletedAt: null });
    expect((await ok('projects:listTrashed', { offset: 0, limit: 10 })).total).toBe(0);
  });

  it('purges a trashed project and counts it in trash:empty', async () => {
    const project = await openWithProject();
    const other = await ok('projects:create', { name: 'Demo' });
    await ok('projects:trash', { projectId: project.id });
    expect(await ok('projects:purge', { projectId: project.id })).toBeNull();
    expect(await failure('projects:get', { id: project.id })).toMatchObject({ code: 'not_found' });
    await ok('projects:trash', { projectId: other.id });
    expect(await ok('trash:empty', {})).toEqual({ purged: 1, failed: 0 });
    expect(await ok('trash:summary', {})).toEqual({ count: 0, assetCount: 0, projectCount: 0 });
  });
});

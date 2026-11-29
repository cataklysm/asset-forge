import { expect, it, vi } from 'vitest';
import type { WorkspaceManager, WorkspaceSession } from '@assetforge/core';
import { createDuplicateHandlers } from '../src/main/duplicate-handlers';
import type { JobHost } from '../src/main/job-host';

function fixture(paused = false) {
  const order: string[] = [];
  const reset = vi.fn(async (_clearDismissed: boolean) => {
    order.push('reset');
  });
  const setPaused = vi.fn(async (value: boolean) => {
    order.push(`paused:${value}`);
  });
  const session = {
    database: {
      duplicates: { stats: async () => ({ paused }), setPaused, reset },
      jobs: {
        listByStatus: async (status: string) =>
          status === 'running'
            ? [
                { id: 'scanner', type: 'image.fingerprint' },
                { id: 'other-cpu-job', type: 'file.extract' },
              ]
            : [],
      },
    },
  } as unknown as WorkspaceSession;
  const exclusive = vi.fn(<T>(work: (session: WorkspaceSession) => Promise<T>) => work(session));
  const manager = { exclusive } as unknown as WorkspaceManager;
  const cancel = vi.fn(async (id: string) => {
    order.push(`cancel:${id}`);
  });
  const jobs = {
    cancel,
    changed: () => order.push('changed'),
    wake: () => order.push('wake'),
  } as unknown as JobHost;
  return { handlers: createDuplicateHandlers(manager, jobs), exclusive, reset, setPaused, cancel, order };
}

it('pauses and aborts only fingerprint work before resetting in the workspace queue', async () => {
  const { handlers, exclusive, reset, cancel, order } = fixture();
  expect(await handlers['duplicates:reset']({ clearDismissed: true })).toEqual({});
  expect(exclusive).toHaveBeenCalledTimes(1);
  expect(cancel).toHaveBeenCalledExactlyOnceWith('scanner');
  expect(reset).toHaveBeenCalledExactlyOnceWith(true);
  expect(order).toEqual(['paused:true', 'cancel:scanner', 'reset', 'changed', 'wake']);
});

it.each([false, true])('restores the previous pause state %s if a reset fails', async (paused) => {
  const { handlers, reset, setPaused } = fixture(paused);
  reset.mockRejectedValueOnce(new Error('Database unavailable'));
  await expect(handlers['duplicates:reset']({ clearDismissed: false })).rejects.toThrow('Database unavailable');
  expect(setPaused).toHaveBeenLastCalledWith(paused);
});

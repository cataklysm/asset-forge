import { ipcContract } from '@assetforge/contracts';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { AssetForgeApi } from '../src/preload/api';
import { KNOWN_CHANNELS } from '../src/preload/channels.js';

const bridge = vi.hoisted(() => ({
  exposed: new Map<string, unknown>(),
  invoke: vi.fn(async (channel: string) => ({ ok: true, value: channel })),
  pathForFile: vi.fn((file: { diskPath?: string }) => file.diskPath ?? ''),
}));

vi.mock('electron', () => ({
  contextBridge: { exposeInMainWorld: (key: string, value: unknown) => bridge.exposed.set(key, value) },
  ipcRenderer: { invoke: bridge.invoke },
  webUtils: { getPathForFile: bridge.pathForFile },
}));

let api: AssetForgeApi;

beforeAll(async () => {
  await import('../src/preload/index.js');
  api = bridge.exposed.get('assetForge') as AssetForgeApi;
});

describe('preload channel allowlist', () => {
  it('resolves native dropped files without exposing file-system operations', () => {
    const paths = (api as AssetForgeApi & { getDroppedPaths(files: unknown[]): string[] }).getDroppedPaths;
    expect(typeof paths).toBe('function');
    expect(paths([{ diskPath: 'C:\\input\\a.png' }, { diskPath: 'C:\\input\\b.zip' }])).toEqual([
      'C:\\input\\a.png',
      'C:\\input\\b.zip',
    ]);
    expect(() => paths([{}])).toThrow('Only files from your computer can be imported');
    expect(() => paths(Array(1001).fill({ diskPath: 'C:\\input\\a.png' }))).toThrow('At most 1000 files at once');
    expect(Object.keys(api).sort()).toEqual(['getDroppedPaths', 'invoke']);
  });
  it('lists exactly the channels of the contract', () => {
    expect(Object.keys(KNOWN_CHANNELS).sort()).toEqual(Object.keys(ipcContract).sort());
  });

  it('forwards a channel of the contract to the main process', async () => {
    expect(await api.invoke('workspace:list', {})).toEqual({ ok: true, value: 'workspace:list' });
    expect(bridge.invoke).toHaveBeenCalledWith('workspace:list', {});
  });

  it.each([
    'captions:get',
    'captions:save',
    'captions:saveDescribed',
    'captions:acceptProposal',
    'captions:discardProposal',
    'captions:preview',
    'captions:enqueue',
  ] as const)('forwards the caption channel %s', async (channel) => {
    bridge.invoke.mockClear();
    const invoke = api.invoke as (channel: string, request: unknown) => Promise<unknown>;
    expect(await invoke(channel, {})).toEqual({ ok: true, value: channel });
    expect(bridge.invoke).toHaveBeenCalledWith(channel, {});
  });

  it.each(['fs:readAnything', 'toString', '__proto__', ''])(
    'answers %j as an unknown channel without sending it',
    async (channel) => {
      bridge.invoke.mockClear();
      const invoke = api.invoke as (channel: string, request: unknown) => Promise<unknown>;
      expect(await invoke(channel, {})).toEqual({
        ok: false,
        error: { code: 'unknown_channel', message: 'Unknown IPC channel' },
      });
      expect(bridge.invoke).not.toHaveBeenCalled();
    },
  );
});

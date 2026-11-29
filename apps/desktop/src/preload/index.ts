import { contextBridge, ipcRenderer, webUtils } from 'electron';
import { LOCAL_IMPORT_SOURCES_MAX } from '@assetforge/contracts/import-limits';
import type { AssetForgeApi } from './api';
import { isKnownChannel } from './channels';

// Sandboxed preload: only `electron` may be required at runtime. Requests are
// validated in main (`dispatch`), never here; the preload only refuses a channel
// the contract does not know, with the same answer main would give.

/** The answer for a channel outside the contract, equal to the one of `dispatch` in main. */
const UNKNOWN_CHANNEL = { ok: false, error: { code: 'unknown_channel', message: 'Unknown IPC channel' } } as const;

/** The bridge exposed to the renderer: one generic invoke over the channels of the contract. */
const api: AssetForgeApi = {
  getDroppedPaths(files) {
    if (!Array.isArray(files) || files.length > LOCAL_IMPORT_SOURCES_MAX)
      throw new Error(`At most ${LOCAL_IMPORT_SOURCES_MAX} files at once`);
    return files.map((file) => {
      let path: string;
      try {
        path = webUtils.getPathForFile(file);
      } catch {
        throw new Error('Only files from your computer can be imported');
      }
      if (path === '') throw new Error('Only files from your computer can be imported');
      return path;
    });
  },
  invoke: (channel, request) =>
    isKnownChannel(channel) ? ipcRenderer.invoke(channel, request) : Promise.resolve(UNKNOWN_CHANNEL),
};

contextBridge.exposeInMainWorld('assetForge', api);

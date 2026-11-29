import type { IpcHandlers } from './ipc.js';

// Kept free of Electron imports. The channels of the asset trash and the asset merge; the use cases replace these
// placeholders.

/** The channels of the asset trash, the asset merge and the same-name lookup. */
export type AssetTrashHandlers = Pick<
  IpcHandlers,
  'assets:trash' | 'assets:restore' | 'assets:purge' | 'assets:listTrashed' | 'assets:merge' | 'assets:findByName'
>;

/**
 * Rejects like an unexpected failure; the renderer sees `internal_error`.
 *
 * @returns never; the promise rejects
 */
function notImplemented(): Promise<never> {
  return Promise.reject(new Error('not implemented'));
}

/**
 * Builds the asset trash channels.
 *
 * @returns one handler per channel
 */
export function createAssetTrashHandlers(): AssetTrashHandlers {
  return {
    'assets:trash': notImplemented,
    'assets:restore': notImplemented,
    'assets:purge': notImplemented,
    'assets:listTrashed': notImplemented,
    'assets:merge': notImplemented,
    'assets:findByName': notImplemented,
  };
}

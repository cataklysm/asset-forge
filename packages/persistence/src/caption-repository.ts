import { CAPTION_NOT_SUPPORTED_MESSAGE } from '@assetforge/contracts';
import { InvalidOperationError, type CaptionRepository } from '@assetforge/core';
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';

// The captions and caption proposals of the files. A stub so far: reads answer nothing, writes are refused.

/**
 * The caption repository on the workspace database.
 *
 * @param _database the workspace database
 * @returns the repository
 */
export function createCaptionRepository(_database: BetterSQLite3Database): CaptionRepository {
  return {
    get: async () => ({ caption: null, proposal: null }),
    saveManual: refuse,
    saveAi: refuse,
    applyJobResult: refuse,
    acceptProposal: refuse,
    discardProposal: refuse,
  };
}

/**
 * Refuses a write the stub does not support.
 *
 * @returns never
 * @throws InvalidOperationError with `CAPTION_NOT_SUPPORTED_MESSAGE`
 */
async function refuse(): Promise<never> {
  throw new InvalidOperationError(CAPTION_NOT_SUPPORTED_MESSAGE);
}

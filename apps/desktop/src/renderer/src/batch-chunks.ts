import { MAX_BATCH_IDS } from '@assetforge/contracts';

// A selection holds any number of items, while a batch channel takes at most `MAX_BATCH_IDS` ids: the renderer
// splits a batch into requests of that size and sends them one after the other, so the workspace queue serves other
// requests in between.

/** Tooltip of a batch action whose channel cannot take the whole selection. */
export const BATCH_LIMIT_TITLE = `At most ${MAX_BATCH_IDS} files at a time`;

/**
 * Splits items into consecutive chunks.
 *
 * @param items the items
 * @param size the most items per chunk
 * @returns the chunks in order; [] for no items
 */
export function chunksOf<T>(items: readonly T[], size: number = MAX_BATCH_IDS): T[][] {
  const chunks: T[][] = [];
  for (let start = 0; start < items.length; start += size) chunks.push(items.slice(start, start + size));
  return chunks;
}

/**
 * Sends one request per chunk of `items`, one after the other, and joins their answers in order. A failed request
 * rejects; the chunks before it stay applied.
 *
 * @param items the items of the batch
 * @param send sends one chunk and answers its per-item results
 * @returns the results of all chunks in item order
 */
export async function inChunks<T, R>(items: readonly T[], send: (chunk: T[]) => Promise<readonly R[]>): Promise<R[]> {
  const results: R[] = [];
  for (const chunk of chunksOf(items)) results.push(...(await send(chunk)));
  return results;
}

import { parentPort, workerData } from 'node:worker_threads';
import Database from 'better-sqlite3';
import { DuplicateSearch } from './duplicate-search.js';
import { DuplicateQuerySchema } from '@assetforge/contracts';

const port = parentPort;
if (!port) throw new Error('Duplicate search requires a worker');
const sqlite = new Database(workerData.databaseFilePath, { readonly: true, fileMustExist: true });
const search = new DuplicateSearch(sqlite);
port.on('message', (input: { id: number; kind: string; query: { id?: string } }) => {
  const parsed = DuplicateQuerySchema.safeParse(input.query);
  if (!parsed.success || !Number.isInteger(input.id)) return;
  const { id, kind } = input;
  const query = parsed.data;
  try {
    const result = kind === 'search' ? search.search(query) : search.group({ ...query, id: input.query.id ?? '' });
    port.postMessage({ id, result });
  } catch {
    port.postMessage({ id, error: true });
  }
});

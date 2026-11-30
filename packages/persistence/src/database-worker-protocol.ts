import type { ErrorCode } from '@assetforge/contracts';
import type { DatabaseOperation, DatabaseOperations } from './database-operations.js';

/** The workspace path is captured by persistence, never supplied in renderer requests. */
export interface DatabaseWorkerOptions {
  databaseFilePath: string;
  mode: 'reader' | 'writer';
}

/** One typed operation, correlated with its response. */
export type DatabaseWorkerRequest = {
  [Operation in DatabaseOperation]: {
    id: number;
    operation: Operation;
    parameters: Parameters<DatabaseOperations[Operation]>;
  };
}[DatabaseOperation];

/** A worker response carries safe application errors only; native diagnostics stay behind the boundary. */
export type DatabaseWorkerResponse =
  { id: number; ok: true; result: unknown } | { id: number; ok: false; code: ErrorCode; message: string };

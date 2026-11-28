import Database from 'better-sqlite3';
import { parentPort, workerData } from 'node:worker_threads';
const sqlite = new Database(workerData.path, { fileMustExist: true });
sqlite.exec('BEGIN IMMEDIATE');
parentPort.once('message', () => {
  sqlite.exec('ROLLBACK');
  sqlite.close();
  parentPort.close();
});
parentPort.postMessage('locked');

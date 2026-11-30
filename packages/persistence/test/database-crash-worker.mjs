import { parentPort, workerData } from 'node:worker_threads';
import Database from 'better-sqlite3';

const database = new Database(workerData.databaseFilePath);
parentPort.on('message', () => {
  database.exec("BEGIN IMMEDIATE; UPDATE file SET status='failed', error='uncommitted worker write'");
  process.exit(9);
});

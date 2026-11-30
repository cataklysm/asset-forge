import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { expect, it } from 'vitest';
import { MIGRATIONS_FOLDER, openWorkspaceDatabase } from '../src/index.js';
import { migrationsUpTo } from './migrations-folder.js';

it('preserves legacy tombstones and persists exact cleanup paths across reopen', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'af-purge-path-migration-'));
  const path = join(dir, 'workspace.sqlite');
  const id = '00000000-0000-4000-8000-000000000001';
  const stamp = '2026-11-30T00:00:00.000Z';
  try {
    const before = await openWorkspaceDatabase(path, await migrationsUpTo(join(dir, 'old'), 30));
    await before.close();
    const raw = new Database(path);
    try {
      raw.prepare('insert into file_purge(file_id,purged_at) values(?,?)').run(id, stamp);
    } finally {
      raw.close();
    }
    const upgraded = await openWorkspaceDatabase(path, MIGRATIONS_FOLDER);
    try {
      expect(await upgraded.files.listPurgedIds()).toEqual([id]);
      expect(await upgraded.files.listPurgePaths()).toEqual([]);
    } finally {
      await upgraded.close();
    }
    const write = new Database(path);
    try {
      expect(write.prepare('select * from file_purge').all()).toEqual([
        { file_id: id, purged_at: stamp, relative_path: null },
      ]);
      write.prepare('update file_purge set relative_path=? where file_id=?').run(`assets/owner/${id}_image.png`, id);
    } finally {
      write.close();
    }
    const reopened = await openWorkspaceDatabase(path, MIGRATIONS_FOLDER);
    try {
      expect(await reopened.files.listPurgePaths()).toEqual([
        { fileId: id, relativePath: `assets/owner/${id}_image.png` },
      ]);
      await reopened.files.forgetPurge(id);
      expect(await reopened.files.listPurgedIds()).toEqual([]);
    } finally {
      await reopened.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

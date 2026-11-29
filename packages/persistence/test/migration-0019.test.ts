import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { MIGRATIONS_FOLDER, openWorkspaceDatabase } from '../src/index.js';

const TS = '2026-11-28T12:00:00.000Z';
const ID = '00000000-0000-4000-8000-000000000001';
let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'af-migration19-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

test('backs up an existing workspace before adding crawl storage and preserves its queued jobs', async () => {
  const folder = join(dir, 'legacy-migrations');
  await mkdir(join(folder, 'meta'), { recursive: true });
  const journal = JSON.parse(await readFile(join(MIGRATIONS_FOLDER, 'meta', '_journal.json'), 'utf8')) as {
    entries: { idx: number; tag: string }[];
  };
  journal.entries = journal.entries.filter((entry) => entry.idx < 19);
  for (const entry of journal.entries) {
    await copyFile(join(MIGRATIONS_FOLDER, `${entry.tag}.sql`), join(folder, `${entry.tag}.sql`));
  }
  await writeFile(join(folder, 'meta', '_journal.json'), JSON.stringify(journal));
  const path = join(dir, 'workspace.db');
  const old = await openWorkspaceDatabase(path, folder);
  await old.close();
  let before;
  const legacy = new Database(path);
  try {
    // Seed the historical schema directly; the current writer also knows newer columns.
    legacy
      .prepare(
        "insert into job(id,type,resource_class,status,provider_id,payload,created_at,updated_at) values(?,'file.download','io','queued','example.com','{\"version\":1}',?,?)",
      )
      .run(ID, TS, TS);
    before = legacy.prepare('select * from job where id=?').get(ID) as Record<string, unknown>;
  } finally {
    legacy.close();
  }
  const upgraded = await openWorkspaceDatabase(path, MIGRATIONS_FOLDER);
  try {
    expect(await upgraded.jobs.get(ID)).toMatchObject({
      id: ID,
      type: 'file.download',
      status: 'queued',
      payload: { version: 1 },
    });
    expect(await upgraded.siteCrawls.list({ limit: 20, offset: 0 })).toEqual({ items: [], total: 0 });
  } finally {
    await upgraded.close();
  }
  const backups = (await readdir(dir)).filter((name) => name.startsWith('workspace.db.backup-'));
  expect(backups).toHaveLength(1);
  const backup = new Database(join(dir, backups[0]!), { readonly: true });
  try {
    expect(backup.pragma('integrity_check', { simple: true })).toBe('ok');
    expect(backup.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'site_crawl'").all()).toEqual(
      [],
    );
    expect(backup.prepare('SELECT id, type, status FROM job').all()).toEqual([
      { id: ID, type: 'file.download', status: 'queued' },
    ]);
  } finally {
    backup.close();
  }
  const sqlite = new Database(path);
  try {
    expect(sqlite.prepare('select * from job where id=?').get(ID)).toMatchObject(before);
    const columns = sqlite.pragma('table_info(site_crawl)') as { name: string }[];
    expect(columns.map((column) => column.name)).toEqual(
      expect.arrayContaining(['id', 'profile_id', 'progress', 'checkpoint', 'result']),
    );
    expect(sqlite.pragma('foreign_key_check')).toEqual([]);
    expect(sqlite.pragma('foreign_key_list(site_crawl)')).toEqual([]);
  } finally {
    sqlite.close();
  }
});

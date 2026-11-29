import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import Database from 'better-sqlite3';
import { expect, it } from 'vitest';
import { openWorkspaceDatabase, MIGRATIONS_FOLDER } from '../src/index.js';
import { migrationsUpTo } from './migrations-folder.js';

it('upgrades existing jobs, recovers gallery lineage and leaves unrelated jobs separate across reopen', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'af-operation-migration-'));
  const path = join(dir, 'workspace.sqlite');
  const stamp = '2026-11-29T12:00:00.000Z';
  try {
    const before = await openWorkspaceDatabase(path, await migrationsUpTo(join(dir, 'old'), 28));
    await before.close();
    const raw = new Database(path);
    try {
      const insert = raw.prepare(
        "insert into job(id,type,resource_class,status,payload,created_at,updated_at) values(?,?,'io','succeeded','{}',?,?)",
      );
      for (const [id, type] of [
        ['crawl', 'site.crawl'],
        ['download', 'file.download'],
        ['legacy', 'file.download'],
      ])
        insert.run(id, type, stamp, stamp);
      raw
        .prepare(
          "insert into site_crawl(id,profile_id,profile,gallery_url,progress,created_at,updated_at) values('crawl','profile','{}','https://example.com','{}',?,?)",
        )
        .run(stamp, stamp);
      raw
        .prepare(
          "insert into site_crawl_download(crawl_id,url,job_id,status) values('crawl','https://example.com/a.jpg','download','succeeded')",
        )
        .run();
    } finally {
      raw.close();
    }
    for (let attempt = 0; attempt < 2; attempt++) {
      const db = await openWorkspaceDatabase(path, MIGRATIONS_FOLDER);
      try {
        const groups = await db.jobs.operations({ limit: 20, offset: 0 });
        expect(groups.total).toBe(2);
        expect(groups.items.find((group) => group.id === 'crawl')).toMatchObject({
          name: 'Website import',
          total: 2,
          succeeded: 2,
        });
        expect(
          (await db.jobs.list({ limit: 20, offset: 0, operationId: 'crawl' })).items.map((row) => row.id).sort(),
        ).toEqual(['crawl', 'download']);
        expect(groups.items.find((group) => group.id === 'legacy')?.total).toBe(1);
      } finally {
        await db.close();
      }
    }
  } finally {
    expect(dirname(dir)).toBe(resolve(tmpdir()));
    await rm(dir, { recursive: true, force: true });
  }
});

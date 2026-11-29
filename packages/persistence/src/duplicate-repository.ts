import type Database from 'better-sqlite3';
import type { DuplicateRepository } from '@assetforge/core';
import { ImageFingerprintSchema } from '@assetforge/contracts';
import { DuplicateReader } from './duplicate-reader.js';
import { LIVE_DUPLICATE_FILES } from './duplicate-search.js';

const LIVE = `select distinct f.sha256 from file f left join asset a on a.id=f.asset_id where ${LIVE_DUPLICATE_FILES} and f.kind='image'`;
/** Wires short indexed writes on main and expensive catalog matching in a read-only worker. */
export function createDuplicateRepository(sqlite: Database.Database, path: string, url?: URL): DuplicateRepository {
  const reader = new DuplicateReader(path, url);
  return {
    async prepare() {
      return sqlite
        .prepare(
          `insert or ignore into image_fingerprint(sha256,version,state) select sha256,1,'pending' from (${LIVE}) live where not exists(select 1 from image_fingerprint p where p.sha256=live.sha256 and p.version=1) limit 500`,
        )
        .run().changes;
    },
    async pending() {
      return sqlite
        .prepare(
          `select f.sha256,min(f.relative_path) relativePath from image_fingerprint p join file f on f.sha256=p.sha256 left join asset a on a.id=f.asset_id where p.version=1 and p.state='pending' and f.kind='image' and ${LIVE_DUPLICATE_FILES} group by f.sha256 limit 16`,
        )
        .all() as { sha256: string; relativePath: string }[];
    },
    async put(sha256, fingerprint) {
      const value = fingerprint === null ? null : ImageFingerprintSchema.parse(fingerprint);
      sqlite
        .prepare(
          `update image_fingerprint set state=?,width=?,height=?,phash=?,dhash=?,color_histogram=? where sha256=? and version=1`,
        )
        .run(
          value ? 'ready' : 'unavailable',
          value?.width ?? null,
          value?.height ?? null,
          value?.phash ?? null,
          value?.dhash ?? null,
          value?.colorHistogram ?? null,
          sha256,
        );
    },
    async stats() {
      const counts = sqlite
        .prepare(
          `select count(*) total,coalesce(sum(p.state='ready'),0) [indexed],coalesce(sum(p.state='unavailable'),0) unavailable from (${LIVE}) live left join image_fingerprint p on p.sha256=live.sha256 and p.version=1`,
        )
        .get() as { total: number; indexed: number; unavailable: number };
      const control = sqlite.prepare('select paused,revision from duplicate_control where id=1').get() as {
        paused: number;
        revision: number;
      };
      return {
        ...counts,
        pending: counts.total - counts.indexed - counts.unavailable,
        paused: !!control.paused,
        revision: control.revision,
      };
    },
    async setPaused(paused) {
      sqlite.prepare('update duplicate_control set paused=? where id=1').run(paused ? 1 : 0);
    },
    async retryUnavailable() {
      sqlite.prepare("update image_fingerprint set state='pending' where version=1 and state='unavailable'").run();
    },
    async ignore(left, right, ignored) {
      if (left === right) return;
      const [low, high] = [left, right].sort();
      if (ignored) sqlite.prepare('insert or ignore into duplicate_ignored(low,high) values (?,?)').run(low, high);
      else sqlite.prepare('delete from duplicate_ignored where low=? and high=?').run(low, high);
    },
    search: (query) => reader.search(query),
    group: (query) => reader.group(query),
    dispose: () => reader.close(),
  };
}

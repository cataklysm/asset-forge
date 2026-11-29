import type Database from 'better-sqlite3';
import type { DuplicateRepository } from '@assetforge/core';
import {
  ImageFingerprintSchema,
  type ImageFingerprint,
  type DuplicateQuery,
  type DuplicatePage,
  type DuplicateDetail,
} from '@assetforge/contracts';
import { DuplicateReader } from './duplicate-reader.js';
import { LIVE_DUPLICATE_FILES } from './duplicate-search.js';

const LIVE = `select distinct f.sha256 from file f left join asset a on a.id=f.asset_id where ${LIVE_DUPLICATE_FILES} and f.kind='image'`;
/** @param sqlite main connection @param path database path @param url read worker entry @returns durable index and matching repository */
export function createDuplicateRepository(sqlite: Database.Database, path: string, url?: URL): DuplicateRepository {
  return new SqliteDuplicates(sqlite, new DuplicateReader(path, url));
}
/** Short main-thread index writes with a separate worker for expensive searches. */
class SqliteDuplicates implements DuplicateRepository {
  constructor(
    private readonly sqlite: Database.Database,
    private readonly reader: DuplicateReader,
  ) {}
  async prepare() {
    return this.sqlite
      .prepare(
        `insert or ignore into image_fingerprint(sha256,version,state) select sha256,1,'pending' from (${LIVE}) live where not exists(select 1 from image_fingerprint p where p.sha256=live.sha256 and p.version=1) limit 500`,
      )
      .run().changes;
  }
  async pending() {
    return this.sqlite
      .prepare(
        `select f.sha256,min(f.relative_path) relativePath from image_fingerprint p join file f on f.sha256=p.sha256 left join asset a on a.id=f.asset_id where p.version=1 and p.state='pending' and f.kind='image' and ${LIVE_DUPLICATE_FILES} group by f.sha256 limit 16`,
      )
      .all() as { sha256: string; relativePath: string }[];
  }
  async put(sha256: string, fingerprint: ImageFingerprint | null) {
    const value = fingerprint === null ? null : ImageFingerprintSchema.parse(fingerprint);
    this.sqlite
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
  }
  async stats() {
    const counts = this.sqlite
      .prepare(
        `select count(*) total,coalesce(sum(p.state='ready'),0) [indexed],coalesce(sum(p.state='unavailable'),0) unavailable from (${LIVE}) live left join image_fingerprint p on p.sha256=live.sha256 and p.version=1`,
      )
      .get() as { total: number; indexed: number; unavailable: number };
    const control = this.sqlite.prepare('select paused,revision from duplicate_control where id=1').get() as {
      paused: number;
      revision: number;
    };
    return {
      ...counts,
      pending: counts.total - counts.indexed - counts.unavailable,
      paused: !!control.paused,
      revision: control.revision,
    };
  }
  async setPaused(paused: boolean) {
    this.sqlite.prepare('update duplicate_control set paused=? where id=1').run(paused ? 1 : 0);
  }
  async retryUnavailable() {
    this.sqlite.prepare("update image_fingerprint set state='pending' where version=1 and state='unavailable'").run();
  }
  /** Rebuilds only derived scan data in one transaction, invalidating the read worker even for an empty index. */
  async reset(clearDismissed: boolean): Promise<void> {
    this.sqlite.transaction(() => {
      this.sqlite.prepare('delete from image_fingerprint').run();
      if (clearDismissed) this.sqlite.prepare('delete from duplicate_ignored').run();
      this.sqlite.prepare('update duplicate_control set paused=0,revision=revision+1 where id=1').run();
    })();
  }
  async ignore(left: string, right: string, ignored: boolean) {
    if (left === right) return;
    const [low, high] = [left, right].sort();
    if (ignored) this.sqlite.prepare('insert or ignore into duplicate_ignored(low,high) values (?,?)').run(low, high);
    else this.sqlite.prepare('delete from duplicate_ignored where low=? and high=?').run(low, high);
  }

  search(query: DuplicateQuery): Promise<DuplicatePage> {
    return this.reader.search(query);
  }
  group(query: DuplicateQuery & { id: string }): Promise<DuplicateDetail> {
    return this.reader.group(query);
  }
  dispose(): Promise<void> {
    return this.reader.close();
  }
}

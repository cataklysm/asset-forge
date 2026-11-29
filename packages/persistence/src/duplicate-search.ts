import {
  buildDuplicateGroups,
  fingerprintDistance,
  type DuplicateCandidate,
  type DuplicateMatches,
} from '@assetforge/core';
import type { DuplicateDetail, DuplicateFile, DuplicatePage, DuplicateQuery } from '@assetforge/contracts';
import type Database from 'better-sqlite3';

/** Shared SQL predicate: complete live files in live assets, including the inbox. */
export const LIVE_DUPLICATE_FILES =
  "f.status='complete' and f.deleted_at is null and f.sha256 is not null and (f.asset_id is null or a.deleted_at is null)";
const CATALOG = `select f.id, f.sha256, f.original_name originalName, coalesce(f.size_bytes,0) sizeBytes,
  f.mime_type mimeType,f.asset_id assetId,a.name assetName,coalesce(p.width,f.width) width,coalesce(p.height,f.height) height,
  f.kind, p.phash,p.dhash,p.color_histogram colorHistogram
  from file f left join asset a on a.id=f.asset_id
  left join image_fingerprint p on p.sha256=f.sha256 and p.version=1 and p.state='ready'
  where ${LIVE_DUPLICATE_FILES}`;

/** One worker-local catalog cache, invalidated only by relevant catalog changes. */
export class DuplicateSearch {
  private revision = -1;
  private rows: DuplicateCandidate[] = [];
  private ignored: string[][] = [];
  private ignoredByContent = new Map<string, string[]>();
  private cache = new Map<string, DuplicateMatches[]>();
  constructor(private readonly sqlite: Database.Database) {}
  private groups(query: DuplicateQuery): DuplicateMatches[] {
    const revision = (
      this.sqlite.prepare('select revision from duplicate_control where id=1').get() as { revision: number }
    ).revision;
    if (revision !== this.revision) {
      this.rows = (this.sqlite.prepare(CATALOG).all() as Omit<DuplicateCandidate, 'thumbnail'>[]).map((row) => ({
        ...row,
        thumbnail: row.kind === 'image' || row.kind === 'video',
      }));
      this.ignored = (
        this.sqlite.prepare('select low,high from duplicate_ignored').all() as { low: string; high: string }[]
      ).map((row) => [row.low, row.high]);
      this.ignoredByContent.clear();
      for (const pair of this.ignored)
        for (const [left, right] of [
          [pair[0]!, pair[1]!],
          [pair[1]!, pair[0]!],
        ]) {
          const targets = this.ignoredByContent.get(left!) ?? [];
          targets.push(right!);
          this.ignoredByContent.set(left!, targets);
        }
      this.revision = revision;
      this.cache.clear();
    }
    const key = `${query.mode}:${query.sensitivity}:${query.includeIgnored}`;
    let groups = this.cache.get(key);
    if (!groups) {
      groups = buildDuplicateGroups(this.rows, { ...query, assetId: null, ignored: this.ignored });
      if (this.cache.size >= 4) this.cache.delete(this.cache.keys().next().value!);
      this.cache.set(key, groups);
    }
    return query.assetId
      ? groups.filter((group) => group.files.some((file) => file.assetId === query.assetId))
      : groups;
  }
  /** Returns just one bounded page, never the complete catalog over IPC. */
  search(query: DuplicateQuery): DuplicatePage {
    const groups = this.groups(query);
    return {
      total: groups.length,
      items: groups.slice(query.offset, query.offset + query.limit).map((group) => ({
        id: group.id,
        kind: group.kind,
        count: group.files.length,
        reference: publicFile(group.files[0]!),
        preview: group.files.slice(1, 4).map(publicFile),
      })),
    };
  }
  /** Details are paginated independently of the group list. */
  group(query: DuplicateQuery & { id: string }): DuplicateDetail {
    const group = this.groups(query).find((group) => group.id === query.id);
    const reference = group?.files[0];
    const locations = new Map(group?.files.map((file) => [file.sha256, file]) ?? []);
    return {
      total: group?.files.length ?? 0,
      reference: reference ? publicFile(reference) : null,
      items:
        group?.files.slice(query.offset, query.offset + query.limit).map((file) => {
          const dismissed = (this.ignoredByContent.get(file.sha256) ?? [])
            .map((hash) => locations.get(hash))
            .find(Boolean);
          return {
            file: publicFile(file),
            distance: reference?.phash && file.phash ? fingerprintDistance(reference.phash, file.phash) : null,
            ignored: !!dismissed,
            ignoredReferenceId: dismissed?.id ?? null,
          };
        }) ?? [],
    };
  }
}
function publicFile({ phash: _p, dhash: _d, colorHistogram: _c, ...file }: DuplicateCandidate): DuplicateFile {
  return file;
}

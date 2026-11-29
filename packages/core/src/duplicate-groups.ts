import type { DuplicateFile, DuplicateQuery } from '@assetforge/contracts';
import { FingerprintIndex, fingerprintDistance } from './fingerprint-index.js';
export { fingerprintDistance } from './fingerprint-index.js';

/** Catalog row used only inside the search worker. */
export interface DuplicateCandidate extends DuplicateFile {
  phash: string | null;
  dhash: string | null;
  colorHistogram: string | null;
}
/** Group anchored at one reference; similarity never propagates through members. */
export interface DuplicateMatches {
  id: string;
  kind: 'exact' | 'visual';
  files: DuplicateCandidate[];
}
export type DuplicateOptions = Pick<DuplicateQuery, 'mode' | 'sensitivity' | 'assetId' | 'includeIgnored'> & {
  ignored: string[][];
};

/** Stable key for a decision about two contents, regardless of their location. */
export function duplicatePair(left: string, right: string): string {
  return [left, right].sort().join(':');
}

function colors(left: string, right: string): number {
  let difference = 0;
  for (let index = 0; index < 128; index += 2)
    difference += Math.abs(parseInt(left.slice(index, index + 2), 16) - parseInt(right.slice(index, index + 2), 16));
  return difference / 510;
}

function similar(left: DuplicateCandidate, right: DuplicateCandidate, options: DuplicateOptions): boolean {
  if (
    !left.dhash ||
    !right.dhash ||
    !left.colorHistogram ||
    !right.colorHistogram ||
    !left.width ||
    !right.width ||
    !left.height ||
    !right.height
  )
    return false;
  const limits = { strict: [12, 0.18, 0.03], balanced: [16, 0.25, 0.05], broad: [20, 0.35, 0.1] }[options.sensitivity]!;
  return (
    fingerprintDistance(left.dhash, right.dhash) <= limits[0]! &&
    colors(left.colorHistogram, right.colorHistogram) <= limits[1]! &&
    Math.abs(Math.log(left.width / left.height / (right.width / right.height))) <= limits[2]!
  );
}

/** Builds indexed reference groups, preserving all locations of every exact copy. Run in a worker for large catalogs. */
export function buildDuplicateGroups(rows: DuplicateCandidate[], options: DuplicateOptions): DuplicateMatches[] {
  const ignored = new Map<string, Set<string>>();
  for (const pair of options.ignored) {
    for (const [left, right] of [
      [pair[0]!, pair[1]!],
      [pair[1]!, pair[0]!],
    ]) {
      const values = ignored.get(left!) ?? new Set<string>();
      values.add(right!);
      ignored.set(left!, values);
    }
  }
  const copies = new Map<string, DuplicateCandidate[]>();
  for (const row of rows) {
    const bucket = copies.get(row.sha256) ?? [];
    bucket.push(row);
    copies.set(row.sha256, bucket);
  }
  const variants = [...copies.values()].sort(
    (left, right) => area(right[0]!) - area(left[0]!) || left[0]!.id.localeCompare(right[0]!.id),
  );
  const groups: DuplicateMatches[] = [];
  const radius = { strict: 6, balanced: 10, broad: 14 }[options.sensitivity];
  const references = new FingerprintIndex<DuplicateMatches>(radius);
  for (const files of variants) {
    const file = files[0]!;
    const matches =
      file.phash && options.mode !== 'exact'
        ? references
            .find(file.phash)
            .filter((group) => {
              const reference = group.files[0]!;
              return (
                (options.includeIgnored ||
                  !ignored.get(file.sha256) ||
                  !group.files.some((member) => ignored.get(file.sha256)!.has(member.sha256))) &&
                similar(reference, file, options)
              );
            })
            .sort(
              (left, right) =>
                fingerprintDistance(file.phash!, left.files[0]!.phash!) -
                fingerprintDistance(file.phash!, right.files[0]!.phash!),
            )
        : [];
    if (matches[0]) {
      matches[0].files.push(...files);
      matches[0].kind = 'visual';
    } else {
      const group: DuplicateMatches = { id: file.sha256, kind: 'exact', files: [...files] };
      groups.push(group);
      if (file.phash) references.add(file.phash, group);
    }
  }
  return groups.filter(
    (group) =>
      group.files.length > 1 &&
      (options.mode !== 'visual' || group.kind === 'visual') &&
      (!options.assetId || group.files.some((file) => file.assetId === options.assetId)),
  );
}
function area(file: DuplicateCandidate): number {
  return (file.width ?? 0) * (file.height ?? 0);
}

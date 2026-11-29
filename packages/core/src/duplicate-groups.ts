import type { DuplicateFile, DuplicateQuery } from '@assetforge/contracts';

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

/** Hamming distance of two 64-bit fingerprints. */
export function fingerprintDistance(left: string, right: string): number {
  let bits = BigInt(`0x${left}`) ^ BigInt(`0x${right}`);
  let distance = 0;
  while (bits) {
    bits &= bits - 1n;
    distance++;
  }
  return distance;
}

/** Stable key for a decision about two contents, regardless of their location. */
export function duplicatePair(left: string, right: string): string {
  return [left, right].sort().join(':');
}

interface Node {
  hash: string;
  groups: DuplicateMatches[];
  children: Map<number, Node>;
}
class References {
  private root: Node | undefined;
  add(group: DuplicateMatches): void {
    const hash = group.files[0]!.phash!;
    if (!this.root) {
      this.root = { hash, groups: [group], children: new Map() };
      return;
    }
    let node = this.root;
    for (;;) {
      const distance = fingerprintDistance(hash, node.hash);
      if (!distance) {
        node.groups.push(group);
        return;
      }
      const child = node.children.get(distance);
      if (child) node = child;
      else {
        node.children.set(distance, { hash, groups: [group], children: new Map() });
        return;
      }
    }
  }
  find(hash: string, radius: number): DuplicateMatches[] {
    const pending = this.root ? [this.root] : [];
    const result: DuplicateMatches[] = [];
    while (pending.length) {
      const node = pending.pop()!;
      const distance = fingerprintDistance(hash, node.hash);
      if (distance <= radius) result.push(...node.groups);
      for (const [edge, child] of node.children)
        if (edge >= distance - radius && edge <= distance + radius) pending.push(child);
    }
    return result;
  }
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
  const ignored = new Set(options.ignored.map((pair) => duplicatePair(pair[0]!, pair[1]!)));
  const copies = new Map<string, DuplicateCandidate[]>();
  for (const row of rows) {
    const bucket = copies.get(row.sha256) ?? [];
    bucket.push(row);
    copies.set(row.sha256, bucket);
  }
  const variants = [...copies.values()].sort(
    (left, right) => area(right[0]!) - area(left[0]!) || left[0]!.id.localeCompare(right[0]!.id),
  );
  const references = new References();
  const groups: DuplicateMatches[] = [];
  const radius = { strict: 6, balanced: 10, broad: 14 }[options.sensitivity];
  for (const files of variants) {
    const file = files[0]!;
    const matches =
      file.phash && options.mode !== 'exact'
        ? references
            .find(file.phash, radius)
            .filter((group) => {
              const reference = group.files[0]!;
              return (
                (options.includeIgnored || !ignored.has(duplicatePair(file.sha256, reference.sha256))) &&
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
      if (file.phash) references.add(group);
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

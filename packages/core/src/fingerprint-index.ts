/** Two unsigned 32-bit halves of a 64-bit image hash. */
type HashBits = readonly [number, number];

/** @param hash a 16-digit hexadecimal hash @returns its two machine-word halves */
function bitsOf(hash: string): HashBits {
  return [parseInt(hash.slice(0, 8), 16), parseInt(hash.slice(8), 16)];
}
/** @param bits one 32-bit word @returns its number of set bits */
function population(bits: number): number {
  bits -= (bits >>> 1) & 0x55555555;
  bits = (bits & 0x33333333) + ((bits >>> 2) & 0x33333333);
  return (((bits + (bits >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}
/** @param left one hash @param right another hash @returns Hamming distance without BigInt allocations */
function bitDistance(left: HashBits, right: HashBits): number {
  return population(left[0] ^ right[0]) + population(left[1] ^ right[1]);
}
/** @param left a hexadecimal hash @param right another hash @returns Hamming distance from 0 through 64 */
export function fingerprintDistance(left: string, right: string): number {
  return bitDistance(bitsOf(left), bitsOf(right));
}

/** Stored comparison anchors sharing an identical pHash. */
interface HashEntry<Value> {
  bits: HashBits;
  values: Value[];
}

/**
 * Multi-index hashing: radius+1 disjoint substrings guarantee that at least one substring of any in-radius match
 * is unchanged. Candidate verification uses the complete 64-bit hash, so indexing adds no missed matches.
 */
export class FingerprintIndex<Value> {
  private readonly entries = new Map<string, HashEntry<Value>>();
  private readonly buckets = new Map<string, Set<HashEntry<Value>>>();
  constructor(private readonly radius: number) {}
  /** @param hash the anchor signature @param value the reference group stored at it */
  add(hash: string, value: Value): void {
    const present = this.entries.get(hash);
    if (present) {
      present.values.push(value);
      return;
    }
    const entry = { bits: bitsOf(hash), values: [value] };
    this.entries.set(hash, entry);
    for (const key of this.keys(hash)) {
      const bucket = this.buckets.get(key) ?? new Set();
      bucket.add(entry);
      this.buckets.set(key, bucket);
    }
  }
  /** @param hash the query signature @returns anchors within the exact requested Hamming radius */
  find(hash: string): Value[] {
    const candidates = new Set<HashEntry<Value>>();
    for (const key of this.keys(hash)) for (const entry of this.buckets.get(key) ?? []) candidates.add(entry);
    const bits = bitsOf(hash);
    const result: Value[] = [];
    for (const entry of candidates) if (bitDistance(bits, entry.bits) <= this.radius) result.push(...entry.values);
    return result;
  }
  /** @param hash one signature @returns position-prefixed substring bucket keys */
  private keys(hash: string): string[] {
    return Array.from(
      { length: this.radius + 1 },
      (_, index) =>
        `${index}:${hash.slice(Math.floor((index * 16) / (this.radius + 1)), Math.floor(((index + 1) * 16) / (this.radius + 1)))}`,
    );
  }
}

import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import { FingerprintIndex, fingerprintDistance } from '../src/fingerprint-index.js';

it('finds exactly the same candidates as exhaustive Hamming comparison, including bit and segment boundaries', () => {
  const hashes = Array.from({ length: 160 }, (_, index) =>
    createHash('sha256').update(String(index)).digest('hex').slice(0, 16),
  );
  hashes.push('0000000000000000', 'ffffffffffffffff', '8000000080000000');
  for (const radius of [6, 10, 14]) {
    const index = new FingerprintIndex<number>(radius);
    hashes.forEach((hash, position) => index.add(hash, position));
    const queries = hashes
      .slice(0, 30)
      .flatMap((hash) => [hash, (BigInt(`0x${hash}`) ^ ((1n << BigInt(radius)) - 1n)).toString(16).padStart(16, '0')]);
    for (const query of queries) {
      const wanted = hashes.flatMap((hash, position) =>
        (BigInt(`0x${hash}`) ^ BigInt(`0x${query}`)).toString(2).replaceAll('0', '').length <= radius ? [position] : [],
      );
      expect(index.find(query).sort((left, right) => left - right)).toEqual(wanted);
    }
  }
  expect(fingerprintDistance('0000000000000000', 'ffffffffffffffff')).toBe(64);
  expect(fingerprintDistance('0000000000000000', '8000000080000000')).toBe(2);
});

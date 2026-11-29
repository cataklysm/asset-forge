import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import { buildDuplicateGroups, type DuplicateCandidate } from '../src/index.js';

it('groups a 20,000-file catalog without comparing every pair', () => {
  const rows: DuplicateCandidate[] = [];
  for (let index = 0; index < 10000; index++) {
    const sha256 = createHash('sha256').update(String(index)).digest('hex');
    const file: DuplicateCandidate = {
      id: `${index}-a`,
      sha256,
      originalName: `${index}.png`,
      sizeBytes: 1000,
      mimeType: 'image/png',
      assetId: null,
      assetName: null,
      width: 800,
      height: 600,
      kind: 'image',
      thumbnail: true,
      phash: sha256.slice(0, 16),
      dhash: sha256.slice(0, 16),
      colorHistogram: 'ff' + '00'.repeat(63),
    };
    rows.push(file, { ...file, id: `${index}-b` });
  }
  const started = performance.now();
  const groups = buildDuplicateGroups(rows, { mode: 'all', sensitivity: 'strict', includeIgnored: false, ignored: [] });
  const elapsed = performance.now() - started;
  console.info(`20,000 files grouped in ${Math.round(elapsed)} ms`);
  expect(groups).toHaveLength(10000);
  expect(groups.every((group) => group.files.length === 2)).toBe(true);
  expect(elapsed).toBeLessThan(5000);
}, 30_000);

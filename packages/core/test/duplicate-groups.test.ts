import { expect, it } from 'vitest';
import * as core from '../src/index.js';

const first = 'a'.repeat(64);
const second = 'b'.repeat(64);
const third = 'c'.repeat(64);
const red = 'ff' + '00'.repeat(63);

function row(id: string, sha256: string, phash: string | null, overrides: Record<string, unknown> = {}) {
  return {
    id,
    sha256,
    originalName: `${id}.png`,
    sizeBytes: 100,
    mimeType: 'image/png',
    assetId: null,
    assetName: null,
    width: 1000,
    height: 750,
    kind: 'image',
    thumbnail: true,
    phash,
    dhash: phash,
    colorHistogram: red,
    ...overrides,
  };
}

function group(rows: ReturnType<typeof row>[], options: Record<string, unknown> = {}) {
  const make = (
    core as unknown as {
      buildDuplicateGroups?: (input: unknown[], options: unknown) => { id: string; files: typeof rows; kind: string }[];
    }
  ).buildDuplicateGroups;
  expect(typeof make).toBe('function');
  return make!(rows, { mode: 'all', sensitivity: 'strict', ignored: [], ...options });
}

it('groups exact copies even when neither has an image fingerprint', () => {
  const groups = group([row('1', first, null), row('2', first, null), row('3', second, null)]);
  expect(groups).toHaveLength(1);
  expect(groups[0]?.kind).toBe('exact');
  expect(groups[0]?.files.map((file) => file.id)).toEqual(['1', '2']);
});

it('groups resized perceptual matches and retains every exact copy of each variant', () => {
  const groups = group([
    row('1', first, '0000000000000000'),
    row('2', first, '0000000000000000'),
    row('3', second, '0000000000000001', { width: 400, height: 300 }),
  ]);
  expect(groups).toHaveLength(1);
  expect(groups[0]?.kind).toBe('visual');
  expect(groups[0]?.files).toHaveLength(3);
});

it('rejects structural-hash collisions with different colors or aspect ratios', () => {
  expect(
    group([
      row('1', first, '0000000000000000'),
      row('2', second, '0000000000000000', { colorHistogram: '00'.repeat(63) + 'ff' }),
    ]),
  ).toEqual([]);
  expect(
    group([row('1', first, '0000000000000000'), row('2', second, '0000000000000000', { width: 750, height: 1000 })]),
  ).toEqual([]);
});

it('compares every visual member to the reference instead of merging similarity chains', () => {
  const rows = [
    row('1', first, '0000000000000000'),
    row('2', second, '000000000000003f'),
    row('3', third, '0000000000000fff'),
  ];
  const groups = group(rows);
  expect(groups[0]?.files.map((file) => file.id)).toEqual(['1', '2']);
  expect(groups[0]?.files.some((file) => file.id === '3')).toBe(false);
});

it('respects ignored unordered content pairs while retaining exact copies', () => {
  const rows = [
    row('1', first, '0000000000000000'),
    row('2', first, '0000000000000000'),
    row('3', second, '0000000000000001'),
  ];
  const groups = group(rows, { ignored: [[second, first]] });
  expect(groups).toHaveLength(1);
  expect(groups[0]?.files.map((file) => file.id)).toEqual(['1', '2']);
});

it('filters groups to an asset while keeping the other live locations visible', () => {
  const rows = [
    row('1', first, null, { assetId: 'oak' }),
    row('2', first, null, { assetId: 'rock' }),
    row('3', second, null, { assetId: 'rock' }),
    row('4', second, null),
  ];
  expect(group(rows, { assetId: 'oak' })).toHaveLength(1);
  expect(group(rows, { assetId: 'oak' })[0]?.files.map((file) => file.assetId)).toEqual(['oak', 'rock']);
});

it('keeps dismissed contents apart after a larger reference image is imported', () => {
  const rows = [
    row('1', third, '0000000000000000', { width: 2000, height: 1500 }),
    row('2', first, '0000000000000001'),
    row('3', second, '0000000000000002'),
  ];
  const groups = group(rows, { ignored: [[first, second]] });
  expect(
    groups.some(
      (group) =>
        group.files.some((file) => file.sha256 === first) && group.files.some((file) => file.sha256 === second),
    ),
  ).toBe(false);
});

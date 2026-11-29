import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, expect, it } from 'vitest';
import * as generation from '../src/generate.js';

interface Fingerprint {
  version: number;
  phash: string;
  dhash: string;
  colorHistogram: string;
  width: number;
  height: number;
}

let directory: string;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'af-fingerprint-'));
});
afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

async function fingerprint(path: string): Promise<Fingerprint | null> {
  const make = (generation as unknown as { fingerprintImage?: (path: string) => Promise<Fingerprint | null> })
    .fingerprintImage;
  expect(typeof make).toBe('function');
  return make!(path);
}

function pattern() {
  return sharp(
    Buffer.from(
      '<svg width="800" height="600"><rect width="800" height="600" fill="#416b88"/><circle cx="230" cy="250" r="170" fill="#dfa85d"/><rect x="490" y="90" width="170" height="430" fill="#253447"/><path d="M0 590L800 390L800 600Z" fill="#60a16f"/></svg>',
    ),
  );
}

function distance(left: string, right: string): number {
  return (BigInt(`0x${left}`) ^ BigInt(`0x${right}`)).toString(2).replaceAll('0', '').length;
}

it('finds the same picture at another resolution and JPEG quality', async () => {
  const original = join(directory, 'original.png');
  const variant = join(directory, 'variant.jpg');
  await pattern().png().toFile(original);
  await sharp(await readFile(original))
    .resize(240, 180)
    .jpeg({ quality: 75 })
    .toFile(variant);
  const first = await fingerprint(original);
  const second = await fingerprint(variant);
  expect(first).toMatchObject({ version: 1, width: 800, height: 600 });
  expect(second).toMatchObject({ width: 240, height: 180 });
  expect(first?.phash).toMatch(/^[a-f0-9]{16}$/);
  expect(first?.dhash).toMatch(/^[a-f0-9]{16}$/);
  expect(first?.colorHistogram).toMatch(/^[a-f0-9]{128}$/);
  expect(distance(first!.phash, second!.phash)).toBeLessThanOrEqual(6);
  expect(distance(first!.dhash, second!.dhash)).toBeLessThanOrEqual(12);
});

it('normalizes EXIF orientation before fingerprinting', async () => {
  const original = join(directory, 'oriented.jpg');
  const normalized = join(directory, 'normalized.png');
  await pattern().jpeg().withMetadata({ orientation: 6 }).toFile(original);
  await sharp(await readFile(original))
    .rotate()
    .png()
    .toFile(normalized);
  const first = await fingerprint(original);
  const second = await fingerprint(normalized);
  expect(first).toMatchObject({ width: 600, height: 800 });
  expect(first?.phash).toBe(second?.phash);
  expect(first?.dhash).toBe(second?.dhash);
});

it('retains color information for low-detail images with colliding structural hashes', async () => {
  const red = join(directory, 'red.png');
  const blue = join(directory, 'blue.png');
  await sharp({ create: { width: 40, height: 40, channels: 3, background: '#ff0000' } })
    .png()
    .toFile(red);
  await sharp({ create: { width: 80, height: 80, channels: 3, background: '#0000ff' } })
    .png()
    .toFile(blue);
  const first = await fingerprint(red);
  const second = await fingerprint(blue);
  expect(first?.phash).toBe(second?.phash);
  expect(first?.colorHistogram).not.toBe(second?.colorHistogram);
});

it('reports an unreadable source as unindexed instead of inventing a fingerprint', async () => {
  expect(await fingerprint(join(directory, 'missing.png'))).toBeNull();
  const corrupt = join(directory, 'broken.png');
  await writeFile(corrupt, 'not an image');
  expect(await fingerprint(corrupt)).toBeNull();
});

it('normalizes transparency on white before calculating image features', async () => {
  const transparent = join(directory, 'transparent.png');
  const flattened = join(directory, 'flattened.png');
  await sharp(Buffer.from('<svg width="100" height="100"><circle cx="45" cy="55" r="25" fill="#cc5533"/></svg>'))
    .png()
    .toFile(transparent);
  await sharp(await readFile(transparent))
    .flatten({ background: '#ffffff' })
    .png()
    .toFile(flattened);
  const first = await fingerprint(transparent);
  const second = await fingerprint(flattened);
  expect(first?.phash).toBe(second?.phash);
  expect(first?.dhash).toBe(second?.dhash);
  expect(first?.colorHistogram).toBe(second?.colorHistogram);
});

it('distinguishes a changed composition that reuses the same palette', async () => {
  const original = join(directory, 'composition.png');
  const changed = join(directory, 'changed.png');
  await pattern().png().toFile(original);
  await sharp(await readFile(original))
    .flop()
    .png()
    .toFile(changed);
  const first = await fingerprint(original);
  const second = await fingerprint(changed);
  expect(distance(first!.phash, second!.phash)).toBeGreaterThan(14);
});

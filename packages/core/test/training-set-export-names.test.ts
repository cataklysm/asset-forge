import { describe, expect, it } from 'vitest';
import {
  PARTIAL_SUFFIX,
  TEMPORARY_SUFFIX,
  exportExtensionOf,
  exportFolderBaseName,
  memberFileStem,
  withCollisionSuffix,
} from '../src/training-set-export-names.js';

const utf8 = (text: string): number => new TextEncoder().encode(text).length;

describe('training set export names', () => {
  it('names the folder after the set and the local time', () => {
    expect(exportFolderBaseName('My set', new Date(2026, 10, 29, 9, 5))).toBe('My_set 2026-11-29 0905');
  });

  it('keeps a long name of 4-byte characters within one path segment with the collision suffix', () => {
    const base = exportFolderBaseName('𠀀'.repeat(120), new Date(2026, 10, 29, 9, 5));
    expect(utf8(`${withCollisionSuffix(base, 99)}${PARTIAL_SUFFIX}`)).toBeLessThanOrEqual(255);
    expect(base.endsWith(' 2026-11-29 0905')).toBe(true);
  });

  it('adds the collision suffix from the second attempt on', () => {
    expect(withCollisionSuffix('x', 1)).toBe('x');
    expect(withCollisionSuffix('x', 3)).toBe('x (3)');
  });

  it('pads the member number to at least four digits', () => {
    expect(memberFileStem(7, 12)).toBe('0007');
    expect(memberFileStem(7, 12345)).toBe('00007');
  });

  it('maps the original types to an extension and everything else to null', () => {
    expect(exportExtensionOf('image/jpeg')).toBe('.jpg');
    expect(exportExtensionOf('image/png')).toBe('.png');
    expect(exportExtensionOf('image/webp')).toBe('.webp');
    for (const type of ['image/tiff', 'image/gif', 'image/avif']) expect(exportExtensionOf(type)).toBeNull();
  });

  it('names the temporary suffix', () => {
    expect(TEMPORARY_SUFFIX).toBe('.tmp');
  });
});

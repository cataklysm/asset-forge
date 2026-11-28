import { describe, expect, it } from 'vitest';
import { addsTo } from '../../src/renderer/src/components/file-browser-state.js';

// Which list a file added to an asset or the inbox belongs to.

describe('addsTo', () => {
  it('an asset list takes files added to its asset only', () => {
    expect(addsTo({ kind: 'asset', assetId: 'a' }, 'a', false)).toBe(true);
    expect(addsTo({ kind: 'asset', assetId: 'a' }, 'b', false)).toBe(false);
    expect(addsTo({ kind: 'asset', assetId: 'a' }, null, false)).toBe(false);
  });

  it('the inbox takes files added to the inbox only', () => {
    expect(addsTo({ kind: 'inbox' }, null, false)).toBe(true);
    expect(addsTo({ kind: 'inbox' }, 'a', false)).toBe(false);
  });

  it('the list of all files takes every added file', () => {
    expect(addsTo({ kind: 'all' }, null, false)).toBe(true);
    expect(addsTo({ kind: 'all' }, 'a', false)).toBe(true);
  });

  it('the cross-asset file view takes files added to an asset, never those added to the inbox', () => {
    expect(addsTo({ kind: 'all' }, 'a', true)).toBe(true);
    expect(addsTo({ kind: 'all' }, null, true)).toBe(false);
  });

  it('the trash takes nothing', () => {
    expect(addsTo({ kind: 'trash' }, null, false)).toBe(false);
    expect(addsTo({ kind: 'trash' }, 'a', false)).toBe(false);
  });
});

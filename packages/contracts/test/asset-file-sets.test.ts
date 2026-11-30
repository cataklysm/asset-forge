import { expect, it } from 'vitest';
import { ipcContract, MAX_BATCH_IDS } from '../src/index';

const id = '00000000-0000-4000-8000-000000000001';
it('trims set names and rejects empty, oversized or malformed requests', () => {
  expect(ipcContract['fileSets:create'].request.parse({ assetId: id, name: '  Shoot May  ' })).toEqual({
    assetId: id,
    name: 'Shoot May',
  });
  for (const name of ['', '   ', 'x'.repeat(121)])
    expect(ipcContract['fileSets:create'].request.safeParse({ assetId: id, name }).success).toBe(false);
  expect(ipcContract['fileSets:list'].request.safeParse({ assetId: '../escape' }).success).toBe(false);
  for (const fileIds of [[], [id, id], Array.from({ length: MAX_BATCH_IDS + 1 }, () => id)]) {
    expect(ipcContract['fileSets:addFiles'].request.safeParse({ setId: id, fileIds }).success).toBe(false);
  }
  expect(
    ipcContract['files:list'].request.safeParse({
      scope: { kind: 'asset', assetId: id },
      limit: 10,
      offset: 0,
      fileSetId: id,
    }).success,
  ).toBe(true);
});

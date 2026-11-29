import { describe, expect, test } from 'vitest';
import {
  AssetBatchResultSchema,
  AssetIdsSchema,
  AssetOperationProgressSchema,
  FileListFilterSchema,
  TrashedProjectSchema,
  ipcContract,
} from '../src/index';

const id = '3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e';
const other = '4f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e';

describe('project trash contracts', () => {
  test('a trashed project needs a deletion time and an asset count', () => {
    const project = { id, name: 'Game', status: 'active', deletedAt: '2026-11-29T10:00:00.000Z', assetCount: 2 };
    expect(TrashedProjectSchema.safeParse(project).success).toBe(true);
    expect(TrashedProjectSchema.safeParse({ ...project, deletedAt: null }).success).toBe(false);
  });

  test('the operation progress knows merge and purge only', () => {
    const progress = { kind: 'merge', assetId: id, done: 1, total: 3, cancelling: false };
    expect(AssetOperationProgressSchema.safeParse(progress).success).toBe(true);
    expect(AssetOperationProgressSchema.safeParse({ ...progress, kind: 'copy' }).success).toBe(false);
  });

  test('asset ids are distinct and between 1 and 1000', () => {
    expect(AssetIdsSchema.safeParse([id, other]).success).toBe(true);
    expect(AssetIdsSchema.safeParse([]).success).toBe(false);
    expect(AssetIdsSchema.safeParse([id, id]).success).toBe(false);
    expect(AssetBatchResultSchema.safeParse({ items: [{ assetId: id, error: null }] }).success).toBe(true);
  });

  test('the trashedAsset scope refuses an asset filter', () => {
    const scope = { kind: 'trashedAsset', assetId: id };
    expect(FileListFilterSchema.safeParse({ scope }).success).toBe(true);
    expect(FileListFilterSchema.safeParse({ scope, asset: {} }).success).toBe(false);
  });

  test('the new channels exist', () => {
    for (const channel of [
      'assets:trashMany',
      'assets:operationProgress',
      'assets:cancelOperation',
      'projects:trash',
      'projects:restore',
      'projects:purge',
      'projects:listTrashed',
    ]) {
      expect(Object.keys(ipcContract)).toContain(channel);
    }
  });
});

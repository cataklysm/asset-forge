import { expect, it, vi } from 'vitest';
import { fileMenuItems } from '../../src/renderer/src/file-actions';
import { fileRecord } from './fixtures';

const LABEL = 'Add to training set';
const labelsOf = (file: ReturnType<typeof fileRecord>, onAdd: (() => void) | undefined) =>
  fileMenuItems(file, { cover: null, ...(onAdd && { onAddToTrainingSet: onAdd }) }).map((item) => item.label);

it('offers Add to training set for a live raster image and runs the callback', () => {
  const onAdd = vi.fn();
  const items = fileMenuItems(fileRecord(), { cover: null, onAddToTrainingSet: onAdd });
  const item = items.find((entry) => entry.label === LABEL);
  expect(item).toBeTruthy();
  item!.onSelect();
  expect(onAdd).toHaveBeenCalled();
});

it('is absent without the host callback', () => {
  expect(labelsOf(fileRecord(), undefined)).not.toContain(LABEL);
});

it('is absent for a file that cannot carry a caption, a trashed file and a file of a trashed asset', () => {
  const onAdd = vi.fn();
  expect(labelsOf(fileRecord({ previewable: false }), onAdd)).not.toContain(LABEL);
  expect(labelsOf(fileRecord({ status: 'pending' }), onAdd)).not.toContain(LABEL);
  expect(labelsOf(fileRecord({ deletedAt: '2026-11-20T10:00:00.000Z' }), onAdd)).not.toContain(LABEL);
  expect(labelsOf(fileRecord({ assetTrashed: true }), onAdd)).not.toContain(LABEL);
});

import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { CountProgressView } from '../../src/renderer/src/components/CountProgressView';
import { isReadOnlyFile } from '../../src/renderer/src/read-only-file';
import { emptyTrashTitle } from '../../src/renderer/src/labels';
import { fileRecord } from './fixtures';

it('a file is read-only in the file trash or with a trashed asset', () => {
  expect(isReadOnlyFile(fileRecord())).toBe(false);
  expect(isReadOnlyFile(fileRecord({ deletedAt: '2026-11-29T10:00:00.000Z' }))).toBe(true);
  expect(isReadOnlyFile(fileRecord({ assetTrashed: true }))).toBe(true);
});

it('the count view shows the count and a bar from done over total', () => {
  render(<CountProgressView done={1} total={4} cancelling={false} onCancel={() => {}} />);
  expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('25');
});

it('the empty-trash question names every non-empty kind', () => {
  expect(emptyTrashTitle(3, 2, 1)).toBe('Delete 3 files, 2 assets and 1 project permanently?');
  expect(emptyTrashTitle(0, 0, 2)).toBe('Delete 2 projects permanently?');
  expect(emptyTrashTitle(0, 0)).toBe('Delete 0 files permanently?');
});

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { expect, it } from 'vitest';
import type { DuplicateFile } from '@assetforge/contracts';
import { DuplicatesScreen } from '../../src/renderer/src/screens/DuplicatesScreen';
import { deferred, fakeError, installFakeApi } from './fake-api';

const reference: DuplicateFile = {
  id: 'one',
  sha256: 'a'.repeat(64),
  originalName: 'Oak original.png',
  sizeBytes: 4000000,
  mimeType: 'image/png',
  width: 4000,
  height: 3000,
  assetId: 'oak',
  assetName: 'Oak',
  kind: 'image',
  thumbnail: true,
};
const variant: DuplicateFile = {
  ...reference,
  id: 'two',
  sha256: 'b'.repeat(64),
  originalName: 'Oak small.jpg',
  sizeBytes: 100000,
  width: 800,
  height: 600,
  mimeType: 'image/jpeg',
  assetId: 'other',
  assetName: 'Reference library',
};
function install() {
  return installFakeApi({
    'duplicates:status': () => ({ total: 2, indexed: 2, pending: 0, unavailable: 0, paused: false, revision: 1 }),
    'duplicates:list': () => ({
      total: 1,
      items: [{ id: reference.sha256, kind: 'visual', count: 2, reference, preview: [variant] }],
    }),
    'duplicates:group': () => ({
      total: 2,
      reference,
      items: [
        { file: reference, distance: 0, ignored: false, ignoredReferenceId: null },
        { file: variant, distance: 2, ignored: false, ignoredReferenceId: null },
      ],
    }),
    'duplicates:dismiss': () => ({}),
    'duplicates:setPaused': () => ({}),
    'files:trashMany': () => ({ items: [{ fileId: variant.id, file: null, error: null }] }),
  });
}

it('shows comparison metadata, requests bounded pages and starts with no deletion selected', async () => {
  const api = install();
  render(<DuplicatesScreen onOpenAsset={() => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Review Oak original.png' }));
  expect(await screen.findByText('4000 × 3000')).toBeTruthy();
  expect(screen.getByText('800 × 600')).toBeTruthy();
  expect(screen.getByText('Reference library')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Move selected to trash' }).hasAttribute('disabled')).toBe(true);
  expect(
    api.calls
      .filter((call) => call.channel === 'duplicates:list')
      .every((call) => (call.request as { limit: number }).limit <= 25),
  ).toBe(true);
  fireEvent.click(screen.getByRole('checkbox', { name: 'Select Oak small.jpg' }));
  fireEvent.click(screen.getByRole('button', { name: 'Move selected to trash' }));
  expect(api.calls.some((call) => call.channel === 'files:trashMany')).toBe(false);
  const dialog = screen.getByRole('dialog');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Move to trash' }));
  await waitFor(() => expect(api.calls.some((call) => call.channel === 'files:trashMany')).toBe(true));
});
it('dismisses only the selected content pair and offers persistent index pause', async () => {
  const api = install();
  render(<DuplicatesScreen onOpenAsset={() => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Review Oak original.png' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Not a duplicate' }));
  await waitFor(() =>
    expect(api.calls.find((call) => call.channel === 'duplicates:dismiss')?.request).toEqual({
      referenceId: 'one',
      fileId: 'two',
      ignored: true,
    }),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Pause indexing' }));
  await waitFor(() =>
    expect(api.calls.find((call) => call.channel === 'duplicates:setPaused')?.request).toEqual({ paused: true }),
  );
});

it('confirms a scan reset, preserves dismissed matches by default and clears the open comparison on success', async () => {
  const api = install();
  const pending = deferred<Record<string, never>>();
  api.set('duplicates:reset', () => pending.promise);
  render(<DuplicatesScreen onOpenAsset={() => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Review Oak original.png' }));
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Select Oak small.jpg' }));
  fireEvent.click(screen.getByRole('button', { name: 'Reset scan' }));
  const dialog = screen.getByRole('dialog', { name: 'Reset duplicate scan?' });
  expect(
    (within(dialog).getByRole('checkbox', { name: 'Also restore dismissed matches' }) as HTMLInputElement).checked,
  ).toBe(false);
  expect(api.calls.some((call) => call.channel === 'duplicates:reset')).toBe(false);
  const confirm = within(dialog).getByRole('button', { name: 'Reset and rescan' });
  fireEvent.click(confirm);
  fireEvent.click(confirm);
  await waitFor(() => expect(confirm.hasAttribute('disabled')).toBe(true));
  expect(api.calls.filter((call) => call.channel === 'duplicates:reset')).toEqual([
    { channel: 'duplicates:reset', request: { clearDismissed: false } },
  ]);
  pending.resolve({});
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(screen.getByText('Compare before you keep')).toBeTruthy();
});

it('can reset dismissed decisions too, and cancelling the dialog sends nothing', async () => {
  const api = install();
  api.set('duplicates:reset', () => ({}));
  render(<DuplicatesScreen onOpenAsset={() => {}} />);
  await screen.findByRole('button', { name: 'Review Oak original.png' });
  fireEvent.click(screen.getByRole('button', { name: 'Reset scan' }));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));
  expect(api.calls.some((call) => call.channel === 'duplicates:reset')).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'Reset scan' }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Also restore dismissed matches' }));
  fireEvent.click(screen.getByRole('button', { name: 'Reset and rescan' }));
  await waitFor(() =>
    expect(api.calls.find((call) => call.channel === 'duplicates:reset')?.request).toEqual({ clearDismissed: true }),
  );
});

it('reports a failed reset inside the dialog and keeps the comparison available', async () => {
  const api = install();
  api.set('duplicates:reset', () => {
    throw fakeError('storage_access_denied');
  });
  render(<DuplicatesScreen onOpenAsset={() => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Review Oak original.png' }));
  await screen.findByText('4000 × 3000');
  fireEvent.click(screen.getByRole('button', { name: 'Reset scan' }));
  fireEvent.click(screen.getByRole('button', { name: 'Reset and rescan' }));
  const dialog = screen.getByRole('dialog', { name: 'Reset duplicate scan?' });
  expect(await within(dialog).findByRole('alert')).toBeTruthy();
  expect(screen.getByText('4000 × 3000')).toBeTruthy();
  expect(within(dialog).getByRole('button', { name: 'Cancel' }).hasAttribute('disabled')).toBe(false);
});

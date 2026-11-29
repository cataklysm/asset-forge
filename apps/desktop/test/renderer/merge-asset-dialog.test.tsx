import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { MergeAssetDialog } from '../../src/renderer/src/components/MergeAssetDialog';
import { deferred, installFakeApi } from './fake-api';
import { assetSummary, nextId, pageOf } from './fixtures';

const SOURCE = nextId();
const TARGET = assetSummary({ name: 'Pine' });
type Handlers = Parameters<typeof installFakeApi>[0];

function setup(handlers: Handlers = {}) {
  const onMerged = vi.fn();
  const onClose = vi.fn();
  const api = installFakeApi({
    'assets:list': () => pageOf([TARGET]),
    'assets:merge': () => ({ merged: true, moved: 3, failed: 0, cancelled: false }),
    ...handlers,
  });
  render(<MergeAssetDialog sourceId={SOURCE} sourceName="Oak" fileCount={3} onMerged={onMerged} onClose={onClose} />);
  return { api, onMerged, onClose };
}

async function pick(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('combobox'));
  await user.click(await screen.findByRole('option', { name: /Pine/ }));
}

const mergeButton = () => screen.getByRole('button', { name: 'Merge' }) as HTMLButtonElement;

it('Merge stays disabled until a target is picked, then names the files that move', async () => {
  const user = userEvent.setup();
  setup();
  expect(mergeButton().disabled).toBe(true);
  await pick(user);
  expect(screen.getByText('3 files move to Pine')).toBeTruthy();
  expect(mergeButton().disabled).toBe(false);
});

it('the picker never offers the asset itself', async () => {
  const user = userEvent.setup();
  setup({ 'assets:list': () => pageOf([{ ...assetSummary({ name: 'Oak' }), id: SOURCE }, TARGET]) });
  await user.click(screen.getByRole('combobox'));
  await screen.findByRole('option', { name: /Pine/ });
  expect(screen.queryByRole('option', { name: /Oak/ })).toBeNull();
});

it('confirming merges and hands the target to onMerged', async () => {
  const user = userEvent.setup();
  const { api, onMerged } = setup();
  await pick(user);
  await user.click(mergeButton());
  await waitFor(() => expect(onMerged).toHaveBeenCalledWith(TARGET.id));
  expect(api.calls.filter((c) => c.channel === 'assets:merge')[0]?.request).toEqual({
    sourceId: SOURCE,
    targetId: TARGET.id,
  });
});

it('a partial result names the files left behind and stays open', async () => {
  const user = userEvent.setup();
  const { onMerged } = setup({ 'assets:merge': () => ({ merged: false, moved: 1, failed: 2, cancelled: false }) });
  await pick(user);
  await user.click(mergeButton());
  expect(await screen.findByText('2 files could not be moved')).toBeTruthy();
  expect(onMerged).not.toHaveBeenCalled();
  expect(screen.getByRole('dialog')).toBeTruthy();
});

it('a merge left unfinished without a failed file asks to run it again', async () => {
  const user = userEvent.setup();
  const { onMerged } = setup({ 'assets:merge': () => ({ merged: false, moved: 3, failed: 0, cancelled: false }) });
  await pick(user);
  await user.click(mergeButton());
  expect(await screen.findByText('Not finished. Run it again')).toBeTruthy();
  expect(screen.queryByText(/0 files/)).toBeNull();
  expect(onMerged).not.toHaveBeenCalled();
});

it('both buttons are busy while the merge runs', async () => {
  const user = userEvent.setup();
  const gate = deferred<{ merged: boolean; moved: number; failed: number; cancelled: boolean }>();
  setup({ 'assets:merge': () => gate.promise });
  await pick(user);
  await user.click(mergeButton());
  expect(mergeButton().disabled).toBe(true);
  const cancel = within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }) as HTMLButtonElement;
  expect(cancel.disabled).toBe(true);
  gate.resolve({ merged: true, moved: 3, failed: 0, cancelled: false });
});

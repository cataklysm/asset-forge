import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { AssetActions } from '../../src/renderer/src/components/AssetActions';
import { deferred, fakeError, installFakeApi } from './fake-api';
import { nextId } from './fixtures';

const ASSET_ID = nextId();

function renderActions(props: Partial<Parameters<typeof AssetActions>[0]> = {}) {
  const onGone = vi.fn();
  const onMerged = vi.fn();
  render(
    <AssetActions
      assetId={ASSET_ID}
      assetName="Oak"
      fileCount={3}
      disabled={false}
      onGone={onGone}
      onMerged={onMerged}
      {...props}
    />,
  );
  return { onGone, onMerged };
}

it('offers Merge into… and Delete, both disabled with the flag', () => {
  installFakeApi({});
  renderActions({ disabled: true });
  expect((screen.getByRole('button', { name: 'Merge into…' }) as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByRole('button', { name: 'Delete' }) as HTMLButtonElement).disabled).toBe(true);
});

it('Delete trashes once without a confirmation and then calls onGone', async () => {
  const user = userEvent.setup();
  const gate = deferred<null>();
  const api = installFakeApi({ 'assets:trash': () => gate.promise });
  const { onGone } = renderActions();
  await user.click(screen.getByRole('button', { name: 'Delete' }));
  await user.click(screen.getByRole('button', { name: 'Delete' }));
  expect(onGone).not.toHaveBeenCalled();
  gate.resolve(null);
  await waitFor(() => expect(onGone).toHaveBeenCalledTimes(1));
  expect(api.calls.filter((c) => c.channel === 'assets:trash')).toHaveLength(1);
});

it('a failed Delete shows its message and does not call onGone', async () => {
  const user = userEvent.setup();
  installFakeApi({
    'assets:trash': () => {
      throw fakeError('invalid_operation', 'The asset is busy');
    },
  });
  const { onGone } = renderActions();
  await user.click(screen.getByRole('button', { name: 'Delete' }));
  expect((await screen.findByRole('alert')).textContent).toBe('The asset is busy');
  expect(onGone).not.toHaveBeenCalled();
});

it('Merge into… opens the merge dialog', async () => {
  const user = userEvent.setup();
  installFakeApi({});
  renderActions();
  await user.click(screen.getByRole('button', { name: 'Merge into…' }));
  expect(await screen.findByRole('dialog')).toBeTruthy();
});

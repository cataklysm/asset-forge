import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { NewAssetDialog } from '../../src/renderer/src/components/NewAssetDialog';
import { SameNameHint } from '../../src/renderer/src/components/SameNameHint';
import { deferred, fakeError, installFakeApi } from './fake-api';
import { nextId } from './fixtures';

const HINT = 'An asset with this name already exists';
const MATCH = { id: nextId(), name: 'Oak' };

function findCalls(api: ReturnType<typeof installFakeApi>) {
  return api.calls.filter((c) => c.channel === 'assets:findByName').map((c) => c.request);
}

it('asks 250 ms after the last change and offers Open for the first match', async () => {
  const api = installFakeApi({
    'assets:findByName': () => ({ matches: [MATCH, { id: nextId(), name: 'oak' }] }),
  });
  const onOpen = vi.fn();
  const { rerender } = render(<SameNameHint name="" onOpen={onOpen} />);
  rerender(<SameNameHint name="Oa" onOpen={onOpen} />);
  rerender(<SameNameHint name=" Oak " onOpen={onOpen} />);
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 100));
  });
  expect(findCalls(api)).toEqual([]);
  expect(await screen.findByText(HINT)).toBeTruthy();
  expect(findCalls(api)).toEqual([{ name: 'Oak' }]);
  screen.getByRole('link', { name: 'Open' }).click();
  expect(onOpen).toHaveBeenCalledWith(MATCH.id);
});

it('shows nothing for no match, an empty name or a failed call', async () => {
  const api = installFakeApi({ 'assets:findByName': () => ({ matches: [] }) });
  const { rerender } = render(<SameNameHint name="Free" onOpen={() => {}} />);
  await waitFor(() => expect(findCalls(api)).toHaveLength(1));
  expect(screen.queryByText(HINT)).toBeNull();
  rerender(<SameNameHint name="   " onOpen={() => {}} />);
  expect(screen.queryByText(HINT)).toBeNull();
  api.set('assets:findByName', () => {
    throw fakeError('internal_error', 'broken');
  });
  rerender(<SameNameHint name="Broken" onOpen={() => {}} />);
  await waitFor(() => expect(findCalls(api)).toHaveLength(2));
  expect(screen.queryByText(HINT)).toBeNull();
});

it('ignores the answer of a superseded request', async () => {
  const slow = deferred<{ matches: { id: string; name: string }[] }>();
  installFakeApi({
    'assets:findByName': (request: { name: string }) => (request.name === 'Oak' ? slow.promise : { matches: [] }),
  });
  const { rerender } = render(<SameNameHint name="Oak" onOpen={() => {}} />);
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 350));
  });
  rerender(<SameNameHint name="Pine" onOpen={() => {}} />);
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 350));
  });
  slow.resolve({ matches: [MATCH] });
  await act(async () => {
    await Promise.resolve();
  });
  expect(screen.queryByText(HINT)).toBeNull();
});

it('the New asset dialog shows the hint, keeps Create enabled and Open closes it', async () => {
  const user = userEvent.setup();
  installFakeApi({ 'assets:findByName': () => ({ matches: [MATCH] }) });
  const onOpenExisting = vi.fn();
  const onClose = vi.fn();
  render(
    <NewAssetDialog
      open
      types={[{ id: nextId(), key: 'tree', name: 'Tree', sortOrder: 0, builtIn: true } as never]}
      typesError={null}
      onRetryTypes={() => {}}
      onClose={onClose}
      onCreated={() => {}}
      onOpenExisting={onOpenExisting}
    />,
  );
  await user.type(screen.getByRole('textbox', { name: 'Asset name' }), 'Oak');
  expect(await screen.findByText(HINT)).toBeTruthy();
  expect((screen.getByRole('button', { name: 'Create' }) as HTMLButtonElement).disabled).toBe(false);
  await user.click(screen.getByRole('link', { name: 'Open' }));
  expect(onOpenExisting).toHaveBeenCalledWith(MATCH.id);
  expect(onClose).toHaveBeenCalled();
});

it('asks with the excluded asset when excludeId is given', async () => {
  const api = installFakeApi({ 'assets:findByName': () => ({ matches: [] }) });
  const own = nextId();
  render(<SameNameHint name="Oak" excludeId={own} onOpen={() => {}} />);
  await waitFor(() => expect(findCalls(api)).toEqual([{ name: 'Oak', excludeId: own }]));
});

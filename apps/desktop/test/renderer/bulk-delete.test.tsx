import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { TrashedAssets } from '../../src/renderer/src/components/TrashedAssets';
import { TrashedProjects } from '../../src/renderer/src/components/TrashedProjects';
import { ToastProvider, useToast } from '../../src/renderer/src/toast-context';
import { trashAssets } from '../../src/renderer/src/asset-batch';
import { runFileBatchInSteps } from '../../src/renderer/src/trash-actions';
import { deferred, fakeError, installFakeApi } from './fake-api';
import { assetSummary, trashedAsset, fileRecord, projectSummary } from './fixtures';
import { trashedProject } from './trash-fixtures';

it('selects trashed assets across pages and confirms the whole selection once', async () => {
  const user = userEvent.setup();
  const items = Array.from({ length: 205 }, (_, i) => trashedAsset({ name: `Old asset ${i}` }));
  const api = installFakeApi({
    'assets:listTrashed': ({ offset, limit }) => ({ items: items.slice(offset, offset + limit), total: items.length }),
    'assets:purge': () => ({ purged: true, failed: 0, cancelled: false }),
  });
  render(<TrashedAssets reloadToken={0} onChanged={() => {}} onOpen={() => {}} />);
  await user.click(await screen.findByRole('button', { name: 'Select all' }));
  await screen.findByText('205 selected');
  await user.click(
    within(screen.getByRole('group', { name: 'Selected assets' })).getByRole('button', { name: 'Delete permanently' }),
  );
  expect(api.calls.filter((c) => c.channel === 'assets:purge')).toHaveLength(0);
  const dialog = await screen.findByRole('dialog');
  expect(within(dialog).getByText('Delete 205 assets permanently?')).toBeTruthy();
  await user.click(within(dialog).getByRole('button', { name: 'Delete permanently' }));
  await waitFor(() => expect(api.calls.filter((c) => c.channel === 'assets:purge')).toHaveLength(205));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});

it('keeps failed assets selected and names their failure after a bulk restore', async () => {
  const user = userEvent.setup();
  const items = [trashedAsset({ name: 'Oak' }), trashedAsset({ name: 'Pine' })];
  installFakeApi({
    'assets:listTrashed': () => ({ items, total: items.length }),
    'assets:restore': ({ assetId }) => {
      if (assetId === items[1]!.id) throw fakeError('storage_access_denied', 'Access denied');
      return {} as never;
    },
  });
  render(<TrashedAssets reloadToken={0} onChanged={() => {}} onOpen={() => {}} />);
  await user.click(await screen.findByRole('button', { name: 'Select all' }));
  await screen.findByText('2 selected');
  await user.click(
    within(screen.getByRole('group', { name: 'Selected assets' })).getByRole('button', { name: 'Restore' }),
  );
  await screen.findByText('1 restored, 1 failed');
  expect(screen.getByText('1 selected')).toBeTruthy();
  expect((screen.getByRole('checkbox', { name: 'Select Pine' }) as HTMLInputElement).checked).toBe(true);
  expect((screen.getByRole('checkbox', { name: 'Select Oak' }) as HTMLInputElement).checked).toBe(false);
});

it('keeps an asset selected when its individual Restore fails', async () => {
  const user = userEvent.setup();
  const asset = trashedAsset({ name: 'Locked oak' });
  installFakeApi({
    'assets:listTrashed': () => ({ items: [asset], total: 1 }),
    'assets:restore': () => {
      throw fakeError('storage_access_denied');
    },
  });
  render(<TrashedAssets reloadToken={0} onChanged={() => {}} onOpen={() => {}} />);
  const row = (await screen.findByText('Locked oak')).closest('tr')!;
  await user.click(within(row).getByRole('checkbox', { name: 'Select Locked oak' }));
  await user.click(within(row).getByRole('button', { name: 'Restore' }));
  await screen.findByRole('alert');
  expect(screen.getByText('1 selected')).toBeTruthy();
  expect((within(row).getByRole('checkbox') as HTMLInputElement).checked).toBe(true);
});

it('drops an individually restored project from the remaining batch selection', async () => {
  const user = userEvent.setup();
  const first = trashedProject({ name: 'First project' });
  const second = trashedProject({ name: 'Second project' });
  let items = [first, second];
  installFakeApi({
    'projects:listTrashed': () => ({ items, total: items.length }),
    'projects:restore': ({ projectId }) => {
      items = items.filter((item) => item.id !== projectId);
      return projectSummary({ id: projectId, name: first.name });
    },
  });
  render(<TrashedProjects reloadToken={0} onChanged={() => {}} />);
  await user.click(await screen.findByRole('button', { name: 'Select all' }));
  await screen.findByText('2 selected');
  const row = screen.getByText('First project').closest('tr')!;
  await user.click(within(row).getByRole('button', { name: 'Restore' }));
  await waitFor(() => expect(screen.queryByText('First project')).toBeNull());
  expect(screen.getByText('1 selected')).toBeTruthy();
});

it('cancels a project batch after the current request and leaves the remaining selection', async () => {
  const user = userEvent.setup();
  const gate = deferred<never>();
  const items = [trashedProject({ name: 'First' }), trashedProject({ name: 'Second' })];
  const api = installFakeApi({
    'projects:listTrashed': () => ({ items, total: items.length }),
    'projects:restore': () => gate.promise,
  });
  render(<TrashedProjects reloadToken={0} onChanged={() => {}} />);
  await user.click(await screen.findByRole('button', { name: 'Select all' }));
  await screen.findByText('2 selected');
  await user.click(
    within(screen.getByRole('group', { name: 'Selected projects' })).getByRole('button', { name: 'Restore' }),
  );
  await screen.findByRole('progressbar');
  await user.click(screen.getByRole('button', { name: 'Cancel' }));
  await act(async () => gate.resolve({} as never));
  await waitFor(() => expect(screen.queryByRole('progressbar')).toBeNull());
  expect(api.calls.filter((c) => c.channel === 'projects:restore')).toHaveLength(1);
  expect(screen.getByText('1 selected')).toBeTruthy();
});

it('retains completed asset chunks when a later request fails', async () => {
  const items = Array.from({ length: 120 }, () => assetSummary());
  let requests = 0;
  installFakeApi({
    'assets:trashMany': ({ assetIds }) => {
      if (++requests === 2) throw fakeError('no_workspace_open', 'Workspace closed');
      return { items: assetIds.map((assetId) => ({ assetId, error: null })) };
    },
  });
  const onStep = vi.fn();
  const outcome = await trashAssets(items, { onStep, isCancelled: () => false });
  expect(outcome.doneIds).toHaveLength(50);
  expect(outcome.stopped).toBe('Workspace closed');
  expect(requests).toBe(2);
  expect(onStep).toHaveBeenCalledTimes(1);
});

it('dismisses a toast without activating its navigation action', async () => {
  const user = userEvent.setup();
  const activate = vi.fn();
  function Show() {
    const toast = useToast();
    return (
      <button onClick={() => toast.show({ message: '120 assets moved to trash', onActivate: activate })}>Show</button>
    );
  }
  render(
    <ToastProvider>
      <Show />
    </ToastProvider>,
  );
  await user.click(screen.getByRole('button', { name: 'Show' }));
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss notification' }));
  expect(activate).not.toHaveBeenCalled();
});

it('keeps earlier file results after cancellation or a failed later request', async () => {
  const files = Array.from({ length: 120 }, () => fileRecord());
  let calls = 0;
  installFakeApi({
    'files:purgeMany': ({ fileIds }) => {
      if (++calls === 2) throw fakeError('no_workspace_open', 'Workspace closed');
      return { items: fileIds.map((fileId) => ({ fileId, file: null, error: null })) };
    },
  });
  const outcome = await runFileBatchInSteps('files:purgeMany', files, { onStep: () => {}, isCancelled: () => false });
  expect(outcome.doneIds).toHaveLength(50);
  expect(outcome.stopped).toBe('Workspace closed');
  calls = 0;
  let cancelled = false;
  const stopped = await runFileBatchInSteps('files:purgeMany', files, {
    onStep: () => {
      cancelled = true;
    },
    isCancelled: () => cancelled,
  });
  expect(stopped.doneIds).toHaveLength(50);
  expect(stopped.cancelled).toBe(true);
  expect(calls).toBe(1);
});

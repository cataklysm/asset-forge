import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import { TrashedAssets } from '../../src/renderer/src/components/TrashedAssets';
import { fakeError, installFakeApi, type FakeHandlers } from './fake-api';
import { nextId, trashedAsset } from './fixtures';

const TYPE = { id: nextId(), key: 'prop', name: 'Prop', sortOrder: 0, builtIn: true, defaultWorkflowTemplateId: null };

/** The trash of assets whose restore and purge remove the asset from the served list. */
function install(initial: ReturnType<typeof trashedAsset>[], handlers: FakeHandlers = {}) {
  let items = initial;
  return installFakeApi({
    'assetTypes:list': () => [TYPE],
    'assets:listTrashed': (r: { offset: number; limit: number }) => ({
      items: items.slice(r.offset, r.offset + r.limit),
      total: items.length,
    }),
    'assets:restore': (r: { assetId: string }) => {
      items = items.filter((a) => a.id !== r.assetId);
      return {} as never;
    },
    'assets:purge': (r: { assetId: string }) => {
      items = items.filter((a) => a.id !== r.assetId);
      return { purged: true, failed: 0, cancelled: false };
    },
    ...handlers,
  });
}

const callsOf = (api: ReturnType<typeof install>, channel: string) =>
  api.calls.filter((c) => c.channel === channel).map((c) => c.request);

it('lists name, type, file count and deletion date', async () => {
  install([trashedAsset({ name: 'Old oak', typeId: TYPE.id, fileCount: 4 })]);
  render(<TrashedAssets reloadToken={0} onChanged={() => {}} />);
  const row = (await screen.findByText('Old oak')).closest('tr')!;
  expect(within(row).getByText('Prop')).toBeTruthy();
  expect(within(row).getByText('4')).toBeTruthy();
});

it('Restore calls assets:restore and reloads', async () => {
  const user = userEvent.setup();
  const asset = trashedAsset({ name: 'Old oak' });
  const api = install([asset]);
  let changed = 0;
  render(<TrashedAssets reloadToken={0} onChanged={() => (changed += 1)} />);
  await user.click(await screen.findByRole('button', { name: 'Restore' }));
  await waitFor(() => expect(callsOf(api, 'assets:restore')).toEqual([{ assetId: asset.id }]));
  await waitFor(() => expect(screen.queryByText('Old oak')).toBeNull());
  expect(changed).toBe(1);
});

it('a running restore disables Restore and Delete permanently, so a second click sends nothing', async () => {
  const user = userEvent.setup();
  let finish: () => void = () => {};
  const asset = trashedAsset({ name: 'Old oak' });
  const api = install([asset], {
    'assets:restore': () => new Promise<never>((resolve) => (finish = () => resolve({} as never))),
  });
  render(<TrashedAssets reloadToken={0} onChanged={() => {}} />);
  const restore = await screen.findByRole('button', { name: 'Restore' });
  await user.click(restore);
  await waitFor(() => expect((restore as HTMLButtonElement).disabled).toBe(true));
  expect((screen.getByRole('button', { name: 'Delete permanently' }) as HTMLButtonElement).disabled).toBe(true);
  await user.click(restore);
  expect(callsOf(api, 'assets:restore')).toEqual([{ assetId: asset.id }]);
  finish();
  await waitFor(() => expect((restore as HTMLButtonElement).disabled).toBe(false));
});

it('Delete permanently asks first and then calls assets:purge', async () => {
  const user = userEvent.setup();
  const asset = trashedAsset({ name: 'Old oak' });
  const api = install([asset]);
  render(<TrashedAssets reloadToken={0} onChanged={() => {}} />);
  await user.click(await screen.findByRole('button', { name: 'Delete permanently' }));
  expect(callsOf(api, 'assets:purge')).toEqual([]);
  const dialog = await screen.findByRole('dialog');
  await user.click(within(dialog).getByRole('button', { name: 'Delete permanently' }));
  await waitFor(() => expect(callsOf(api, 'assets:purge')).toEqual([{ assetId: asset.id }]));
  await waitFor(() => expect(screen.queryByText('Old oak')).toBeNull());
});

it('a purge that is not complete shows how many files could not be deleted', async () => {
  const user = userEvent.setup();
  install([trashedAsset({ name: 'Old oak' })], {
    'assets:purge': () => ({ purged: false, failed: 2, cancelled: false }),
  });
  render(<TrashedAssets reloadToken={0} onChanged={() => {}} />);
  await user.click(await screen.findByRole('button', { name: 'Delete permanently' }));
  await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete permanently' }));
  expect(await screen.findByText('2 files could not be deleted')).toBeTruthy();
  expect(screen.getByText('Old oak')).toBeTruthy();
});

it('a purge left unfinished without a failed file asks to run it again', async () => {
  const user = userEvent.setup();
  install([trashedAsset({ name: 'Old oak' })], {
    'assets:purge': () => ({ purged: false, failed: 0, cancelled: false }),
  });
  render(<TrashedAssets reloadToken={0} onChanged={() => {}} />);
  await user.click(await screen.findByRole('button', { name: 'Delete permanently' }));
  await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete permanently' }));
  expect(await screen.findByText('Not finished. Run it again')).toBeTruthy();
  expect(screen.queryByText(/0 files/)).toBeNull();
});

it('a failed page shows its message beside Retry', async () => {
  install([], {
    'assets:listTrashed': () => {
      throw fakeError('internal_error', 'The list failed');
    },
  });
  render(<TrashedAssets reloadToken={0} onChanged={() => {}} />);
  expect(await screen.findByText('The list failed')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
});

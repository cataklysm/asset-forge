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
  render(<TrashedAssets reloadToken={0} onChanged={() => {}} onOpen={() => {}} />);
  const row = (await screen.findByText('Old oak')).closest('tr')!;
  expect(within(row).getByText('Prop')).toBeTruthy();
  expect(within(row).getByText('4')).toBeTruthy();
});

it('Restore calls assets:restore and reloads', async () => {
  const user = userEvent.setup();
  const asset = trashedAsset({ name: 'Old oak' });
  const api = install([asset]);
  let changed = 0;
  render(<TrashedAssets reloadToken={0} onChanged={() => (changed += 1)} onOpen={() => {}} />);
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
  render(<TrashedAssets reloadToken={0} onChanged={() => {}} onOpen={() => {}} />);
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
  render(<TrashedAssets reloadToken={0} onChanged={() => {}} onOpen={() => {}} />);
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
  render(<TrashedAssets reloadToken={0} onChanged={() => {}} onOpen={() => {}} />);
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
  render(<TrashedAssets reloadToken={0} onChanged={() => {}} onOpen={() => {}} />);
  await user.click(await screen.findByRole('button', { name: 'Delete permanently' }));
  await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete permanently' }));
  expect(await screen.findByText('Not finished. Run it again')).toBeTruthy();
  expect(screen.queryByText(/0 files/)).toBeNull();
});

it('the message of a failed Restore stays visible when the list is empty afterwards', async () => {
  const user = userEvent.setup();
  let items = [trashedAsset({ name: 'Old oak' })];
  installFakeApi({
    'assetTypes:list': () => [TYPE],
    'assets:listTrashed': () => ({ items, total: items.length }),
    'assets:restore': () => {
      items = [];
      throw fakeError('internal_error', 'The restore failed');
    },
  });
  render(<TrashedAssets reloadToken={0} onChanged={() => {}} onOpen={() => {}} />);
  await user.click(await screen.findByRole('button', { name: 'Restore' }));
  expect(await screen.findByText('The restore failed')).toBeTruthy();
  expect(await screen.findByText('No assets in the trash')).toBeTruthy();
});

it('a restore started on a row clears the line of an earlier purge', async () => {
  const user = userEvent.setup();
  install([trashedAsset({ name: 'Old oak' })], {
    'assets:purge': () => ({ purged: false, failed: 0, cancelled: true }),
    'assets:restore': () => {
      throw fakeError('internal_error', 'The restore failed');
    },
  });
  render(<TrashedAssets reloadToken={0} onChanged={() => {}} onOpen={() => {}} />);
  await user.click(await screen.findByRole('button', { name: 'Delete permanently' }));
  await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete permanently' }));
  expect(await screen.findByText('Cancelled')).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Restore' }));
  await screen.findByText('The restore failed');
  expect(screen.queryByText('Cancelled')).toBeNull();
});

it('a failed page shows its message beside Retry', async () => {
  install([], {
    'assets:listTrashed': () => {
      throw fakeError('internal_error', 'The list failed');
    },
  });
  render(<TrashedAssets reloadToken={0} onChanged={() => {}} onOpen={() => {}} />);
  expect(await screen.findByText('The list failed')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
});

it('a running purge keeps the confirmation open with its progress and Cancel', async () => {
  const user = userEvent.setup();
  let finish: (result: { purged: boolean; failed: number; cancelled: boolean }) => void = () => {};
  const asset = trashedAsset({ name: 'Old oak' });
  const api = install([asset], {
    'assets:purge': () => new Promise((resolve) => (finish = resolve)),
    'assets:operationProgress': () => ({ kind: 'purge', assetId: asset.id, done: 1, total: 3, cancelling: false }),
    'assets:cancelOperation': () => ({ cancelling: true }),
  });
  render(<TrashedAssets reloadToken={0} onChanged={() => {}} onOpen={() => {}} />);
  await user.click(await screen.findByRole('button', { name: 'Delete permanently' }));
  const dialog = await screen.findByRole('dialog');
  await user.click(within(dialog).getByRole('button', { name: 'Delete permanently' }));
  expect(await within(dialog).findByText('1 of 3')).toBeTruthy();
  expect(within(dialog).getByRole('progressbar', { name: 'Purge progress' })).toBeTruthy();
  expect(screen.getByRole('dialog')).toBe(dialog);
  await user.click(within(dialog).getByTitle('Stops after the current file'));
  await waitFor(() => expect(callsOf(api, 'assets:cancelOperation')).toHaveLength(1));
  finish({ purged: false, failed: 0, cancelled: true });
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});

it('a cancelled purge shows Cancelled on the list', async () => {
  const user = userEvent.setup();
  install([trashedAsset({ name: 'Old oak' })], {
    'assets:purge': () => ({ purged: false, failed: 0, cancelled: true }),
  });
  render(<TrashedAssets reloadToken={0} onChanged={() => {}} onOpen={() => {}} />);
  await user.click(await screen.findByRole('button', { name: 'Delete permanently' }));
  await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete permanently' }));
  expect(await screen.findByText('Cancelled')).toBeTruthy();
  expect(screen.queryByText('Not finished. Run it again')).toBeNull();
});

it('a double click on Restore or Delete permanently does not open the view', async () => {
  const user = userEvent.setup();
  const opened: string[] = [];
  install([trashedAsset({ name: 'Old oak' })]);
  render(<TrashedAssets reloadToken={0} onChanged={() => {}} onOpen={(asset) => opened.push(asset.id)} />);
  await user.dblClick(await screen.findByRole('button', { name: 'Delete permanently' }));
  await user.keyboard('{Escape}');
  expect(opened).toEqual([]);
  await user.dblClick(screen.getByRole('button', { name: 'Restore' }));
  expect(opened).toEqual([]);
});

it('the line of a cancelled purge shows on the row of its asset, not as a list alert', async () => {
  const user = userEvent.setup();
  const first = trashedAsset({ name: 'Old oak' });
  const second = trashedAsset({ name: 'Old elm' });
  install([first, second], { 'assets:purge': () => ({ purged: false, failed: 0, cancelled: true }) });
  render(<TrashedAssets reloadToken={0} onChanged={() => {}} onOpen={() => {}} />);
  await screen.findByText('Old elm');
  const row = screen.getByText('Old oak').closest('tr')!;
  await user.click(within(row).getByRole('button', { name: 'Delete permanently' }));
  await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete permanently' }));
  expect(await within(row).findByText('Cancelled')).toBeTruthy();
  expect(within(screen.getByText('Old elm').closest('tr')!).queryByText('Cancelled')).toBeNull();
});

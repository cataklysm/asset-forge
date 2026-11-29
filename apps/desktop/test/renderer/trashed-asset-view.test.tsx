import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { expect, it } from 'vitest';
import { NO_FILE_FILTERS } from '../../src/renderer/src/list-state';
import { FileDeleteProvider } from '../../src/renderer/src/file-delete-context';
import { ToastProvider } from '../../src/renderer/src/toast-context';
import { TrashScreen, type TrashListState } from '../../src/renderer/src/screens/TrashScreen';
import { TagsProvider } from '../../src/renderer/src/tags-context';
import { TrashProvider } from '../../src/renderer/src/trash-context';
import { fakeError, installFakeApi, type FakeHandlers } from './fake-api';
import { fileRecord, pageOf, trashedAsset } from './fixtures';

/** The screen with its tabs. */
function Screen() {
  const [state, setState] = useState<TrashListState>({ filters: NO_FILE_FILTERS, scrollOffset: 0 });
  return (
    <TagsProvider>
      <TrashProvider>
        <ToastProvider>
          <FileDeleteProvider onNavigate={() => {}}>
            <div className="flex h-[800px] flex-col">
              <TrashScreen state={state} onStateChange={setState} />
            </div>
          </FileDeleteProvider>
        </ToastProvider>
      </TrashProvider>
    </TagsProvider>
  );
}

const ASSET = trashedAsset({ name: 'Old oak', fileCount: 1 });

function install(handlers: FakeHandlers = {}) {
  let present = true;
  return installFakeApi({
    'trash:summary': () => ({ count: 0, assetCount: present ? 1 : 0, projectCount: 0 }),
    'files:list': (request: { scope: { kind: string } }) =>
      request.scope.kind === 'trashedAsset'
        ? pageOf([fileRecord({ originalName: 'bark.png', assetId: ASSET.id, assetTrashed: true })], 1)
        : pageOf([], 0),
    'assets:listTrashed': () => pageOf(present ? [ASSET] : [], present ? 1 : 0),
    'assets:getTrashed': () => {
      if (!present) throw fakeError('not_found', 'The asset is not in the trash');
      return ASSET;
    },
    'assets:restore': () => {
      present = false;
      return {} as never;
    },
    'assets:purge': () => {
      present = false;
      return { purged: true, failed: 0, cancelled: false };
    },
    'assetTypes:list': () => [],
    'tags:suggest': () => [],
    ...handlers,
  });
}

const callsOf = (api: ReturnType<typeof install>, channel: string) =>
  api.calls.filter((c) => c.channel === channel).map((c) => c.request);

async function openView(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('tab', { name: /Assets/ }));
  await user.click(await screen.findByRole('link', { name: 'Old oak' }));
  return screen.findByRole('navigation', { name: 'Breadcrumb' });
}

it('the name link opens the read-only view with a breadcrumb and the files of the asset', async () => {
  const user = userEvent.setup();
  const api = install();
  render(<Screen />);
  const crumb = await openView(user);
  expect(within(crumb).getByText('Old oak')).toBeTruthy();
  await waitFor(() =>
    expect(
      callsOf(api, 'files:list').some(
        (r) =>
          (r as { scope: unknown }).scope &&
          JSON.stringify((r as { scope: unknown }).scope) ===
            JSON.stringify({ kind: 'trashedAsset', assetId: ASSET.id }),
      ),
    ).toBe(true),
  );
  expect(await screen.findByText('bark.png')).toBeTruthy();
});

it('a double click on the row opens the view', async () => {
  const user = userEvent.setup();
  install();
  render(<Screen />);
  await user.click(await screen.findByRole('tab', { name: /Assets/ }));
  await user.dblClick((await screen.findByText('Old oak')).closest('tr')!);
  expect(await screen.findByRole('navigation', { name: 'Breadcrumb' })).toBeTruthy();
});

it('Enter on the name link opens the view', async () => {
  const user = userEvent.setup();
  install();
  render(<Screen />);
  await user.click(await screen.findByRole('tab', { name: /Assets/ }));
  (await screen.findByRole('link', { name: 'Old oak' })).focus();
  await user.keyboard('{Enter}');
  expect(await screen.findByRole('navigation', { name: 'Breadcrumb' })).toBeTruthy();
});

it('the breadcrumb goes back to the Assets tab', async () => {
  const user = userEvent.setup();
  install();
  render(<Screen />);
  const crumb = await openView(user);
  await user.click(within(crumb).getByRole('link', { name: 'Trash' }));
  expect(await screen.findByRole('link', { name: 'Old oak' })).toBeTruthy();
  expect(screen.queryByRole('navigation', { name: 'Breadcrumb' })).toBeNull();
});

it('Restore in the view restores the asset and returns to the tab', async () => {
  const user = userEvent.setup();
  const api = install();
  render(<Screen />);
  await openView(user);
  await user.click(await screen.findByRole('button', { name: 'Restore' }));
  await waitFor(() => expect(callsOf(api, 'assets:restore')).toEqual([{ assetId: ASSET.id }]));
  await waitFor(() => expect(screen.queryByRole('navigation', { name: 'Breadcrumb' })).toBeNull());
  expect(await screen.findByText('No assets in the trash')).toBeTruthy();
});

it('a failed Restore of an asset that is gone meanwhile leaves the view', async () => {
  const user = userEvent.setup();
  let present = true;
  install({
    'assets:restore': () => {
      present = false;
      throw fakeError('invalid_operation', 'The asset is not in the trash');
    },
    'assets:listTrashed': () => pageOf(present ? [ASSET] : [], present ? 1 : 0),
    'assets:getTrashed': () => {
      if (!present) throw fakeError('not_found', 'The asset is not in the trash');
      return ASSET;
    },
  });
  render(<Screen />);
  await openView(user);
  await user.click(await screen.findByRole('button', { name: 'Restore' }));
  await waitFor(() => expect(screen.queryByRole('navigation', { name: 'Breadcrumb' })).toBeNull());
});

it('a failed Restore of an asset that is still trashed keeps the view and shows the error', async () => {
  const user = userEvent.setup();
  const api = install({
    'assets:restore': () => {
      throw fakeError('internal_error', 'It broke');
    },
  });
  render(<Screen />);
  await openView(user);
  const reads = callsOf(api, 'assets:getTrashed').length;
  await user.click(await screen.findByRole('button', { name: 'Restore' }));
  await waitFor(() => expect(callsOf(api, 'assets:getTrashed').length).toBeGreaterThan(reads));
  expect(await screen.findByText('It broke')).toBeTruthy();
  expect(screen.getByRole('navigation', { name: 'Breadcrumb' })).toBeTruthy();
});

it('Delete permanently in the view asks first, purges and returns to the tab', async () => {
  const user = userEvent.setup();
  const api = install();
  render(<Screen />);
  await openView(user);
  await user.click(await screen.findByRole('button', { name: 'Delete permanently' }));
  expect(callsOf(api, 'assets:purge')).toEqual([]);
  const dialog = await screen.findByRole('dialog', { name: 'Delete Old oak permanently?' });
  await user.click(within(dialog).getByRole('button', { name: 'Delete permanently' }));
  await waitFor(() => expect(callsOf(api, 'assets:purge')).toEqual([{ assetId: ASSET.id }]));
  await waitFor(() => expect(screen.queryByRole('navigation', { name: 'Breadcrumb' })).toBeNull());
});

it('the file menu of a file in the view offers only Details', async () => {
  const user = userEvent.setup();
  install();
  render(<Screen />);
  await openView(user);
  await screen.findByText('bark.png');
  await user.click(screen.getAllByRole('button', { name: /more|actions|menu/i })[0]!);
  const items = screen.getAllByRole('menuitem').map((item) => item.textContent);
  expect(items).toEqual(['Details']);
});

it('the detail dialog of such a file has no editing control and ignores the Delete key', async () => {
  const user = userEvent.setup();
  const api = install();
  render(<Screen />);
  await openView(user);
  await screen.findByText('bark.png');
  await user.click(screen.getAllByRole('button', { name: /more|actions|menu/i })[0]!);
  await user.click(screen.getByRole('menuitem', { name: 'Details' }));
  const dialog = await screen.findByRole('dialog');
  expect(within(dialog).queryByRole('button', { name: /Restore|Delete|Generate|Analyse|Open externally/ })).toBeNull();
  expect(within(dialog).queryByRole('combobox')).toBeNull();
  await user.keyboard('{Delete}');
  expect(screen.queryByRole('dialog', { name: /permanently/ })).toBeNull();
  expect(callsOf(api, 'files:trashMany')).toEqual([]);
  expect(callsOf(api, 'files:purgeMany')).toEqual([]);
});

async function purgeInView(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('button', { name: 'Delete permanently' }));
  const dialog = await screen.findByRole('dialog', { name: 'Delete Old oak permanently?' });
  await user.click(within(dialog).getByRole('button', { name: 'Delete permanently' }));
}

it('a cancelled purge keeps the view, reads the asset and the files again and shows the line', async () => {
  const user = userEvent.setup();
  let fileCount = 1;
  const api = install({
    'assets:purge': () => {
      fileCount = 0;
      return { purged: false, failed: 0, cancelled: true };
    },
    'assets:listTrashed': () => pageOf([{ ...ASSET, fileCount, name: 'Old oak' }], 1),
    'assets:getTrashed': () => ({ ...ASSET, fileCount, name: 'Old oak' }),
    'files:list': (request: { scope: { kind: string } }) =>
      request.scope.kind === 'trashedAsset' && fileCount === 0
        ? pageOf([], 0)
        : pageOf([fileRecord({ originalName: 'bark.png', assetId: ASSET.id, assetTrashed: true })], 1),
  });
  render(<Screen />);
  await openView(user);
  await screen.findByText('bark.png');
  const before = callsOf(api, 'files:list').length;
  await purgeInView(user);
  expect(await screen.findByText('Cancelled')).toBeTruthy();
  await waitFor(() => expect(callsOf(api, 'files:list').length).toBeGreaterThan(before));
  await waitFor(() => expect(screen.queryByText('bark.png')).toBeNull());
  expect(screen.getByRole('navigation', { name: 'Breadcrumb' })).toBeTruthy();
});

it('leaves the view when the asset is no longer in the trash after a purge that did not finish', async () => {
  const user = userEvent.setup();
  let present = true;
  install({
    'assets:purge': () => {
      present = false;
      return { purged: false, failed: 1, cancelled: false };
    },
    'assets:listTrashed': () => pageOf(present ? [ASSET] : [], present ? 1 : 0),
    'assets:getTrashed': () => {
      if (!present) throw fakeError('not_found', 'The asset is not in the trash');
      return ASSET;
    },
  });
  render(<Screen />);
  await openView(user);
  await purgeInView(user);
  await waitFor(() => expect(screen.queryByRole('navigation', { name: 'Breadcrumb' })).toBeNull());
});

it('Empty trash is disabled while a trashed asset is open', async () => {
  const user = userEvent.setup();
  install({ 'trash:summary': () => ({ count: 1, assetCount: 1, projectCount: 0 }) });
  render(<Screen />);
  const empty = (await screen.findByRole('button', { name: 'Empty trash' })) as HTMLButtonElement;
  await waitFor(() => expect(empty.disabled).toBe(false));
  await openView(user);
  expect(empty.disabled).toBe(true);
});

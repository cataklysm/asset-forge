import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { expect, it, vi } from 'vitest';
import { AppShell } from '../../src/renderer/src/components/AppShell';
import { NO_FILE_FILTERS } from '../../src/renderer/src/list-state';
import { FileDeleteProvider } from '../../src/renderer/src/file-delete-context';
import { ToastProvider } from '../../src/renderer/src/toast-context';
import { TrashScreen, type TrashListState } from '../../src/renderer/src/screens/TrashScreen';
import { TagsProvider } from '../../src/renderer/src/tags-context';
import { TrashProvider } from '../../src/renderer/src/trash-context';
import { installFakeApi, type FakeHandlers } from './fake-api';
import { pageOf, trashedAsset } from './fixtures';

function Harness() {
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

function install(counts: { count: number; assetCount: number; projectCount: number }, handlers: FakeHandlers = {}) {
  return installFakeApi({
    'trash:summary': () => counts,
    'files:list': () => pageOf([], counts.count),
    'assets:listTrashed': () => ({ items: [trashedAsset({ name: 'Old oak' })], total: counts.assetCount }),
    'assetTypes:list': () => [],
    'tags:suggest': () => [],
    ...handlers,
  });
}

it('has the tabs Files and Assets with their counts', async () => {
  install({ count: 3, assetCount: 2, projectCount: 0 });
  render(<Harness />);
  expect(await screen.findByRole('tab', { name: 'Files 3' })).toBeTruthy();
  expect(await screen.findByRole('tab', { name: 'Assets 2' })).toBeTruthy();
});

it('the Assets tab shows the trashed assets', async () => {
  const user = userEvent.setup();
  install({ count: 0, assetCount: 1, projectCount: 0 });
  render(<Harness />);
  await user.click(await screen.findByRole('tab', { name: /Assets/ }));
  expect(await screen.findByText('Old oak')).toBeTruthy();
});

it('names each trash count and never calls the whole trash empty when it contains an asset', async () => {
  install({ count: 0, assetCount: 1, projectCount: 0 });
  render(<Harness />);
  expect(await screen.findByText('0 files · 1 asset · 0 projects')).toBeTruthy();
  expect(await screen.findByText('No individually deleted files')).toBeTruthy();
  expect(screen.queryByText('Trash is empty')).toBeNull();
  expect(screen.getByRole('heading', { name: 'Trash' })).toBeTruthy();
});

it('Empty trash with files and assets in the trash names both counts in its confirmation', async () => {
  const user = userEvent.setup();
  const api = install(
    { count: 3, assetCount: 2, projectCount: 0 },
    {
      'assets:purge': () => ({ purged: true, failed: 0, cancelled: false }),
      'projects:listTrashed': () => pageOf([], 0),
    },
  );
  render(<Harness />);
  const empty = (await screen.findByRole('button', { name: 'Empty trash' })) as HTMLButtonElement;
  await waitFor(() => expect(empty.disabled).toBe(false));
  await user.click(empty);
  const dialog = await screen.findByRole('dialog', { name: 'Delete 3 files and 2 assets permanently?' });
  await user.click(within(dialog).getByRole('button', { name: 'Empty trash' }));
  await waitFor(() => expect(api.calls.some((c) => c.channel === 'assets:purge')).toBe(true));
});

it('Empty trash is enabled when only assets are in the trash', async () => {
  install({ count: 0, assetCount: 2, projectCount: 0 });
  render(<Harness />);
  await screen.findByRole('tab', { name: 'Assets 2' });
  await waitFor(() =>
    expect((screen.getByRole('button', { name: 'Empty trash' }) as HTMLButtonElement).disabled).toBe(false),
  );
});

it('the navigation count is the files plus the assets', () => {
  render(
    <AppShell
      workspaceName="Studio"
      rootPath="D:/work/studio"
      section="assets"
      busy={false}
      activeJobs={0}
      trashCount={3}
      trashAssetCount={2}
      onNavigate={vi.fn()}
      onClose={vi.fn()}
    >
      <p>content</p>
    </AppShell>,
  );
  const entry = screen.getByRole('link', { name: 'Trash, 3 files, 2 assets' });
  expect(entry.textContent).toBe('Trash5');
});

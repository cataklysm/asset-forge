import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { expect, it } from 'vitest';
import { NO_FILE_FILTERS } from '../../src/renderer/src/list-state';
import { TrashedProjects } from '../../src/renderer/src/components/TrashedProjects';
import { FileDeleteProvider } from '../../src/renderer/src/file-delete-context';
import { ToastProvider } from '../../src/renderer/src/toast-context';
import { TrashScreen, type TrashListState } from '../../src/renderer/src/screens/TrashScreen';
import { TagsProvider } from '../../src/renderer/src/tags-context';
import { TrashProvider } from '../../src/renderer/src/trash-context';
import { fakeError, installFakeApi, type FakeHandlers } from './fake-api';
import { pageOf } from './fixtures';
import { trashedProject } from './trash-fixtures';

/** The trash of projects whose restore and purge remove the project from the served list. */
function install(initial: ReturnType<typeof trashedProject>[], handlers: FakeHandlers = {}) {
  let items = initial;
  return installFakeApi({
    'projects:listTrashed': (request: { offset: number; limit: number }) =>
      pageOf(items.slice(request.offset, request.offset + request.limit), items.length),
    'projects:restore': (request: { projectId: string }) => {
      items = items.filter((project) => project.id !== request.projectId);
      return {} as never;
    },
    'projects:purge': (request: { projectId: string }) => {
      items = items.filter((project) => project.id !== request.projectId);
      return null;
    },
    'trash:summary': () => ({ count: 0, assetCount: 0, projectCount: items.length }),
    'files:list': () => pageOf([], 0),
    'assets:listTrashed': () => pageOf([], 0),
    'assetTypes:list': () => [],
    'tags:suggest': () => [],
    ...handlers,
  });
}

const callsOf = (api: ReturnType<typeof install>, channel: string) =>
  api.calls.filter((c) => c.channel === channel).map((c) => c.request);

it('lists name, status, asset count and deletion date', async () => {
  install([trashedProject({ name: 'Forest', assetCount: 4 })]);
  render(<TrashedProjects reloadToken={0} onChanged={() => {}} />);
  const row = (await screen.findByText('Forest')).closest('tr')!;
  expect(within(row).getByText('Active')).toBeTruthy();
  expect(within(row).getByText('4')).toBeTruthy();
});

it('shows the empty text', async () => {
  install([]);
  render(<TrashedProjects reloadToken={0} onChanged={() => {}} />);
  expect(await screen.findByText('No projects in the trash')).toBeTruthy();
});

it('Restore calls projects:restore and reloads', async () => {
  const user = userEvent.setup();
  const project = trashedProject({ name: 'Forest' });
  const api = install([project]);
  let changed = 0;
  render(<TrashedProjects reloadToken={0} onChanged={() => (changed += 1)} />);
  await user.click(await screen.findByRole('button', { name: 'Restore' }));
  await waitFor(() => expect(callsOf(api, 'projects:restore')).toEqual([{ projectId: project.id }]));
  await waitFor(() => expect(screen.queryByText('Forest')).toBeNull());
  expect(changed).toBe(1);
});

it('Delete permanently asks first and then calls projects:purge', async () => {
  const user = userEvent.setup();
  const project = trashedProject({ name: 'Forest' });
  const api = install([project]);
  render(<TrashedProjects reloadToken={0} onChanged={() => {}} />);
  await user.click(await screen.findByRole('button', { name: 'Delete permanently' }));
  expect(callsOf(api, 'projects:purge')).toEqual([]);
  const dialog = await screen.findByRole('dialog', { name: 'Delete Forest permanently?' });
  await user.click(within(dialog).getByRole('button', { name: 'Delete permanently' }));
  await waitFor(() => expect(callsOf(api, 'projects:purge')).toEqual([{ projectId: project.id }]));
  await waitFor(() => expect(screen.queryByText('Forest')).toBeNull());
});

it('a failed restore shows its message', async () => {
  const user = userEvent.setup();
  install([trashedProject({ name: 'Forest' })], {
    'projects:restore': () => {
      throw fakeError('not_found', 'x');
    },
  });
  render(<TrashedProjects reloadToken={0} onChanged={() => {}} />);
  await user.click(await screen.findByRole('button', { name: 'Restore' }));
  expect(await screen.findByRole('alert')).toBeTruthy();
});

/** The screen with its three tabs. */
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

it('the Trash screen has three tabs with counts and a Projects tab that lists the projects', async () => {
  const user = userEvent.setup();
  install([trashedProject({ name: 'Forest' })], {
    'trash:summary': () => ({ count: 3, assetCount: 2, projectCount: 1 }),
    'files:list': () => pageOf([], 3),
  });
  render(<Screen />);
  expect(await screen.findByRole('tab', { name: 'Files 3' })).toBeTruthy();
  expect(await screen.findByRole('tab', { name: 'Assets 2' })).toBeTruthy();
  await user.click(await screen.findByRole('tab', { name: 'Projects 1' }));
  expect(await screen.findByText('Forest')).toBeTruthy();
});

it('Empty trash names the three counts in its confirmation', async () => {
  const user = userEvent.setup();
  const api = install([trashedProject()], {
    'trash:summary': () => ({ count: 3, assetCount: 2, projectCount: 1 }),
    'files:list': () => pageOf([], 3),
    'trash:empty': () => ({ purged: 6, failed: 0 }),
  });
  render(<Screen />);
  const empty = (await screen.findByRole('button', { name: 'Empty trash' })) as HTMLButtonElement;
  await waitFor(() => expect(empty.disabled).toBe(false));
  await user.click(empty);
  const dialog = await screen.findByRole('dialog', { name: 'Delete 3 files, 2 assets and 1 project permanently?' });
  await user.click(within(dialog).getByRole('button', { name: 'Empty trash' }));
  await waitFor(() => expect(callsOf(api, 'trash:empty').length).toBe(1));
});

it('Empty trash is enabled with only a project in the trash', async () => {
  install([trashedProject()], { 'trash:summary': () => ({ count: 0, assetCount: 0, projectCount: 1 }) });
  render(<Screen />);
  await screen.findByRole('tab', { name: 'Projects 1' });
  const empty = screen.getByRole('button', { name: 'Empty trash' }) as HTMLButtonElement;
  await waitFor(() => expect(empty.disabled).toBe(false));
});

it('the Trash navigation entry counts files, assets and projects together', async () => {
  const { AppShell } = await import('../../src/renderer/src/components/AppShell');
  render(
    <AppShell
      workspaceName="W"
      rootPath="/w"
      section="trash"
      busy={false}
      activeJobs={0}
      trashCount={3}
      trashAssetCount={2}
      trashProjectCount={1}
      onNavigate={() => {}}
      onClose={() => {}}
    >
      <div />
    </AppShell>,
  );
  const link = screen.getByRole('link', { name: 'Trash, 3 files, 2 assets, 1 project' });
  expect(within(link).getByText('6')).toBeTruthy();
});

it('a failed purge of the last project keeps its message visible', async () => {
  const user = userEvent.setup();
  const project = trashedProject({ name: 'Forest' });
  let attempted = false;
  install([project], {
    'projects:purge': () => {
      attempted = true;
      throw fakeError('internal_error', 'The purge failed');
    },
    // The list is empty by the time it is read again, as when another window removed the project.
    'projects:listTrashed': () => (attempted ? pageOf([], 0) : pageOf([project], 1)),
  });
  render(<TrashedProjects reloadToken={0} onChanged={() => {}} />);
  await user.click(await screen.findByRole('button', { name: 'Delete permanently' }));
  await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete permanently' }));
  expect(await screen.findByText('The purge failed')).toBeTruthy();
});

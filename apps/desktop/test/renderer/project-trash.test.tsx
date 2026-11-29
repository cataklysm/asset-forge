import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { expect, it } from 'vitest';
import { NO_PROJECT_FILTERS, type ProjectListState } from '../../src/renderer/src/list-state';
import { ProjectsScreen } from '../../src/renderer/src/screens/ProjectsScreen';
import { TagsProvider } from '../../src/renderer/src/tags-context';
import { TrashProvider } from '../../src/renderer/src/trash-context';
import { fakeError, installFakeApi, type FakeHandlers } from './fake-api';
import { nextId, pageOf, projectSummary } from './fixtures';

const TYPE = { id: nextId(), key: 'tree', name: 'Tree', sortOrder: 0, builtIn: true, defaultWorkflowTemplateId: null };

/** The screen with the first project selected, as when its row was clicked. */
function Harness({
  selectedId,
  onState,
  busy,
  projectGone,
}: {
  selectedId: string;
  onState?(state: ProjectListState): void;
  busy?: boolean;
  projectGone?: boolean;
}) {
  const [state, setState] = useState<ProjectListState>({
    filters: NO_PROJECT_FILTERS,
    scrollOffset: 0,
    openedIndex: null,
    selectedId,
  });
  return (
    <TagsProvider>
      <TrashProvider>
        <ProjectsScreen
          state={state}
          onStateChange={(next) => {
            onState?.(next);
            setState(next);
          }}
          onOpen={() => {}}
          onOpenAsset={() => {}}
          onShowAssets={() => {}}
          busy={busy}
          projectGone={projectGone}
        />
      </TrashProvider>
    </TagsProvider>
  );
}

/** A project list that drops the trashed project, as `projects:list` does. */
function install(projects: ReturnType<typeof projectSummary>[], handlers: FakeHandlers = {}) {
  let items = projects;
  return installFakeApi({
    'assetTypes:list': () => [TYPE],
    'tags:suggest': () => [],
    'assets:list': () => pageOf([]),
    'trash:summary': () => ({ count: 0, assetCount: 0, projectCount: 0 }),
    'projects:list': (request: { offset: number; limit: number }) =>
      pageOf(items.slice(request.offset, request.offset + request.limit), items.length),
    'projects:trash': (request: { projectId: string }) => {
      items = items.filter((project) => project.id !== request.projectId);
      return null;
    },
    ...handlers,
  });
}

const calls = (api: ReturnType<typeof install>, channel: string) => api.calls.filter((c) => c.channel === channel);

it('Delete in the details trashes the project, clears the selection and reloads list and trash count', async () => {
  const user = userEvent.setup();
  const project = projectSummary({ name: 'Forest' });
  const other = projectSummary({ name: 'Desert' });
  const api = install([project, other]);
  const states: ProjectListState[] = [];
  render(<Harness selectedId={project.id} onState={(state) => states.push(state)} />);
  await user.click(await screen.findByRole('button', { name: 'Delete' }));
  await waitFor(() => expect(calls(api, 'projects:trash').map((c) => c.request)).toEqual([{ projectId: project.id }]));
  await waitFor(() => expect(states.at(-1)?.selectedId).toBeNull());
  await waitFor(() => expect(screen.queryByText('Forest')).toBeNull());
  expect(screen.getByText('Desert')).toBeTruthy();
  expect(calls(api, 'trash:summary').length).toBeGreaterThanOrEqual(2);
  expect(screen.queryByRole('alert')).toBeNull();
});

it('Delete has the tooltip Move to the trash and is off while busy', async () => {
  const project = projectSummary({ name: 'Forest' });
  install([project]);
  const { rerender } = render(<Harness selectedId={project.id} />);
  const button = (await screen.findByRole('button', { name: 'Delete' })) as HTMLButtonElement;
  expect(button.title).toBe('Move to the trash');
  expect(button.disabled).toBe(false);
  rerender(<Harness selectedId={project.id} busy />);
  expect(((await screen.findByRole('button', { name: 'Delete' })) as HTMLButtonElement).disabled).toBe(true);
});

it('a project that is already gone leaves the details with the notice', async () => {
  const user = userEvent.setup();
  const project = projectSummary({ name: 'Forest' });
  const states: ProjectListState[] = [];
  install([project], {
    'projects:trash': () => {
      throw fakeError('not_found', 'The project does not exist');
    },
  });
  render(<Harness selectedId={project.id} onState={(state) => states.push(state)} />);
  await user.click(await screen.findByRole('button', { name: 'Delete' }));
  await waitFor(() => expect(states.at(-1)?.selectedId).toBeNull());
  expect((await screen.findByRole('alert')).textContent).toBe('This project was moved to the trash or deleted');
});

it('a project already in the trash leaves the details with the notice', async () => {
  const user = userEvent.setup();
  const project = projectSummary({ name: 'Forest' });
  const states: ProjectListState[] = [];
  install([project], {
    'projects:trash': () => {
      throw fakeError('invalid_operation', 'The project is in the trash');
    },
  });
  render(<Harness selectedId={project.id} onState={(state) => states.push(state)} />);
  await user.click(await screen.findByRole('button', { name: 'Delete' }));
  await waitFor(() => expect(states.at(-1)?.selectedId).toBeNull());
  expect((await screen.findByRole('alert')).textContent).toBe('This project was moved to the trash or deleted');
});

it('another refusal of the trash shows its message, keeps the selection and no notice', async () => {
  const user = userEvent.setup();
  const project = projectSummary({ name: 'Forest' });
  const states: ProjectListState[] = [];
  install([project], {
    'projects:trash': () => {
      throw fakeError('invalid_operation', 'Something else refused');
    },
  });
  render(<Harness selectedId={project.id} onState={(state) => states.push(state)} />);
  await user.click(await screen.findByRole('button', { name: 'Delete' }));
  expect((await screen.findByRole('alert')).textContent).toBe('Something else refused');
  expect(screen.queryByText('This project was moved to the trash or deleted')).toBeNull();
  expect(states.filter((state) => state.selectedId === null)).toEqual([]);
});

it('a successful own Delete shows no notice', async () => {
  const user = userEvent.setup();
  const project = projectSummary({ name: 'Forest' });
  install([project]);
  render(<Harness selectedId={project.id} />);
  await user.click(await screen.findByRole('button', { name: 'Delete' }));
  await waitFor(() => expect(screen.queryByText('Forest')).toBeNull());
  expect(screen.queryByText('This project was moved to the trash or deleted')).toBeNull();
});

it('the projects screen shows the notice when it opens because a project is gone', async () => {
  install([projectSummary({ name: 'Forest' })]);
  render(<Harness selectedId="none" projectGone />);
  expect((await screen.findByRole('alert')).textContent).toBe('This project was moved to the trash or deleted');
});

it('another failure shows its message and keeps the selection', async () => {
  const user = userEvent.setup();
  const project = projectSummary({ name: 'Forest' });
  const states: ProjectListState[] = [];
  install([project], {
    'projects:trash': () => {
      throw fakeError('internal_error', 'It broke');
    },
  });
  render(<Harness selectedId={project.id} onState={(state) => states.push(state)} />);
  await user.click(await screen.findByRole('button', { name: 'Delete' }));
  expect(await screen.findByText('It broke')).toBeTruthy();
  expect(states.filter((state) => state.selectedId === null)).toEqual([]);
});

it('Delete is not offered without a selected project', async () => {
  const project = projectSummary({ name: 'Forest' });
  install([project]);
  render(<Harness selectedId="none" />);
  await screen.findByText('Forest');
  expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull();
});

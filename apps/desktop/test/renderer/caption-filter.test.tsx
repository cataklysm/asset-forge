import { openFileFilters } from './file-filter-flow';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import type { Changes, FileListFilter, FileRecord, FileScope, IpcRequest, JobSummary } from '@assetforge/contracts';
import { afterEach, expect, it, vi } from 'vitest';
import { FileBrowser } from '../../src/renderer/src/components/FileBrowser';
import { JOB_POLL_MS, JobsProvider } from '../../src/renderer/src/jobs-context';
import { NO_FILE_FILTERS, type AssetView } from '../../src/renderer/src/list-state';
import { NO_SELECTION, type FileSelection } from '../../src/renderer/src/selection';
import { installFakeApi, noChanges, type FakeHandlers } from './fake-api';
import { fileRecord, nextId, pageOf } from './fixtures';

afterEach(() => {
  vi.useRealTimers();
});

type ListRequest = IpcRequest<'files:list'>;

const SCOPE: FileScope = { kind: 'asset', assetId: nextId() };

const IDLE: JobSummary = {
  queued: 0,
  running: 0,
  waiting: 0,
  failed: 0,
  cancelled: 0,
  succeeded: 0,
  changes: 1,
  paused: [],
  pausedHosts: [],
};

function listRequests(api: ReturnType<typeof installFakeApi>): ListRequest[] {
  return api.calls.filter((c) => c.channel === 'files:list').map((c) => c.request as ListRequest);
}

function Harness(props: { onAnalyseAll?(filter: FileListFilter): void; onCaptionAll?(filter: FileListFilter): void }) {
  const [filters, setFilters] = useState(NO_FILE_FILTERS);
  const [view, setView] = useState<AssetView>('grid');
  const [selection, setSelection] = useState<FileSelection>(NO_SELECTION);
  return (
    <FileBrowser
      scope={SCOPE}
      filters={filters}
      onFiltersChange={setFilters}
      showRoleFilter
      view={view}
      onViewChange={setView}
      selection={selection}
      onSelectionChange={setSelection}
      reloadToken={0}
      onOpen={() => {}}
      menuItems={() => []}
      emptyText="No files"
      analysis={{
        onAnalyseAll: props.onAnalyseAll ?? (() => {}),
        onCaptionAll: props.onCaptionAll ?? (() => {}),
        blocked: null,
      }}
    />
  );
}

/** A `files:list` fake over `items()` that honours `ids`. */
function feedList(items: () => FileRecord[]) {
  return (request: ListRequest) => {
    const matching = request.ids === undefined ? items() : items().filter((f) => request.ids!.includes(f.id));
    return pageOf(matching.slice(request.offset, request.offset + request.limit), matching.length);
  };
}

function install(handlers: FakeHandlers) {
  return installFakeApi({ 'tags:suggest': () => [], ...handlers });
}

it('the caption marker shows on tiles and rows with hasCaptionProposal and differs from the tag proposal marker', async () => {
  const user = userEvent.setup();
  const files = [
    fileRecord({ originalName: 'waiting.png', hasCaptionProposal: true }),
    fileRecord({ originalName: 'tagged.png', hasProposal: true }),
    fileRecord({ originalName: 'plain.png' }),
  ];
  install({ 'files:list': feedList(() => files) });
  render(<Harness />);
  await screen.findByText('waiting.png');

  const check = () => {
    const caption = screen.getAllByRole('img', { name: 'Caption proposal' });
    expect(caption).toHaveLength(1);
    expect(caption[0]!.closest('[data-index]')?.textContent).toContain('waiting.png');
    expect(caption[0]!.getAttribute('title')).toBe('Caption proposal waiting for review');
    const tag = screen.getAllByRole('img', { name: 'Tag proposal' });
    expect(tag).toHaveLength(1);
    expect(tag[0]!.closest('[data-index]')?.textContent).toContain('tagged.png');
    // Another icon than the tag proposal's sparkles.
    expect(caption[0]!.innerHTML).not.toBe(tag[0]!.innerHTML);
  };
  check();
  await user.click(screen.getByRole('button', { name: 'Show as table' }));
  await screen.findByRole('grid', { name: 'Files' });
  check();
});

it('the caption marker is not shown in the trash', async () => {
  const files = [
    fileRecord({ originalName: 'gone.png', hasCaptionProposal: true, deletedAt: '2026-01-01T00:00:00.000Z' }),
  ];
  install({ 'files:list': feedList(() => files) });
  render(<Harness />);
  await screen.findByText('gone.png');
  expect(screen.queryByRole('img', { name: 'Caption proposal' })).toBeNull();
});

it('the Caption filter offers Any, Missing, Present, Proposal', async () => {
  const user = userEvent.setup();
  const api = install({ 'files:list': feedList(() => [fileRecord({ originalName: 'a.png' })]) });
  render(<Harness />);
  await screen.findByText('a.png');
  await openFileFilters();
  const select = screen.getByRole('combobox', { name: 'Caption' });
  expect(
    within(select)
      .getAllByRole('option')
      .map((o) => o.textContent),
  ).toEqual(['Any', 'Missing', 'Present', 'Proposal']);

  await user.selectOptions(select, 'Missing');
  await waitFor(() =>
    expect(listRequests(api).at(-1)).toEqual({ limit: 60, offset: 0, scope: SCOPE, caption: 'missing' }),
  );
  await user.selectOptions(select, 'Present');
  await waitFor(() =>
    expect(listRequests(api).at(-1)).toEqual({ limit: 60, offset: 0, scope: SCOPE, caption: 'present' }),
  );
  await user.selectOptions(select, 'Proposal');
  await waitFor(() =>
    expect(listRequests(api).at(-1)).toEqual({ limit: 60, offset: 0, scope: SCOPE, hasCaptionProposal: true }),
  );
  // Clear filters resets it.
  await user.click(screen.getByRole('button', { name: /Clear filters/ }));
  await waitFor(() => expect(listRequests(api).at(-1)).toEqual({ limit: 60, offset: 0, scope: SCOPE }));
  expect((select as HTMLSelectElement).value).toBe('');
});

it('the in-place update reads chosen ids with the same caption keys', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  let summary = IDLE;
  let changes = noChanges();
  const items = [fileRecord({ originalName: 'p.png', hasCaptionProposal: true })];
  const api = install({
    'jobs:summary': () => summary,
    'changes:since': () => changes,
    'files:list': feedList(() => items),
  });
  render(
    <JobsProvider>
      <Harness />
    </JobsProvider>,
  );
  await screen.findByText('p.png');
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  await openFileFilters();
  await user.selectOptions(screen.getByRole('combobox', { name: 'Caption' }), 'Proposal');
  await waitFor(() => expect(listRequests(api).at(-1)).toMatchObject({ hasCaptionProposal: true }));
  await screen.findByText('p.png');
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
  api.calls.length = 0;

  summary = { ...summary, changes: summary.changes + 1 };
  changes = noChanges({ fileIds: [items[0]!.id] } satisfies Partial<Changes>);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(JOB_POLL_MS);
  });
  await waitFor(() =>
    expect(listRequests(api)).toEqual([
      { limit: 1, offset: 0, scope: SCOPE, hasCaptionProposal: true, ids: [items[0]!.id] },
    ]),
  );

  await user.selectOptions(screen.getByRole('combobox', { name: 'Caption' }), 'Missing');
  await waitFor(() => expect(listRequests(api).at(-1)).toMatchObject({ caption: 'missing' }));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
  api.calls.length = 0;
  summary = { ...summary, changes: summary.changes + 1 };
  changes = noChanges({ fileIds: [items[0]!.id] });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(JOB_POLL_MS);
  });
  await waitFor(() =>
    expect(listRequests(api)).toEqual([{ limit: 1, offset: 0, scope: SCOPE, caption: 'missing', ids: [items[0]!.id] }]),
  );
});

it('Caption all over a filtered list uses the fileFilter target including caption', async () => {
  const user = userEvent.setup();
  const onCaptionAll = vi.fn();
  const onAnalyseAll = vi.fn();
  install({ 'files:list': feedList(() => [fileRecord({ originalName: 'a.png' })]) });
  render(<Harness onCaptionAll={onCaptionAll} onAnalyseAll={onAnalyseAll} />);
  await screen.findByText('a.png');
  await openFileFilters();
  const select = screen.getByRole('combobox', { name: 'Caption' });

  await user.selectOptions(select, 'Missing');
  await user.click(screen.getByRole('button', { name: 'Caption all' }));
  expect(onCaptionAll).toHaveBeenLastCalledWith({ scope: SCOPE, caption: 'missing' });
  await user.click(screen.getByRole('button', { name: 'Analyse all' }));
  expect(onAnalyseAll).toHaveBeenLastCalledWith({ scope: SCOPE, caption: 'missing' });

  // The proposal filter is a list filter only: both runs are blocked while it is on.
  await user.selectOptions(select, 'Proposal');
  const captionAll = screen.getByRole('button', { name: 'Caption all' });
  expect(captionAll).toHaveProperty('disabled', true);
  expect(captionAll.getAttribute('title')).toBe('Turn off the proposal filter to caption all');
  expect(screen.getByRole('button', { name: 'Analyse all' })).toHaveProperty('disabled', true);

  await user.selectOptions(select, 'Any');
  await user.click(screen.getByRole('button', { name: /Proposals/ }));
  expect(screen.getByRole('button', { name: 'Caption all' })).toHaveProperty('disabled', true);
});

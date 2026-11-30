import { openGalleryProcess } from './gallery-flow';
import { openFileFilters } from './file-filter-flow';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { JOB_ERROR_MESSAGES, type AssetSummary, type AssetType, type IpcRequest } from '@assetforge/contracts';
import { afterEach, expect, it, vi } from 'vitest';
import { NO_FILTERS, renameInFilters, type AssetListState } from '../../src/renderer/src/list-state';
import { ProviderSettingsProvider } from '../../src/renderer/src/provider-context';
import { AnalysisPromptsProvider } from '../../src/renderer/src/analysis-prompts-context';
import { NO_GALLERY_FILES } from '../../src/renderer/src/gallery-file-view';
import { AssetsScreen } from '../../src/renderer/src/screens/AssetsScreen';
import { NO_SELECTION } from '../../src/renderer/src/selection';
import { TagsProvider } from '../../src/renderer/src/tags-context';
import { deferred, fakeError, fakeProviders, installFakeApi, providerView, type FakeHandlers } from './fake-api';
import { assetSummary, nextId, pageOf, projectSummary, tagOf } from './fixtures';
import { renameHandlers, renameThroughDialog, RenameTrigger } from './rename-flow';

afterEach(() => {
  vi.useRealTimers();
});

const TYPE: AssetType = {
  id: nextId(),
  key: 'tree',
  name: 'Tree',
  sortOrder: 0,
  builtIn: true,
  defaultWorkflowTemplateId: null,
};

const INITIAL: AssetListState = {
  filters: NO_FILTERS,
  scrollOffset: 0,
  openedIndex: null,
  selection: NO_SELECTION,
};

type ListRequest = IpcRequest<'assets:list'>;

/** Serves `items` page by page; the unfiltered count call (`limit: 1`) gets `libraryTotal`. */
function listOf(items: AssetSummary[], libraryTotal: number = items.length) {
  return (request: ListRequest) =>
    request.limit === 1 && Object.keys(request).length === 2
      ? pageOf(items.slice(0, 1), libraryTotal)
      : pageOf(items.slice(request.offset, request.offset + request.limit), items.length);
}

function many(count: number): AssetSummary[] {
  return Array.from({ length: count }, (_, i) => assetSummary({ name: `Asset ${i}`, typeId: TYPE.id }));
}

function install(handlers: FakeHandlers) {
  return installFakeApi({
    'assetTypes:list': () => [TYPE],
    'projects:list': () => pageOf([]),
    'assignments:listByAsset': () => [],
    'tags:suggest': () => [],
    ...handlers,
  });
}

function Harness(props: { initial?: AssetListState; onState?(s: AssetListState): void; onOpen?(id: string): void }) {
  const [state, setState] = useState(props.initial ?? INITIAL);
  const [files, setFiles] = useState(NO_GALLERY_FILES);
  return (
    <AssetsScreen
      state={state}
      files={files}
      onFilesChange={setFiles}
      onStateChange={(next) => {
        props.onState?.(next);
        setState(next);
      }}
      onOpen={props.onOpen ?? (() => {})}
    />
  );
}

function listRequests(api: ReturnType<typeof install>): ListRequest[] {
  return api.calls.filter((c) => c.channel === 'assets:list').map((c) => c.request as ListRequest);
}

/** The tile (or table row) that shows `name`. */
function itemOf(name: string): HTMLElement {
  const element = within(screen.getByRole('grid', { name: 'Assets' }))
    .getByText(name)
    .closest<HTMLElement>('[data-index]');
  if (element === null) throw new Error(`no item for ${name}`);
  return element;
}

it('the title count comes from an unfiltered limit-1 call', async () => {
  const items = many(3);
  const api = install({ 'assets:list': listOf(items, 12) });
  render(<Harness initial={{ ...INITIAL, filters: { ...NO_FILTERS, status: 'in_review' } }} />);
  await screen.findByText('Asset 0');
  await waitFor(() => expect(screen.getByRole('heading', { level: 2, name: /Assets/ }).textContent).toBe('Assets12'));
  expect(listRequests(api)).toContainEqual({ limit: 1, offset: 0 });
  expect(listRequests(api)).toContainEqual({ limit: 60, offset: 0, status: 'in_review' });
  expect(screen.getByText('3 assets')).toBeTruthy();
});

it('typing searches after 250 ms and old tiles stay until the new page arrives', async () => {
  const oak = assetSummary({ name: 'Oak tree', typeId: TYPE.id });
  const pine = assetSummary({ name: 'Pine', typeId: TYPE.id });
  const later = deferred<{ items: AssetSummary[]; total: number }>();
  const api = install({
    'assets:list': (request) => (request.query === 'pine' ? later.promise : listOf([oak])(request)),
  });
  render(<Harness />);
  await screen.findByText('Oak tree');
  await waitFor(() => expect(screen.getByRole('heading', { level: 2, name: /Assets/ }).textContent).toBe('Assets1'));
  const tile = itemOf('Oak tree');

  vi.useFakeTimers();
  const search = screen.getByRole('searchbox', { name: 'Search assets' });
  for (const text of ['p', 'pi', 'pin', 'pine ']) fireEvent.change(search, { target: { value: text } });
  act(() => vi.advanceTimersByTime(249));
  expect(listRequests(api).some((r) => r.query !== undefined)).toBe(false);
  act(() => vi.advanceTimersByTime(1));
  expect(listRequests(api).filter((r) => r.query !== undefined)).toEqual([{ limit: 60, offset: 0, query: 'pine' }]);

  // The old tile stays, the same element: the view is not remounted before the new page arrives.
  expect(itemOf('Oak tree')).toBe(tile);
  await act(async () => later.resolve(pageOf([pine])));
  expect(screen.getByText('Pine')).toBeTruthy();
  expect(screen.queryByText('Oak tree')).toBeNull();
  expect(
    listRequests(api)
      .filter((r) => r.query !== undefined)
      .map((r) => r.query),
  ).toEqual(['pine']);
});

it('a single click and Enter open an asset; there is no Selection column', async () => {
  const user = userEvent.setup();
  const oak = assetSummary({ name: 'Oak tree', typeId: TYPE.id });
  const pine = assetSummary({ name: 'Pine', typeId: TYPE.id });
  const onOpen = vi.fn();
  install({ 'assets:list': listOf([oak, pine]) });
  render(<Harness onOpen={onOpen} />);
  await screen.findByText('Oak tree');
  expect(screen.queryByRole('complementary')).toBeNull();
  expect(screen.queryByRole('heading', { name: 'Selection' })).toBeNull();

  await user.click(itemOf('Oak tree'));
  expect(onOpen).toHaveBeenCalledTimes(1);
  expect(onOpen).toHaveBeenLastCalledWith(oak.id);
  expect(itemOf('Oak tree').getAttribute('aria-selected')).toBe('false');

  itemOf('Pine').focus();
  await user.keyboard('{Enter}');
  expect(onOpen).toHaveBeenCalledTimes(2);
  expect(onOpen).toHaveBeenLastCalledWith(pine.id);
});

it('a tile shows the number of its files in the corner', async () => {
  const one = assetSummary({ name: 'One', typeId: TYPE.id, fileCount: 1 });
  const three = assetSummary({ name: 'Three', typeId: TYPE.id, fileCount: 3 });
  install({ 'assets:list': listOf([one, three]) });
  render(<Harness />);
  await screen.findByText('One');
  expect(within(itemOf('One')).getByLabelText('1 file').textContent).toBe('1 file');
  expect(within(itemOf('Three')).getByLabelText('3 files').textContent).toBe('3 files');
});

it('arrow keys move the focus and leave the selection alone', async () => {
  const user = userEvent.setup();
  const items = many(20);
  install({ 'assets:list': listOf(items) });
  render(<Harness />);
  await screen.findByText('Asset 0');
  itemOf('Asset 0').focus();

  await user.keyboard('{ArrowRight}');
  expect(document.activeElement).toBe(itemOf('Asset 1'));
  expect(itemOf('Asset 1').getAttribute('aria-selected')).toBe('false');

  // 1280 px wide: four columns of 280 + 16.
  await user.keyboard('{ArrowDown}');
  expect(document.activeElement).toBe(itemOf('Asset 5'));
  expect(itemOf('Asset 5').getAttribute('aria-selected')).toBe('false');
  expect(screen.queryByText(/ selected$/)).toBeNull();

  // Roving tab index: only the active tile is reachable with Tab.
  const tabbable = screen.getAllByRole('gridcell').filter((cell) => cell.tabIndex === 0);
  expect(tabbable).toEqual([itemOf('Asset 5')]);
});

const PROVIDER = providerView({ promptModel: null });
const ANALYSIS: FakeHandlers = {
  ...fakeProviders(
    { providers: [PROVIDER], lastUsedId: PROVIDER.id },
    { [PROVIDER.id]: { ok: true, models: [{ name: 'vision-a', vision: true }] } },
  ).handlers,
  'analysis:preview': () => ({ analysable: 3, alreadyAnalysed: 0, alreadyQueued: 0, notAnalysable: 0 }),
  'analysis:enqueue': () => ({
    enqueued: 3,
    skipped: { notFound: 0, notAnalysable: 0, alreadyQueued: 0, alreadyAnalysed: 0 },
  }),
};

function renderWithProvider(initial: AssetListState = INITIAL) {
  return render(
    <ProviderSettingsProvider>
      <AnalysisPromptsProvider>
        <Harness initial={initial} />
      </AnalysisPromptsProvider>
    </ProviderSettingsProvider>,
  );
}

it('Analyse all starts the current asset filter and shows the outcome', async () => {
  const user = userEvent.setup();
  const api = install({ 'assets:list': listOf(many(2)), ...ANALYSIS });
  renderWithProvider({ ...INITIAL, filters: { ...NO_FILTERS, status: 'in_review', tagNames: ['oak'] } });
  await screen.findByText('Asset 0');
  await openGalleryProcess();
  await user.click(screen.getByRole('menuitem', { name: 'Analyse all' }));
  await screen.findByRole('dialog', { name: 'Analyse' });
  await waitFor(() =>
    expect((screen.getByRole('button', { name: 'Start' }) as HTMLButtonElement).disabled).toBe(false),
  );
  expect(api.calls.find((c) => c.channel === 'analysis:preview')?.request).toEqual({
    target: { kind: 'assetFilter', filter: { status: 'in_review', tagNames: ['oak'] } },
    model: 'vision-a',
    providerId: PROVIDER.id,
  });
  await user.click(screen.getByRole('button', { name: 'Start' }));
  expect(within(await screen.findByRole('status')).getByText('3 queued')).toBeTruthy();
});

it('Analyse all carries every gallery filter into the asset filter target', async () => {
  const user = userEvent.setup();
  const api = install({ 'assets:list': listOf(many(2)), ...ANALYSIS });
  const filters = {
    typeId: TYPE.id,
    status: 'in_review' as const,
    projectId: 'project-1',
    query: '  oak  ',
    tagNames: ['oak'],
    fileRole: 'reference' as const,
    fileKind: '' as const,
  };
  renderWithProvider({ ...INITIAL, filters });
  await screen.findByText('Asset 0');
  await openGalleryProcess();
  await user.click(screen.getByRole('menuitem', { name: 'Analyse all' }));
  await screen.findByRole('dialog', { name: 'Analyse' });
  await waitFor(() => expect(api.calls.some((c) => c.channel === 'analysis:preview')).toBe(true));
  expect(api.calls.find((c) => c.channel === 'analysis:preview')?.request).toEqual({
    target: {
      kind: 'assetFilter',
      filter: {
        typeId: TYPE.id,
        status: 'in_review',
        projectId: 'project-1',
        query: 'oak',
        tagNames: ['oak'],
        fileRole: 'reference',
      },
    },
    model: 'vision-a',
    providerId: PROVIDER.id,
  });
});

it('without a configured provider Analyse all is disabled', async () => {
  const oak = assetSummary({ name: 'Oak tree', typeId: TYPE.id });
  install({
    'assets:list': listOf([oak]),
    ...ANALYSIS,
    ...fakeProviders().handlers,
  });
  renderWithProvider();
  await screen.findByText('Oak tree');
  await openGalleryProcess();
  const all = screen.getByRole('menuitem', { name: 'Analyse all' }) as HTMLButtonElement;
  await waitFor(() => expect(all.title).toBe(JOB_ERROR_MESSAGES.provider_not_configured));
  expect(all.getAttribute('aria-disabled')).toBe('true');
});

it('the table view shows the columns and keeps the selection rules', async () => {
  const user = userEvent.setup();
  const onOpen = vi.fn();
  const oak = assetSummary({
    name: 'Oak tree',
    typeId: TYPE.id,
    workflowProgress: { done: 2, total: 5 },
    tags: [tagOf('Oak')],
    coverTags: [tagOf('Bark')],
  });
  install({ 'assets:list': listOf([oak]) });
  try {
    render(<Harness onOpen={onOpen} />);
    await screen.findByText('Oak tree');
    await user.click(screen.getByRole('button', { name: 'Show as table' }));
    expect(screen.getByRole('button', { name: 'Show as table' }).getAttribute('aria-pressed')).toBe('true');
    expect(window.localStorage.getItem('assetforge.assets.view')).toBe('table');
    const headers = screen.getAllByRole('columnheader').map((h) => h.textContent);
    expect(headers).toEqual(['', '', 'Name', 'Type', 'Status', 'Progress', 'Asset tags', 'Image tags', 'Last change']);
    const row = itemOf('Oak tree');
    expect(row.getAttribute('role')).toBe('row');
    expect(within(row).getByText('2 / 5')).toBeTruthy();
    expect(within(row).getByLabelText('Asset tags').textContent).toContain('Oak');
    expect(within(row).getByRole('img', { name: 'Image tags' }).parentElement!.textContent).toContain('Bark');
    await user.click(within(row).getByRole('checkbox', { name: 'Select Oak tree' }));
    expect(row.getAttribute('aria-selected')).toBe('true');
    expect(onOpen).not.toHaveBeenCalled();
    await user.keyboard('{Enter}');
    expect(onOpen).toHaveBeenCalledWith(oak.id);
    await user.click(row);
    expect(onOpen).toHaveBeenCalledTimes(2);
  } finally {
    window.localStorage.clear();
  }
});

it('tiles separate cover file tags from asset tags', async () => {
  const oak = assetSummary({ name: 'Oak tree', typeId: TYPE.id, tags: [tagOf('Oak')], coverTags: [tagOf('Bark')] });
  install({ 'assets:list': listOf([oak]) });
  render(<Harness />);
  await screen.findByText('Oak tree');
  const tile = itemOf('Oak tree');
  const imageTags = within(tile).getByRole('img', { name: 'Image tags' }).parentElement!;
  const assetTags = within(tile).getByLabelText('Asset tags');
  expect(imageTags.textContent).toContain('Bark');
  expect(imageTags.textContent).not.toContain('Oak');
  expect(assetTags.textContent).toContain('Oak');
  expect(assetTags.textContent).not.toContain('Bark');
  expect(within(tile).getByLabelText('Type Tree').textContent).toBe('Tree');
  expect(within(tile).getByLabelText('Status Draft').textContent).toBe('Draft');
});

it('tags that matched the tag filter are highlighted', async () => {
  const oak = assetSummary({
    name: 'Oak tree',
    typeId: TYPE.id,
    tags: [tagOf('Oak'), tagOf('Tall')],
    coverTags: [tagOf('Bark')],
    matchedTags: [
      { name: 'oak', displayName: 'Oak', onAsset: true, onFiles: false },
      { name: 'bark', displayName: 'Bark', onAsset: false, onFiles: true },
    ],
  });
  install({ 'assets:list': listOf([oak]) });
  render(<Harness initial={{ ...INITIAL, filters: { ...NO_FILTERS, tagNames: ['oak', 'bark'] } }} />);
  await screen.findByText('Oak tree');
  const tile = itemOf('Oak tree');
  const matched = [...tile.querySelectorAll('[data-matched]')].map((chip) => chip.textContent);
  expect(matched.sort()).toEqual(['Bark', 'Oak']);
});

it('list state round trip keeps filters, selection and scroll offset', async () => {
  const user = userEvent.setup();
  const items = many(200);
  const onState = vi.fn();
  const api = install({ 'assets:list': listOf(items) });
  const { unmount } = render(<Harness onState={onState} />);
  await screen.findByText('Asset 0');

  await user.type(screen.getByRole('searchbox', { name: 'Search assets' }), 'oak');
  await openFileFilters();
  await user.type(screen.getByRole('combobox', { name: 'Tags' }), 'Bark{Enter}');
  const expected = { limit: 60, offset: 0, query: 'oak', tagNames: ['bark'] };
  await waitFor(() => expect(listRequests(api).at(-1)).toEqual(expected));
  // The last request only proves it was sent: wait until the list has settled on the new page,
  // so the click cannot hit a stale tile that is about to be replaced.
  await waitFor(() => expect(document.querySelector('[aria-busy]')).toBeNull());
  await screen.findByText('Asset 2');
  await user.click(within(itemOf('Asset 2')).getByRole('checkbox', { name: 'Select Asset 2' }));
  await waitFor(() => expect(itemOf('Asset 2').getAttribute('aria-selected')).toBe('true'));

  const grid = screen.getByRole('grid', { name: 'Assets' });
  Object.defineProperty(grid, 'scrollTop', { configurable: true, value: 4400 });
  fireEvent.scroll(grid);
  unmount();
  const saved = onState.mock.lastCall![0] as AssetListState;
  expect(saved).toEqual({
    filters: { ...NO_FILTERS, query: 'oak', tagNames: ['bark'], tagLabels: { bark: 'Bark' } },
    scrollOffset: 4400,
    openedIndex: null,
    selection: { selected: new Map([[items[2]!.id, items[2]!]]), anchor: 2 },
  });

  api.calls.length = 0;
  render(<Harness initial={saved} />);
  await waitFor(() => expect(listRequests(api)).toContainEqual({ ...expected, offset: 60 }));
  expect(listRequests(api)).toContainEqual(expected);
  expect((screen.getByRole('searchbox', { name: 'Search assets' }) as HTMLInputElement).value).toBe('oak');
  expect(screen.getByText('Bark')).toBeTruthy();
  expect(await screen.findByText('1 selected')).toBeTruthy();
  // Row 13 of 336 px is at the top: tile 65 is rendered, tile 2 is not.
  expect(screen.getByText('Asset 65')).toBeTruthy();
  expect(screen.queryByText('Asset 2', { selector: '[role=gridcell] *' })).toBeNull();
});

it('opening an asset keeps its index and focuses it on return', async () => {
  const user = userEvent.setup();
  const items = many(20);
  const onState = vi.fn();
  install({ 'assets:list': listOf(items) });
  const { unmount } = render(<Harness onState={onState} onOpen={() => {}} />);
  await screen.findByText('Asset 7');
  await user.click(itemOf('Asset 7'));
  const saved = onState.mock.lastCall![0] as AssetListState;
  expect(saved.openedIndex).toBe(7);
  expect(saved.selection.selected.size).toBe(0);
  unmount();
  expect(onState.mock.lastCall![0]).toEqual(saved);

  render(<Harness initial={saved} />);
  await waitFor(() => expect(document.activeElement).toBe(itemOf('Asset 7')));
  expect(itemOf('Asset 7').getAttribute('aria-selected')).toBe('false');
});

it('empty library, no result and boot failure states', async () => {
  const user = userEvent.setup();
  const api = install({ 'assets:list': listOf([]) });
  const { unmount } = render(<Harness />);
  expect(await screen.findByText('No assets')).toBeTruthy();
  expect(screen.getByRole('button', { name: /New asset/ })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Clear filters' })).toBeNull();
  unmount();

  const second = render(<Harness initial={{ ...INITIAL, filters: { ...NO_FILTERS, status: 'archived' } }} />);
  expect(await screen.findByText('No matching assets')).toBeTruthy();
  expect(screen.queryByText('No assets')).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Clear filters' }));
  expect(await screen.findByText('No assets')).toBeTruthy();
  expect(listRequests(api).at(-1)).toEqual({ limit: 60, offset: 0 });
  second.unmount();

  let fail = true;
  install({
    'assets:list': (request) => {
      if (fail && request.limit === 60) throw fakeError('storage_full');
      return listOf([assetSummary({ name: 'Back', typeId: TYPE.id })])(request);
    },
  });
  render(<Harness />);
  const retry = await screen.findByRole('button', { name: 'Retry' });
  // The failure is named beside Retry.
  expect(screen.getByText('There is not enough free space in this folder.').getAttribute('role')).toBe('alert');
  fail = false;
  await user.click(retry);
  expect(await screen.findByText('Back')).toBeTruthy();
});

it('a failed page shows a Retry slot in the gallery', async () => {
  const user = userEvent.setup();
  const items = many(200);
  let fail = true;
  install({
    'assets:list': (request) => {
      if (fail && request.offset === 60) throw fakeError('storage_full');
      return listOf(items)(request);
    },
  });
  render(<Harness initial={{ ...INITIAL, scrollOffset: 4400 }} />);
  const retry = await screen.findByRole('button', { name: 'Retry' });
  // The slot names the failure beside Retry.
  expect(within(retry.parentElement!).getByText('There is not enough free space in this folder.')).toBeTruthy();
  fail = false;
  await user.click(retry);
  expect(await screen.findByText('Asset 65')).toBeTruthy();
});

it('a failed page in the table view names the failure beside Retry', async () => {
  const items = many(200);
  install({
    'assets:list': (request) => {
      if (request.offset === 60) throw fakeError('storage_full');
      return listOf(items)(request);
    },
  });
  window.localStorage.setItem('assetforge.assets.view', 'table');
  try {
    render(<Harness initial={{ ...INITIAL, scrollOffset: 60 * 48 }} />);
    const retry = await screen.findByRole('button', { name: 'Retry' });
    const cell = retry.closest<HTMLElement>('[role=gridcell]')!;
    expect(within(cell).getByText('There is not enough free space in this folder.')).toBeTruthy();
  } finally {
    window.localStorage.clear();
  }
});

it('a failing library count shows its error in the toolbar', async () => {
  const oak = assetSummary({ name: 'Oak tree', typeId: TYPE.id });
  install({
    'assets:list': (request) => {
      if (request.limit === 1 && Object.keys(request).length === 2) throw fakeError('invalid_operation');
      return listOf([oak])(request);
    },
  });
  render(<Harness />);
  await screen.findByText('Oak tree');
  expect((await screen.findByRole('alert')).textContent).toContain('invalid_operation');
});

it('two loads failing with the same message show it once', async () => {
  const oak = assetSummary({ name: 'Oak tree', typeId: TYPE.id });
  install({
    'assetTypes:list': () => {
      throw fakeError('invalid_operation');
    },
    'assets:list': (request) => {
      if (request.limit === 1 && Object.keys(request).length === 2) throw fakeError('invalid_operation');
      return listOf([oak])(request);
    },
  });
  render(<Harness />);
  await screen.findByText('Oak tree');
  await waitFor(() => expect(screen.getAllByText('invalid_operation')).toHaveLength(1));
  // Both loads have answered by now, and still one line.
  await act(async () => {});
  expect(screen.getAllByRole('alert')).toHaveLength(1);
});

it('New asset creates an asset in a dialog and opens it', async () => {
  const user = userEvent.setup();
  const onOpen = vi.fn();
  const created = assetSummary({ name: 'Birch', typeId: TYPE.id });
  const api = install({
    'assets:list': listOf([]),
    'assets:create': ({ name, typeId }) => ({ ...created, name, typeId }),
  });
  render(<Harness onOpen={onOpen} />);
  await screen.findByText('No assets');
  const trigger = screen.getByRole('button', { name: /New asset/ });
  await user.click(trigger);
  const dialog = document.querySelector('dialog')!;
  expect(dialog.open).toBe(true);
  const name = within(dialog).getByRole('textbox', { name: 'Asset name' });
  expect(document.activeElement).toBe(name);
  expect((within(dialog).getByRole('combobox', { name: 'Asset type' }) as HTMLSelectElement).value).toBe(TYPE.id);
  await user.type(name, ' Birch {Enter}');
  await waitFor(() => expect(onOpen).toHaveBeenCalledWith(created.id));
  expect(api.calls.find((c) => c.channel === 'assets:create')?.request).toEqual({ name: 'Birch', typeId: TYPE.id });
});

it('New asset loads the asset types again when their load failed', async () => {
  const user = userEvent.setup();
  let failing = true;
  const api = install({
    'assets:list': listOf([]),
    'assetTypes:list': () => {
      if (failing) throw fakeError('invalid_operation');
      return [TYPE];
    },
  });
  render(<Harness />);
  await screen.findByText('No assets');
  await screen.findByRole('alert');
  failing = false;
  await user.click(screen.getByRole('button', { name: /New asset/ }));
  const dialog = document.querySelector('dialog')!;
  const select = within(dialog).getByRole('combobox', { name: 'Asset type' }) as HTMLSelectElement;
  await waitFor(() => expect(select.value).toBe(TYPE.id));
  expect(api.calls.filter((c) => c.channel === 'assetTypes:list')).toHaveLength(2);
});

it('the New asset dialog names a failed load of the asset types and retries it', async () => {
  const user = userEvent.setup();
  let failures = 2;
  install({
    'assets:list': listOf([]),
    'assetTypes:list': () => {
      if (failures > 0) {
        failures -= 1;
        throw fakeError('invalid_operation');
      }
      return [TYPE];
    },
  });
  render(<Harness />);
  await screen.findByText('No assets');
  await screen.findByRole('alert');
  await user.click(screen.getByRole('button', { name: /New asset/ }));
  const dialog = document.querySelector('dialog')!;
  await waitFor(() => expect(failures).toBe(0));
  expect((await within(dialog).findByRole('alert')).textContent).toBe('invalid_operation');
  expect((within(dialog).getByRole('button', { name: 'Create' }) as HTMLButtonElement).disabled).toBe(true);
  await user.click(within(dialog).getByRole('button', { name: 'Retry' }));
  const select = within(dialog).getByRole('combobox', { name: 'Asset type' }) as HTMLSelectElement;
  await waitFor(() => expect(select.value).toBe(TYPE.id));
  expect(within(dialog).queryByRole('alert')).toBeNull();
});

it('a failed create shows the error in the dialog and Cancel returns focus', async () => {
  const user = userEvent.setup();
  install({
    'assets:list': listOf([]),
    'assets:create': () => {
      throw fakeError('invalid_operation');
    },
  });
  render(<Harness />);
  await screen.findByText('No assets');
  const trigger = screen.getByRole('button', { name: /New asset/ });
  await user.click(trigger);
  const dialog = document.querySelector('dialog')!;
  await user.type(within(dialog).getByRole('textbox', { name: 'Asset name' }), 'Birch{Enter}');
  expect((await within(dialog).findByRole('alert')).textContent).toBe('invalid_operation');
  await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
  expect(dialog.open).toBe(false);
  expect(document.activeElement).toBe(trigger);
});

/** The gallery inside a `TagsProvider` whose renames rewrite the filters, as the workspace shell does. */
function RenamingHarness(props: { initial: AssetListState }) {
  const [state, setState] = useState(props.initial);
  const [files, setFiles] = useState(NO_GALLERY_FILES);
  return (
    <TagsProvider onRenamed={(change) => setState((s) => ({ ...s, filters: renameInFilters(s.filters, change) }))}>
      <RenameTrigger tag={{ name: 'front view', displayName: 'Front View' }} />
      <AssetsScreen state={state} onStateChange={setState} files={files} onFilesChange={setFiles} onOpen={() => {}} />
    </TagsProvider>
  );
}

it('a rename switches a tag filter on the old name to the new one and reloads', async () => {
  const user = userEvent.setup();
  const api = install({ 'assets:list': listOf(many(2)), ...renameHandlers({ 'front view': 'Front View' }) });
  render(<RenamingHarness initial={{ ...INITIAL, filters: { ...NO_FILTERS, tagNames: ['front view'] } }} />);
  expect(await screen.findByRole('button', { name: 'Remove front view' })).toBeTruthy();
  await renameThroughDialog(user, 'Front View', 'front');
  await waitFor(() => expect(listRequests(api).some((r) => r.tagNames?.join() === 'front')).toBe(true));
  expect(screen.getByRole('button', { name: 'Remove front' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Remove front view' })).toBeNull();
});

it('a tag filter chip shows its display name and keeps the renamed one', async () => {
  const user = userEvent.setup();
  install({ 'assets:list': listOf(many(2)), ...renameHandlers({ 'front view': 'Front View' }) });
  const filters = { ...NO_FILTERS, tagNames: ['front view'], tagLabels: { 'front view': 'Front View' } };
  render(<RenamingHarness initial={{ ...INITIAL, filters }} />);
  expect(await screen.findByRole('button', { name: 'Remove Front View' })).toBeTruthy();
  await renameThroughDialog(user, 'Front View', 'Front');
  expect(await screen.findByRole('button', { name: 'Remove Front' })).toBeTruthy();
});

it('a merge into a name the filter already holds leaves one chip', async () => {
  const user = userEvent.setup();
  const api = install({
    'assets:list': listOf(many(2)),
    ...renameHandlers({ 'front view': 'Front View', front: 'Front' }),
  });
  render(<RenamingHarness initial={{ ...INITIAL, filters: { ...NO_FILTERS, tagNames: ['front view', 'front'] } }} />);
  expect(await screen.findByRole('button', { name: 'Remove front view' })).toBeTruthy();
  await renameThroughDialog(user, 'Front View', 'front');
  await waitFor(() => expect(listRequests(api).some((r) => r.tagNames?.join() === 'front')).toBe(true));
  // The merge keeps the display name of the existing tag.
  expect(screen.getAllByRole('button', { name: 'Remove Front' })).toHaveLength(1);
  expect(screen.queryByRole('button', { name: 'Remove front view' })).toBeNull();
});

it('a rename of a tag outside the filter still reloads the gallery', async () => {
  const user = userEvent.setup();
  const api = install({ 'assets:list': listOf(many(2)), ...renameHandlers({ 'front view': 'Front View' }) });
  render(<RenamingHarness initial={INITIAL} />);
  await screen.findByText('Asset 0');
  const before = listRequests(api).length;
  await renameThroughDialog(user, 'Front View', 'Side');
  await waitFor(() => expect(listRequests(api).length).toBeGreaterThan(before));
  expect(screen.getByText('Asset 0')).toBeTruthy();
});

it('the file type filter offers Video and lists the video files of all assets', async () => {
  const api = install({ 'assets:list': listOf(many(2)), 'files:list': () => pageOf([]) });
  render(<Harness />);
  await screen.findByText('Asset 0');
  const select = screen.getByRole('combobox', { name: 'File type' });
  expect(
    within(select)
      .getAllByRole('option')
      .map((o) => o.textContent),
  ).toEqual(['Assets', 'Image', 'Video', '3D model', 'Document', 'Other']);
  await userEvent.setup().selectOptions(select, 'Video');
  await waitFor(() =>
    expect(api.calls.filter((c) => c.channel === 'files:list').at(-1)?.request).toEqual({
      limit: 60,
      offset: 0,
      scope: { kind: 'all' },
      kind: 'video',
      asset: {},
    }),
  );
  expect(screen.queryByRole('grid', { name: 'Assets' })).toBeNull();
});

it('the project filter searches projects by the typed text, shows the pick as a chip and clears it', async () => {
  const user = userEvent.setup();
  const forest = projectSummary({ name: 'Forest' });
  const api = install({
    'assets:list': listOf(many(2)),
    'projects:list': ({ query }) => pageOf(query === 'fo' ? [forest] : []),
    'projects:get': () => forest,
  });
  render(<Harness />);
  await openFileFilters();
  await user.type(await screen.findByRole('combobox', { name: 'Project' }), 'fo');
  await user.click(await screen.findByRole('option', { name: 'Forest' }));
  await waitFor(() => expect(listRequests(api).at(-1)).toEqual({ limit: 60, offset: 0, projectId: forest.id }));
  expect(screen.queryByRole('combobox', { name: 'Project' })).toBeNull();
  const projectRequests = api.calls
    .filter((c) => c.channel === 'projects:list')
    .map((c) => c.request as { limit: number });
  expect(projectRequests.every((request) => request.limit < 200)).toBe(true);
  await user.click(screen.getByRole('button', { name: 'Remove project Forest' }));
  await waitFor(() => expect(listRequests(api).at(-1)).toEqual({ limit: 60, offset: 0 }));
  expect(screen.getByRole('combobox', { name: 'Project' })).toBeTruthy();
});

it('a project filter naming a deleted project shows a fallback name and stays removable', async () => {
  const api = install({
    'assets:list': listOf(many(2)),
    'projects:list': () => pageOf([]),
    'projects:get': () => {
      throw fakeError('not_found', 'This project does not exist');
    },
  });
  render(<Harness initial={{ ...INITIAL, filters: { ...NO_FILTERS, projectId: 'gone' } }} />);
  const remove = await screen.findByRole('button', { name: 'Remove project Deleted project' });
  expect(screen.getByText('Deleted project')).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
  await userEvent.setup().click(remove);
  await waitFor(() => expect(listRequests(api).at(-1)).toEqual({ limit: 60, offset: 0 }));
  await openFileFilters();
  expect(screen.getByRole('combobox', { name: 'Project' })).toBeTruthy();
});

it('a project filter whose project cannot be read shows a fallback name with the reason as tooltip', async () => {
  install({
    'assets:list': listOf(many(2)),
    'projects:list': () => pageOf([]),
    'projects:get': () => {
      throw fakeError('storage_unreachable', 'unreachable');
    },
  });
  render(<Harness initial={{ ...INITIAL, filters: { ...NO_FILTERS, projectId: 'unread' } }} />);
  expect(await screen.findByRole('button', { name: 'Remove project Project not readable' })).toBeTruthy();
  expect(screen.getByText('Project not readable').getAttribute('title')).toBe(
    'The folder cannot be reached. Check that the drive or network share is available.',
  );
});

it('a project filter from the list state shows the project name even when no page holds it', async () => {
  const forest = projectSummary({ name: 'Forest' });
  const api = install({
    'assets:list': listOf(many(2)),
    'projects:list': () => pageOf([]),
    'projects:get': () => forest,
  });
  render(<Harness initial={{ ...INITIAL, filters: { ...NO_FILTERS, projectId: forest.id } }} />);
  expect(await screen.findByRole('button', { name: 'Remove project Forest' })).toBeTruthy();
  expect(api.calls.filter((c) => c.channel === 'projects:get').map((c) => c.request)).toEqual([{ id: forest.id }]);
});

const CAPTIONS: FakeHandlers = {
  ...ANALYSIS,
  'captions:preview': () => ({
    toCaption: 3,
    toReplace: 0,
    toPropose: 0,
    alreadyCaptioned: 0,
    alreadyQueued: 0,
    notAnalysable: 0,
  }),
};

const captionPreviewOf = (api: ReturnType<typeof installFakeApi>) =>
  api.calls.find((c) => c.channel === 'captions:preview')?.request;

it('Caption all opens the caption start dialog for the current asset filter', async () => {
  const user = userEvent.setup();
  const api = install({ 'assets:list': listOf(many(2)), ...CAPTIONS });
  renderWithProvider({ ...INITIAL, filters: { ...NO_FILTERS, status: 'in_review', tagNames: ['oak'] } });
  await screen.findByText('Asset 0');
  await openGalleryProcess();
  const all = screen.getByRole('menuitem', { name: 'Caption all' });
  expect(all.title).toBe('Write captions for the images of the assets in this list');
  await user.click(all);
  await screen.findByRole('dialog', { name: 'Caption' });
  await waitFor(() => expect(captionPreviewOf(api)).toBeDefined());
  expect(captionPreviewOf(api)).toMatchObject({
    target: { kind: 'assetFilter', filter: { status: 'in_review', tagNames: ['oak'] } },
    providerId: PROVIDER.id,
  });
});

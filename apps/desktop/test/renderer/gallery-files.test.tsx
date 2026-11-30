import { openGalleryProcess } from './gallery-flow';
import { openFileFilters } from './file-filter-flow';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState, type SetStateAction } from 'react';
import type {
  AssetDetail,
  AssetSummary,
  AssetType,
  FileRecord,
  IpcRequest,
  TagAssignment,
} from '@assetforge/contracts';
import { expect, it, vi } from 'vitest';
import { AnalysisPromptsProvider } from '../../src/renderer/src/analysis-prompts-context';
import { NO_GALLERY_FILES, type GalleryFilesState } from '../../src/renderer/src/gallery-file-view';
import { NO_FILTERS, renameInFilters, type AssetFilters, type AssetListState } from '../../src/renderer/src/list-state';
import { ProviderSettingsProvider } from '../../src/renderer/src/provider-context';
import { AssetsScreen } from '../../src/renderer/src/screens/AssetsScreen';
import { NO_SELECTION } from '../../src/renderer/src/selection';
import { TagsProvider } from '../../src/renderer/src/tags-context';
import { fakeProviders, installFakeApi, providerView, type FakeHandlers } from './fake-api';
import { assetSummary, fileRecord, nextId, pageOf, tagOf } from './fixtures';
import { renameHandlers, renameThroughDialog, RenameTrigger } from './rename-flow';

// The gallery's file view: with a file kind chosen the gallery lists the matching files of all assets.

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
const OAK = assetSummary({ name: 'Oak', typeId: TYPE.id });

/** The asset list state with some filters set. */
function withFilters(filters: Partial<AssetFilters>): AssetListState {
  return { ...INITIAL, filters: { ...NO_FILTERS, ...filters } };
}

type AssetListRequest = IpcRequest<'assets:list'>;
type FileListRequest = IpcRequest<'files:list'>;

function assetsOf(items: AssetSummary[]) {
  return (request: AssetListRequest) =>
    pageOf(items.slice(request.offset, request.offset + request.limit), items.length);
}

function filesOf(items: FileRecord[]) {
  return (request: FileListRequest) => {
    const ids = request.ids;
    const chosen = ids === undefined ? items : items.filter((file) => ids.includes(file.id));
    return pageOf(chosen.slice(request.offset, request.offset + request.limit), chosen.length);
  };
}

/** Files of the asset Oak, named `File <i>.png`. */
function manyFiles(count: number): FileRecord[] {
  return Array.from({ length: count }, (_, i) =>
    fileRecord({ originalName: `File ${i}.png`, assetId: OAK.id, assetName: OAK.name, role: 'reference' }),
  );
}

function manyAssets(count: number): AssetSummary[] {
  return Array.from({ length: count }, (_, i) => assetSummary({ name: `Asset ${i}`, typeId: TYPE.id }));
}

function install(handlers: FakeHandlers) {
  return installFakeApi({
    'assetTypes:list': () => [TYPE],
    'projects:list': () => pageOf([]),
    'assignments:listByAsset': () => [],
    'tags:suggest': () => [],
    'assets:list': assetsOf([OAK]),
    'files:list': filesOf(manyFiles(2)),
    ...handlers,
  });
}

function callsOf(api: ReturnType<typeof install>, channel: string) {
  return api.calls.filter((c) => c.channel === channel).map((c) => c.request);
}

interface HarnessProps {
  initial?: AssetListState;
  files?: GalleryFilesState;
  onState?(state: AssetListState): void;
  onFiles?(files: GalleryFilesState): void;
  onOpen?(id: string): void;
}

function Harness(props: HarnessProps) {
  const [state, setState] = useState(props.initial ?? INITIAL);
  const [files, setFiles] = useState(props.files ?? NO_GALLERY_FILES);
  return (
    <div className="flex h-[800px] flex-col">
      <AssetsScreen
        state={state}
        onStateChange={(next) => {
          props.onState?.(next);
          setState(next);
        }}
        files={files}
        onFilesChange={(change: SetStateAction<GalleryFilesState>) =>
          setFiles((current) => {
            const next = typeof change === 'function' ? change(current) : change;
            props.onFiles?.(next);
            return next;
          })
        }
        onOpen={props.onOpen ?? (() => {})}
      />
    </div>
  );
}

const PROVIDER = providerView({ promptModel: null });
const ANALYSIS: FakeHandlers = {
  ...fakeProviders(
    { providers: [PROVIDER], lastUsedId: PROVIDER.id },
    { [PROVIDER.id]: { ok: true, models: [{ name: 'vision-a', vision: true }] } },
  ).handlers,
  'analysis:preview': () => ({ analysable: 3, alreadyAnalysed: 0, alreadyQueued: 0, notAnalysable: 0 }),
};

function fileList(): HTMLElement {
  return screen.getByRole('listbox', { name: 'Files' });
}

/** The tile that shows the file `name`. */
function tile(name: string): HTMLElement {
  const element = within(fileList()).getByText(name).closest<HTMLElement>('[data-index]');
  if (element === null) throw new Error(`no tile for ${name}`);
  return element;
}

function boxOf(name: string): HTMLElement {
  return within(tile(name)).getByRole('checkbox', { name: `Select ${name}` });
}

it('a chosen kind shows file tiles and no asset tiles, without the Selection column', async () => {
  install({});
  render(<Harness initial={withFilters({ fileKind: 'image' })} />);
  expect(await within(await screen.findByRole('listbox', { name: 'Files' })).findByText('File 0.png')).toBeTruthy();
  expect(screen.queryByRole('grid', { name: 'Assets' })).toBeNull();
  expect(screen.queryByRole('complementary')).toBeNull();
  // The page title and its count stay those of the library.
  expect(screen.getByRole('heading', { level: 2, name: /Assets/ })).toBeTruthy();
  expect(screen.getByText('2 files')).toBeTruthy();
});

it('Any shows the asset tiles again at their kept position', async () => {
  const user = userEvent.setup();
  const api = install({ 'assets:list': assetsOf(manyAssets(200)) });
  render(<Harness />);
  await screen.findByText('Asset 0');
  const grid = screen.getByRole('grid', { name: 'Assets' });
  Object.defineProperty(grid, 'scrollTop', { configurable: true, value: 4400 });
  fireEvent.scroll(grid);
  await screen.findByText('Asset 65');

  await user.selectOptions(screen.getByRole('combobox', { name: 'File type' }), 'Image');
  await within(await screen.findByRole('listbox', { name: 'Files' })).findByText('File 0.png');
  expect(screen.queryByRole('grid', { name: 'Assets' })).toBeNull();
  // The file view never asks the asset list for the kind.
  expect(callsOf(api, 'assets:list').some((request) => 'fileKind' in (request as object))).toBe(false);

  await user.selectOptions(screen.getByRole('combobox', { name: 'File type' }), 'Assets');
  expect(await screen.findByRole('grid', { name: 'Assets' })).toBeTruthy();
  expect(screen.queryByRole('listbox', { name: 'Files' })).toBeNull();
  // Row 13 of 336 px is at the top again: tile 65 is rendered, tile 2 is not.
  await screen.findByText('Asset 65');
  expect(screen.queryByText('Asset 2', { selector: '[role=gridcell] *' })).toBeNull();
});

/** The `assets:list` requests for list pages; the library count of the page title asks with `limit: 1`. */
function assetPageCalls(api: ReturnType<typeof install>) {
  return callsOf(api, 'assets:list').filter((request) => (request as AssetListRequest).limit !== 1);
}

it('a mount in file view asks the asset list for nothing', async () => {
  const api = install({});
  render(<Harness initial={withFilters({ fileKind: 'image' })} />);
  await screen.findByText('File 0.png');
  await waitFor(() => expect(callsOf(api, 'assets:list')).toHaveLength(1));
  expect(assetPageCalls(api)).toEqual([]);
});

it('a filter change in file view asks the asset list for nothing, and Any loads it', async () => {
  const user = userEvent.setup();
  const api = install({});
  render(<Harness initial={withFilters({ fileKind: 'image' })} />);
  await screen.findByText('File 0.png');
  await openFileFilters();
  await user.selectOptions(screen.getByRole('combobox', { name: 'Role' }), 'reference');
  await user.type(screen.getByRole('searchbox'), 'oak');
  await waitFor(() =>
    expect(callsOf(api, 'files:list').some((request) => (request as FileListRequest).asset?.query === 'oak')).toBe(
      true,
    ),
  );
  expect(assetPageCalls(api)).toEqual([]);

  await user.selectOptions(screen.getByRole('combobox', { name: 'File type' }), 'Assets');
  await within(await screen.findByRole('grid', { name: 'Assets' })).findByText('Oak');
  expect(assetPageCalls(api)).toContainEqual({ limit: 60, offset: 0, query: 'oak', fileRole: 'reference' });
});

it('the files:list request carries the mapped filter', async () => {
  const api = install({});
  render(
    <Harness
      initial={withFilters({
        typeId: TYPE.id,
        status: 'in_review',
        projectId: 'project-1',
        query: '  oak  ',
        tagNames: ['bark'],
        fileRole: 'reference',
        fileKind: 'image',
      })}
    />,
  );
  await screen.findByText('File 0.png');
  await waitFor(() =>
    expect(callsOf(api, 'files:list')).toContainEqual({
      limit: 60,
      offset: 0,
      scope: { kind: 'all' },
      kind: 'image',
      role: 'reference',
      tagNames: ['bark'],
      asset: { typeId: TYPE.id, status: 'in_review', projectId: 'project-1', query: 'oak' },
    }),
  );
});

it('without other filters the request still carries an empty asset filter, and caption and proposals apply', async () => {
  const user = userEvent.setup();
  const api = install({});
  render(<Harness initial={withFilters({ fileKind: 'video' })} />);
  await waitFor(() =>
    expect(callsOf(api, 'files:list')).toContainEqual({
      limit: 60,
      offset: 0,
      scope: { kind: 'all' },
      kind: 'video',
      asset: {},
    }),
  );
  await openFileFilters();
  await user.selectOptions(screen.getByRole('combobox', { name: 'Caption' }), 'missing');
  await user.click(screen.getByRole('button', { name: 'Proposals' }));
  await waitFor(() =>
    expect(callsOf(api, 'files:list').at(-1)).toEqual({
      limit: 60,
      offset: 0,
      scope: { kind: 'all' },
      kind: 'video',
      asset: {},
      caption: 'missing',
      hasProposal: true,
    }),
  );
});

it('the asset link opens the asset and neither opens the viewer nor changes the selection', async () => {
  const user = userEvent.setup();
  const onOpen = vi.fn();
  install({});
  render(<Harness initial={withFilters({ fileKind: 'image' })} onOpen={onOpen} />);
  await screen.findByText('File 0.png');
  await user.click(within(tile('File 0.png')).getByRole('link', { name: 'Oak' }));
  expect(onOpen).toHaveBeenCalledWith(OAK.id);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByText('1 selected')).toBeNull();
});

it('the table has an Asset column with the link', async () => {
  const user = userEvent.setup();
  const onOpen = vi.fn();
  install({});
  render(
    <Harness
      initial={withFilters({ fileKind: 'image' })}
      files={{ ...NO_GALLERY_FILES, view: 'table' }}
      onOpen={onOpen}
    />,
  );
  const table = await screen.findByRole('grid', { name: 'Files' });
  await within(table).findByText('File 0.png');
  expect(within(table).getByRole('columnheader', { name: 'Asset' })).toBeTruthy();
  await user.click(within(table).getAllByRole('link', { name: 'Oak' })[0]!);
  expect(onOpen).toHaveBeenCalledWith(OAK.id);
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('Analyse all sends a file filter target with the gallery filters', async () => {
  const user = userEvent.setup();
  const api = install(ANALYSIS);
  render(
    <ProviderSettingsProvider>
      <AnalysisPromptsProvider>
        <Harness initial={withFilters({ status: 'in_review', tagNames: ['bark'], fileKind: 'image' })} />
      </AnalysisPromptsProvider>
    </ProviderSettingsProvider>,
  );
  await screen.findByText('File 0.png');
  await openFileFilters();
  await user.selectOptions(screen.getByRole('combobox', { name: 'Caption' }), 'missing');
  await openGalleryProcess();
  await user.click(screen.getByRole('menuitem', { name: 'Analyse all' }));
  await screen.findByRole('dialog', { name: 'Analyse' });
  await waitFor(() => expect(callsOf(api, 'analysis:preview')).toHaveLength(1));
  expect(callsOf(api, 'analysis:preview')[0]).toEqual({
    target: {
      kind: 'fileFilter',
      filter: {
        scope: { kind: 'all' },
        kind: 'image',
        tagNames: ['bark'],
        caption: 'missing',
        asset: { status: 'in_review' },
      },
    },
    model: 'vision-a',
    providerId: PROVIDER.id,
  });
});

it('a run started from the selection and one started by Analyse all are reported in the same place', async () => {
  const user = userEvent.setup();
  install({
    ...ANALYSIS,
    'analysis:enqueue': () => ({
      enqueued: 2,
      skipped: { notFound: 0, notAnalysable: 0, alreadyQueued: 0, alreadyAnalysed: 0 },
    }),
  });
  render(
    <ProviderSettingsProvider>
      <AnalysisPromptsProvider>
        <Harness initial={withFilters({ fileKind: 'image' })} />
      </AnalysisPromptsProvider>
    </ProviderSettingsProvider>,
  );
  await screen.findByText('File 0.png');
  await user.click(boxOf('File 0.png'));
  await user.keyboard('{Control>}a{/Control}');
  await screen.findByText('2 selected');
  await user.click(screen.getByRole('button', { name: 'Analyse' }));
  await screen.findByRole('dialog', { name: 'Analyse' });
  await waitFor(() =>
    expect((screen.getByRole('button', { name: 'Start' }) as HTMLButtonElement).disabled).toBe(false),
  );
  await user.click(screen.getByRole('button', { name: 'Start' }));
  expect(within(await screen.findByRole('status')).getByText('2 queued')).toBeTruthy();

  await user.click(screen.getByRole('button', { name: 'Clear selection' }));
  await openGalleryProcess();
  await user.click(screen.getByRole('menuitem', { name: 'Analyse all' }));
  await screen.findByRole('dialog', { name: 'Analyse' });
  await waitFor(() =>
    expect((screen.getByRole('button', { name: 'Start' }) as HTMLButtonElement).disabled).toBe(false),
  );
  await user.click(screen.getByRole('button', { name: 'Start' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  // The second report replaces the first: one strip, not one per dialog tree.
  expect(screen.getAllByRole('status')).toHaveLength(1);
});

it('Caption all is blocked while the caption proposal filter is on', async () => {
  const user = userEvent.setup();
  install(ANALYSIS);
  render(
    <ProviderSettingsProvider>
      <AnalysisPromptsProvider>
        <Harness initial={withFilters({ fileKind: 'image' })} />
      </AnalysisPromptsProvider>
    </ProviderSettingsProvider>,
  );
  await screen.findByText('File 0.png');
  await openFileFilters();
  await user.selectOptions(screen.getByRole('combobox', { name: 'Caption' }), 'proposal');
  await openGalleryProcess();
  expect(screen.getByRole('menuitem', { name: 'Caption all' }).getAttribute('aria-disabled')).toBe('true');
});

it('the Caption and Proposals filters show only in file view and are cleared with Any', async () => {
  const user = userEvent.setup();
  const onState = vi.fn();
  install({});
  render(<Harness onState={onState} />);
  await screen.findByText('Oak');
  expect(screen.queryByRole('combobox', { name: 'Caption' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Proposals' })).toBeNull();

  await user.selectOptions(screen.getByRole('combobox', { name: 'File type' }), 'Image');
  await openFileFilters();
  await user.selectOptions(await screen.findByRole('combobox', { name: 'Caption' }), 'missing');
  await user.click(screen.getByRole('button', { name: 'Proposals' }));
  await user.selectOptions(screen.getByRole('combobox', { name: 'File type' }), 'Assets');
  expect(screen.queryByRole('combobox', { name: 'Caption' })).toBeNull();
  const filters = (onState.mock.lastCall![0] as AssetListState).filters;
  expect(filters.caption ?? '').toBe('');
  expect(filters.proposals ?? false).toBe(false);

  await user.selectOptions(screen.getByRole('combobox', { name: 'File type' }), 'Image');
  expect((screen.getByRole('combobox', { name: 'Caption' }) as HTMLSelectElement).value).toBe('');
});

it('the file view state survives a remount of the screen', async () => {
  const user = userEvent.setup();
  const onState = vi.fn();
  const onFiles = vi.fn();
  install({});
  const { unmount } = render(
    <Harness initial={withFilters({ fileKind: 'image' })} onState={onState} onFiles={onFiles} />,
  );
  await screen.findByText('File 0.png');
  await user.click(screen.getByRole('button', { name: 'Show as table' }));
  const table = await screen.findByRole('grid', { name: 'Files' });
  await user.click(within(table).getByRole('checkbox', { name: 'Select File 1.png' }));
  expect(screen.getByText('1 selected')).toBeTruthy();
  unmount();

  const state = onState.mock.lastCall?.[0] as AssetListState | undefined;
  const files = onFiles.mock.lastCall![0] as GalleryFilesState;
  expect(files.view).toBe('table');
  expect(files.selection.selected.size).toBe(1);
  render(<Harness initial={state ?? withFilters({ fileKind: 'image' })} files={files} />);
  expect(await within(await screen.findByRole('grid', { name: 'Files' })).findByText('File 1.png')).toBeTruthy();
  expect(screen.getByText('1 selected')).toBeTruthy();
});

it('the file view position survives opening an asset through the link and coming back', async () => {
  const user = userEvent.setup();
  const onFiles = vi.fn();
  const onOpen = vi.fn();
  const api = install({ 'files:list': filesOf(manyFiles(200)) });
  const initial = withFilters({ fileKind: 'image' });
  const { unmount } = render(<Harness initial={initial} onFiles={onFiles} onOpen={onOpen} />);
  await screen.findByText('File 0.png');
  const grid = fileList();
  Object.defineProperty(grid, 'scrollTop', { configurable: true, value: 4800 });
  fireEvent.scroll(grid);
  await screen.findByText('File 100.png');
  await user.click(within(tile('File 100.png')).getByRole('link', { name: 'Oak' }));
  expect(onOpen).toHaveBeenCalledWith(OAK.id);
  unmount();

  const files = onFiles.mock.lastCall![0] as GalleryFilesState;
  expect(files.scrollOffset).toBe(4800);
  expect(files.openedIndex).toBe(100);
  api.calls.length = 0;
  render(<Harness initial={initial} files={files} />);
  await waitFor(() => expect(document.activeElement).toBe(tile('File 100.png')));
  expect(screen.queryByText('File 0.png')).toBeNull();
});

it('a filter change starts the file list at the top', async () => {
  const user = userEvent.setup();
  const onFiles = vi.fn();
  install({ 'files:list': filesOf(manyFiles(200)) });
  render(
    <Harness
      initial={withFilters({ fileKind: 'image' })}
      files={{ ...NO_GALLERY_FILES, scrollOffset: 4800 }}
      onFiles={onFiles}
    />,
  );
  await screen.findByText('File 100.png');
  await openFileFilters();
  await user.selectOptions(screen.getByRole('combobox', { name: 'Role' }), 'reference');
  expect((onFiles.mock.lastCall![0] as GalleryFilesState).scrollOffset).toBe(0);
  await screen.findByText('File 0.png');
});

/** The gallery inside a `TagsProvider` whose renames rewrite the filters, as the workspace shell does. */
function RenamingHarness(props: { initial: AssetListState }) {
  const [state, setState] = useState(props.initial);
  const [files, setFiles] = useState(NO_GALLERY_FILES);
  return (
    <TagsProvider onRenamed={(change) => setState((s) => ({ ...s, filters: renameInFilters(s.filters, change) }))}>
      <RenameTrigger tag={{ name: 'front view', displayName: 'Front View' }} />
      <div className="flex h-[800px] flex-col">
        <AssetsScreen state={state} onStateChange={setState} files={files} onFilesChange={setFiles} onOpen={() => {}} />
      </div>
    </TagsProvider>
  );
}

it('a rename switches a tag filter of the file view to the new name and reloads the files', async () => {
  const user = userEvent.setup();
  const api = install({ ...renameHandlers({ 'front view': 'Front View' }) });
  render(<RenamingHarness initial={withFilters({ fileKind: 'image', tagNames: ['front view'] })} />);
  await screen.findByText('File 0.png');
  await renameThroughDialog(user, 'Front View', 'front');
  await waitFor(() =>
    expect(
      callsOf(api, 'files:list').some((request) => (request as FileListRequest).tagNames?.join() === 'front'),
    ).toBe(true),
  );
  expect(screen.getByRole('button', { name: 'Remove front' })).toBeTruthy();
});

const PINE = assetSummary({ name: 'Pine', typeId: TYPE.id });

/** The asset as `assets:get` answers it, with its own tags. */
function assetDetailOf(asset: AssetSummary, tags: TagAssignment[]): AssetDetail {
  return { ...asset, coverFileId: null, coverIsChosen: false, tags, sources: [] };
}

/** Two files of Oak, then one of Pine. */
function mixedFiles(): FileRecord[] {
  return [
    ...manyFiles(2),
    fileRecord({ originalName: 'Pine 0.png', assetId: PINE.id, assetName: PINE.name, role: 'reference' }),
  ];
}

function assetTagsOf(dialog: HTMLElement): string[] {
  const heading = within(dialog).queryByRole('heading', { name: 'Asset tags' });
  if (heading === null) return [];
  return within(heading.parentElement!)
    .getAllByRole('listitem')
    .map((item) => item.textContent ?? '');
}

const TAGGED: FakeHandlers = {
  'files:list': filesOf(mixedFiles()),
  'assets:get': ({ id }) =>
    id === OAK.id ? assetDetailOf(OAK, [tagOf('Bark')]) : assetDetailOf(PINE, [tagOf('Needles')]),
};

it('the file dialog shows the tags of the file asset and asks once per asset while browsing', async () => {
  const user = userEvent.setup();
  const api = install(TAGGED);
  render(<Harness initial={withFilters({ fileKind: 'image' })} />);
  await openDetails(user, 'File 0.png');
  const dialog = await screen.findByRole('dialog', { name: /^File 0.png/ });
  await waitFor(() => expect(assetTagsOf(dialog)).toEqual(['Bark']));

  await user.click(within(dialog).getByRole('button', { name: 'Next file' }));
  await within(dialog).findByRole('heading', { level: 2, name: /^File 1.png/ });
  expect(assetTagsOf(dialog)).toEqual(['Bark']);
  await user.click(within(dialog).getByRole('button', { name: 'Next file' }));
  await waitFor(() => expect(assetTagsOf(dialog)).toEqual(['Needles']));
  await user.click(within(dialog).getByRole('button', { name: 'Previous file' }));
  await waitFor(() => expect(assetTagsOf(dialog)).toEqual(['Bark']));
  expect(callsOf(api, 'assets:get')).toEqual([{ id: OAK.id }, { id: PINE.id }]);
});

it('a failed read of the asset shows no asset tags', async () => {
  const user = userEvent.setup();
  install({ 'files:list': filesOf(mixedFiles()) });
  render(<Harness initial={withFilters({ fileKind: 'image' })} />);
  await openDetails(user, 'File 0.png');
  const dialog = await screen.findByRole('dialog', { name: /^File 0.png/ });
  expect(within(dialog).getByRole('link', { name: 'Oak' })).toBeTruthy();
  expect(assetTagsOf(dialog)).toEqual([]);
});

it('a late answer for the asset shown before does not show for the next one', async () => {
  const user = userEvent.setup();
  let releaseOak: () => void = () => {};
  install({
    ...TAGGED,
    'assets:get': ({ id }) =>
      id === OAK.id
        ? new Promise<AssetDetail>((resolve) => {
            releaseOak = () => resolve(assetDetailOf(OAK, [tagOf('Bark')]));
          })
        : assetDetailOf(PINE, [tagOf('Needles')]),
  });
  render(<Harness initial={withFilters({ fileKind: 'image' })} />);
  await openDetails(user, 'File 1.png');
  const dialog = await screen.findByRole('dialog', { name: /^File 1.png/ });
  await user.click(within(dialog).getByRole('button', { name: 'Next file' }));
  await waitFor(() => expect(assetTagsOf(dialog)).toEqual(['Needles']));
  releaseOak();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(assetTagsOf(dialog)).toEqual(['Needles']);
});

it('a tag rename drops the remembered asset tags', async () => {
  const user = userEvent.setup();
  const api = install({ ...TAGGED, ...renameHandlers({ 'front view': 'Front View' }) });
  render(<RenamingHarness initial={withFilters({ fileKind: 'image' })} />);
  await openDetails(user, 'File 0.png');
  const dialog = await screen.findByRole('dialog', { name: /^File 0.png/ });
  await waitFor(() => expect(assetTagsOf(dialog)).toEqual(['Bark']));
  await user.keyboard('{Escape}');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

  await renameThroughDialog(user, 'Front View', 'front');
  await openDetails(user, 'File 0.png');
  await screen.findByRole('dialog', { name: /^File 0.png/ });
  await waitFor(() => expect(callsOf(api, 'assets:get')).toHaveLength(2));
});

/** Opens the file detail dialog of `name` through its tile menu. */
async function openDetails(user: ReturnType<typeof userEvent.setup>, name: string) {
  await screen.findByText(name);
  await user.click(within(tile(name)).getByRole('button', { name: 'File actions' }));
  await user.click(screen.getByRole('menuitem', { name: 'Details' }));
}

const TRAINING_SET = {
  id: 'set-1',
  name: 'Oak set',
  description: '',
  memberCount: 0,
  updatedAt: '2026-01-01T10:00:00.000Z',
};
const TRAINING_HANDLERS: FakeHandlers = {
  'trainingSets:list': () => pageOf([TRAINING_SET]),
  'trainingSets:addFiles': ({ fileIds }) => ({
    items: fileIds.map((fileId) => ({ fileId, error: null })),
    added: fileIds.length,
  }),
};

it('the selection bar adds the selected files to a training set', async () => {
  const user = userEvent.setup();
  const files = manyFiles(2);
  const api = install({ ...TRAINING_HANDLERS, 'files:list': filesOf(files) });
  render(<Harness initial={withFilters({ fileKind: 'image' })} />);
  await screen.findByText('File 0.png');
  await user.click(boxOf('File 0.png'));
  await user.keyboard('{Shift>}');
  await user.click(boxOf('File 1.png'));
  await user.keyboard('{/Shift}');
  await user.click(await screen.findByRole('button', { name: 'Add to training set' }));
  await screen.findByRole('dialog', { name: 'Add 2 files to a training set' });
  await user.click(screen.getByRole('combobox', { name: 'Search training sets' }));
  await user.click(await screen.findByRole('option', { name: 'Oak set' }));
  await waitFor(() => expect(callsOf(api, 'trainingSets:addFiles')).toHaveLength(1));
  expect(callsOf(api, 'trainingSets:addFiles')[0]).toEqual({ setId: 'set-1', fileIds: files.map((file) => file.id) });
});

it('the selection bar button is disabled with a reason when no selected file can be added', async () => {
  const user = userEvent.setup();
  const model = fileRecord({
    originalName: 'tree.glb',
    kind: 'model',
    mimeType: 'model/gltf-binary',
    previewable: false,
    assetId: OAK.id,
    assetName: OAK.name,
    role: 'reference',
  });
  install({ ...TRAINING_HANDLERS, 'files:list': filesOf([model]) });
  render(<Harness initial={withFilters({ fileKind: 'model' })} />);
  await screen.findByText('tree.glb');
  await user.click(boxOf('tree.glb'));
  const button = await screen.findByRole('button', { name: 'Add to training set' });
  expect((button as HTMLButtonElement).disabled).toBe(true);
  expect(button.title).toBe('None of the selected files is completely imported');
});

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import type { AssetSummary, AssetType, IpcRequest } from '@assetforge/contracts';
import { expect, it } from 'vitest';
import { NO_GALLERY_FILES } from '../../src/renderer/src/gallery-file-view';
import { NO_FILTERS, type AssetListState } from '../../src/renderer/src/list-state';
import { AssetsScreen } from '../../src/renderer/src/screens/AssetsScreen';
import { NO_SELECTION } from '../../src/renderer/src/selection';
import { TagsProvider } from '../../src/renderer/src/tags-context';
import { fakeError, installFakeApi, type FakeHandlers } from './fake-api';
import { assetSummary, nextId, pageOf } from './fixtures';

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

function many(count: number): AssetSummary[] {
  return Array.from({ length: count }, (_, i) => assetSummary({ name: `Asset ${i}`, typeId: TYPE.id }));
}

/** Serves `items` page by page; the unfiltered count call gets the whole length. */
function listOf(items: AssetSummary[]) {
  return (request: ListRequest) =>
    request.limit === 1 && Object.keys(request).length === 2
      ? pageOf(items.slice(0, 1), items.length)
      : pageOf(items.slice(request.offset, request.offset + request.limit), items.length);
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

function Harness(props: {
  initial?: AssetListState;
  onState?(state: AssetListState): void;
  onOpen?(id: string): void;
  busy?: boolean;
}) {
  const [state, setState] = useState(props.initial ?? INITIAL);
  const [files, setFiles] = useState(NO_GALLERY_FILES);
  return (
    <TagsProvider>
      <AssetsScreen
        state={state}
        files={files}
        onFilesChange={setFiles}
        onStateChange={(next) => {
          props.onState?.(next);
          setState(next);
        }}
        busy={props.busy}
        onOpen={(id) => props.onOpen?.(id)}
      />
    </TagsProvider>
  );
}

function itemOf(name: string): HTMLElement {
  const element = within(screen.getByRole('grid', { name: 'Assets' }))
    .getByText(name)
    .closest<HTMLElement>('[data-index]');
  if (element === null) throw new Error(`no item for ${name}`);
  return element;
}

function boxOf(name: string): HTMLElement {
  return within(itemOf(name)).getByRole('checkbox', { name: `Select ${name}` });
}

function isSelected(name: string): boolean {
  return itemOf(name).getAttribute('aria-selected') === 'true';
}

function trashed(api: ReturnType<typeof install>): string[][] {
  return api.calls
    .filter((call) => call.channel === 'assets:trashMany')
    .map((call) => (call.request as { assetIds: string[] }).assetIds);
}

const TRASH_OK = (request: { assetIds: string[] }) => ({
  items: request.assetIds.map((assetId) => ({ assetId, error: null })),
});

it('the checkbox toggles, ctrl+click adds, shift+click and shift+checkbox select the range from the anchor', async () => {
  const user = userEvent.setup();
  install({ 'assets:list': listOf(many(6)) });
  render(<Harness />);
  await screen.findByText('Asset 0');

  await user.click(boxOf('Asset 1'));
  expect(isSelected('Asset 1')).toBe(true);
  expect(screen.getByText('1 selected')).toBeTruthy();
  await user.keyboard('{Control>}');
  await user.click(itemOf('Asset 3'));
  await user.keyboard('{/Control}');
  expect(isSelected('Asset 1') && isSelected('Asset 3') && !isSelected('Asset 2')).toBe(true);
  expect(screen.getByText('2 selected')).toBeTruthy();

  await user.keyboard('{Shift>}');
  await user.click(itemOf('Asset 5'));
  await user.keyboard('{/Shift}');
  expect([0, 1, 2, 3, 4, 5].map((i) => isSelected(`Asset ${i}`))).toEqual([false, false, false, true, true, true]);

  await user.keyboard('{Shift>}');
  await user.click(boxOf('Asset 1'));
  await user.keyboard('{/Shift}');
  expect([0, 1, 2, 3, 4, 5].map((i) => isSelected(`Asset ${i}`))).toEqual([false, true, true, true, false, false]);

  await user.click(boxOf('Asset 3'));
  expect(isSelected('Asset 3')).toBe(false);
  expect((boxOf('Asset 3') as HTMLInputElement).checked).toBe(false);
  expect((boxOf('Asset 2') as HTMLInputElement).checked).toBe(true);
});

it('a plain click opens the asset and leaves the selection alone', async () => {
  const user = userEvent.setup();
  const items = many(3);
  const opened: string[] = [];
  const states: AssetListState[] = [];
  install({ 'assets:list': listOf(items) });
  render(<Harness onOpen={(id) => opened.push(id)} onState={(state) => states.push(state)} />);
  await screen.findByText('Asset 0');
  await user.click(boxOf('Asset 0'));

  await user.click(itemOf('Asset 2'));
  expect(opened).toEqual([items[2]!.id]);
  expect(states.at(-1)?.openedIndex).toBe(2);
  expect(isSelected('Asset 0') && !isSelected('Asset 2')).toBe(true);
});

it('a click on the checkbox does not open the asset', async () => {
  const user = userEvent.setup();
  const opened: string[] = [];
  install({ 'assets:list': listOf(many(2)) });
  render(<Harness onOpen={(id) => opened.push(id)} />);
  await screen.findByText('Asset 0');
  await user.click(boxOf('Asset 1'));
  expect(opened).toEqual([]);
});

it('focus alone selects nothing', async () => {
  install({ 'assets:list': listOf(many(3)) });
  render(<Harness />);
  await screen.findByText('Asset 0');
  itemOf('Asset 2').focus();
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  expect(isSelected('Asset 2')).toBe(false);
  expect(screen.queryByText(/ selected$/)).toBeNull();
});

it('Space toggles the focused asset and Escape clears the selection', async () => {
  const user = userEvent.setup();
  install({ 'assets:list': listOf(many(4)) });
  render(<Harness />);
  await screen.findByText('Asset 0');

  await user.click(boxOf('Asset 0'));
  await user.click(boxOf('Asset 2'));
  itemOf('Asset 1').focus();
  await user.keyboard(' ');
  expect(screen.getByText('3 selected')).toBeTruthy();
  await user.keyboard(' ');
  expect(screen.getByText('2 selected')).toBeTruthy();

  await user.keyboard('{Escape}');
  expect(screen.queryByText(/ selected$/)).toBeNull();
  expect(isSelected('Asset 0') || isSelected('Asset 2')).toBe(false);
});

it('Ctrl+A loads the pages and selects every asset', async () => {
  const user = userEvent.setup();
  const api = install({ 'assets:list': listOf(many(130)) });
  render(<Harness />);
  await screen.findByText('Asset 0');

  await user.click(boxOf('Asset 0'));
  await user.keyboard('{Control>}a{/Control}');
  await waitFor(() => expect(screen.getByText('130 selected')).toBeTruthy());
  const offsets = api.calls
    .filter((call) => call.channel === 'assets:list')
    .map((call) => (call.request as ListRequest).offset);
  expect(offsets).toContain(120);
});

it('Ctrl+A asks a failed page again and selects nothing while it stays failed', async () => {
  const user = userEvent.setup();
  const items = many(130);
  let failing = true;
  const serve = listOf(items);
  const api = install({
    'assets:list': (request: ListRequest) => {
      if (failing && request.offset === 60) throw fakeError('internal_error', 'Page failed');
      return serve(request);
    },
  });
  render(<Harness />);
  await screen.findByText('Asset 0');
  await user.click(boxOf('Asset 0'));
  await user.keyboard('{Control>}a{/Control}');
  const pageTwoCalls = () =>
    api.calls.filter((c) => c.channel === 'assets:list' && (c.request as ListRequest).offset === 60);
  await waitFor(() => expect(pageTwoCalls().length).toBe(1));
  expect(screen.queryByText('130 selected')).toBeNull();

  await user.keyboard('{Control>}a{/Control}');
  await waitFor(() => expect(pageTwoCalls().length).toBeGreaterThan(1));
  expect(screen.queryByText('130 selected')).toBeNull();

  failing = false;
  itemOf('Asset 0').focus();
  await user.keyboard('{Control>}a{/Control}');
  await waitFor(() => expect(screen.getByText('130 selected')).toBeTruthy());
});

it('a filter change drops the shift anchor and the selection survives a remount', async () => {
  const user = userEvent.setup();
  const states: AssetListState[] = [];
  install({ 'assets:list': listOf(many(5)) });
  const { unmount } = render(<Harness onState={(state) => states.push(state)} />);
  await screen.findByText('Asset 0');
  await user.click(boxOf('Asset 1'));
  await user.keyboard('{Control>}');
  await user.click(itemOf('Asset 2'));
  await user.keyboard('{/Control}');
  expect(states.at(-1)?.selection.anchor).toBe(2);

  await user.type(screen.getByRole('searchbox', { name: 'Search assets' }), 'a');
  await waitFor(() => expect(states.at(-1)?.selection.anchor).toBeNull());
  const saved = states.at(-1)!;
  expect(saved.selection.selected.size).toBe(2);

  unmount();
  render(<Harness initial={saved} />);
  await screen.findByText('Asset 1');
  expect(screen.getByText('2 selected')).toBeTruthy();
});

it('Delete trashes the selected assets, drops them, reads again and lists failures', async () => {
  const user = userEvent.setup();
  const items = many(4);
  const api = install({
    'assets:list': listOf(items),
    'assets:trashMany': (request: { assetIds: string[] }) => ({
      items: request.assetIds.map((assetId) => ({
        assetId,
        error: assetId === items[2]!.id ? { code: 'invalid_operation', message: 'The asset is in the trash' } : null,
      })),
    }),
  });
  render(<Harness />);
  await screen.findByText('Asset 0');
  await user.click(boxOf('Asset 1'));
  await user.keyboard('{Shift>}');
  await user.click(itemOf('Asset 3'));
  await user.keyboard('{/Shift}');
  api.calls.length = 0;

  await user.click(screen.getByRole('button', { name: 'Delete' }));
  await waitFor(() => expect(trashed(api)).toEqual([[items[1]!.id, items[2]!.id, items[3]!.id]]));
  expect(await screen.findByText('2 deleted, 1 failed')).toBeTruthy();
  expect(screen.getByText('The asset is in the trash', { exact: false })).toBeTruthy();
  await waitFor(() => expect(api.calls.filter((c) => c.channel === 'assets:list').length).toBeGreaterThan(0));
  // Only the failed asset stays selected.
  expect(screen.getByText('1 selected')).toBeTruthy();
  expect(isSelected('Asset 2')).toBe(true);
});

it('the Delete key trashes the focused asset, or the whole selection when it is in it', async () => {
  const user = userEvent.setup();
  const items = many(4);
  const api = install({ 'assets:list': listOf(items), 'assets:trashMany': TRASH_OK });
  render(<Harness />);
  await screen.findByText('Asset 0');

  itemOf('Asset 2').focus();
  await user.keyboard('{Delete}');
  await waitFor(() => expect(trashed(api)).toEqual([[items[2]!.id]]));

  await user.click(boxOf('Asset 0'));
  await user.keyboard('{Control>}');
  await user.click(itemOf('Asset 1'));
  await user.keyboard('{/Control}');
  itemOf('Asset 1').focus();
  await user.keyboard('{Delete}');
  await waitFor(() => expect(trashed(api)).toEqual([[items[2]!.id], [items[0]!.id, items[1]!.id]]));
});

it('while an import runs the Delete key and the bar button send no trash request', async () => {
  const user = userEvent.setup();
  const api = install({ 'assets:list': listOf(many(3)), 'assets:trashMany': TRASH_OK });
  render(<Harness busy />);
  await screen.findByText('Asset 0');
  await user.click(boxOf('Asset 0'));
  await user.keyboard('{Control>}');
  await user.click(itemOf('Asset 1'));
  await user.keyboard('{/Control}');
  expect((screen.getByRole('button', { name: 'Delete' }) as HTMLButtonElement).disabled).toBe(true);
  await user.click(screen.getByRole('button', { name: 'Delete' }));
  itemOf('Asset 1').focus();
  await user.keyboard('{Delete}');
  expect(trashed(api)).toEqual([]);
});

it('one selected asset shows the batch bar, whose Delete trashes it', async () => {
  const user = userEvent.setup();
  const items = many(2);
  const api = install({ 'assets:list': listOf(items), 'assets:trashMany': TRASH_OK });
  render(<Harness />);
  await screen.findByText('Asset 0');
  expect(screen.queryByRole('group', { name: 'Selected assets' })).toBeNull();
  await user.click(boxOf('Asset 0'));
  const bar = screen.getByRole('group', { name: 'Selected assets' });
  expect(within(bar).getByText('1 selected')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Merge into…' })).toBeNull();
  await user.click(within(bar).getByRole('button', { name: 'Delete' }));
  await waitFor(() => expect(trashed(api)).toEqual([[items[0]!.id]]));
});

it('the bar Delete is disabled for one selected asset while an import runs', async () => {
  const user = userEvent.setup();
  install({ 'assets:list': listOf(many(2)) });
  render(<Harness busy />);
  await screen.findByText('Asset 0');
  await user.click(boxOf('Asset 0'));
  expect(((await screen.findByRole('button', { name: 'Delete' })) as HTMLButtonElement).disabled).toBe(true);
});

it('the Delete key does nothing with Shift or on key repeat', async () => {
  const api = install({ 'assets:list': listOf(many(2)), 'assets:trashMany': TRASH_OK });
  render(<Harness />);
  await screen.findByText('Asset 0');
  const item = itemOf('Asset 0');
  item.focus();
  fireEvent.keyDown(item, { key: 'Delete', shiftKey: true });
  fireEvent.keyDown(item, { key: 'Delete', repeat: true });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  expect(trashed(api)).toEqual([]);
});

it('a failure of the whole call shows its message and keeps the selection', async () => {
  const user = userEvent.setup();
  install({
    'assets:list': listOf(many(3)),
    'assets:trashMany': () => {
      throw fakeError('no_workspace_open', 'No workspace is open');
    },
  });
  render(<Harness />);
  await screen.findByText('Asset 0');
  await user.click(boxOf('Asset 0'));
  await user.keyboard('{Shift>}');
  await user.click(itemOf('Asset 2'));
  await user.keyboard('{/Shift}');
  await user.click(screen.getByRole('button', { name: 'Delete' }));
  expect(await screen.findByText('No workspace is open')).toBeTruthy();
  expect(screen.getByText('3 selected')).toBeTruthy();
});

it('Meta+click toggles and Escape clears a selection', async () => {
  const user = userEvent.setup();
  install({ 'assets:list': listOf(many(4)) });
  render(<Harness />);
  await screen.findByText('Asset 0');
  await user.click(boxOf('Asset 0'));
  await user.keyboard('{Meta>}');
  await user.click(itemOf('Asset 2'));
  await user.keyboard('{/Meta}');
  expect(screen.getByText('2 selected')).toBeTruthy();
  await user.keyboard('{Meta>}');
  await user.click(itemOf('Asset 2'));
  await user.keyboard('{/Meta}');
  expect(isSelected('Asset 2')).toBe(false);
  await user.keyboard('{Meta>}');
  await user.click(itemOf('Asset 3'));
  await user.keyboard('{/Meta}');
  itemOf('Asset 3').focus();
  await user.keyboard('{Escape}');
  expect(screen.queryByText(/ selected$/)).toBeNull();
  expect(isSelected('Asset 0') || isSelected('Asset 3')).toBe(false);
});

it('the Delete key does nothing in a text field or from inside an item', async () => {
  const api = install({ 'assets:list': listOf(many(2)), 'assets:trashMany': TRASH_OK });
  render(<Harness />);
  await screen.findByText('Asset 0');
  fireEvent.keyDown(screen.getByRole('searchbox', { name: 'Search assets' }), { key: 'Delete' });
  const inner = within(itemOf('Asset 0')).getByText('Asset 0');
  fireEvent.keyDown(inner, { key: 'Delete' });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  expect(trashed(api)).toEqual([]);
});

it('the Delete key does nothing when it comes from inside the item, such as an open menu', async () => {
  const api = install({ 'assets:list': listOf(many(2)), 'assets:trashMany': TRASH_OK });
  render(<Harness />);
  await screen.findByText('Asset 0');
  const item = itemOf('Asset 0');
  item.focus();
  const menu = document.createElement('div');
  menu.setAttribute('role', 'menu');
  const entry = document.createElement('button');
  menu.append(entry);
  item.append(menu);
  entry.focus();
  fireEvent.keyDown(entry, { key: 'Delete' });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  expect(trashed(api)).toEqual([]);
  menu.remove();
});

it('selected records are refreshed against reloaded pages', async () => {
  const user = userEvent.setup();
  const items = many(3);
  const states: AssetListState[] = [];
  let renamed = false;
  install({
    'assets:list': (request: ListRequest) => {
      const list = renamed ? items.map((item, i) => (i === 1 ? { ...item, name: 'Renamed' } : item)) : items;
      return listOf(list)(request);
    },
  });
  render(<Harness onState={(state) => states.push(state)} />);
  await screen.findByText('Asset 0');
  await user.click(boxOf('Asset 1'));
  renamed = true;
  await user.type(screen.getByRole('searchbox', { name: 'Search assets' }), 'a');
  await waitFor(() => expect(states.at(-1)?.selection.selected.get(items[1]!.id)?.name).toBe('Renamed'));
});

it('Ctrl+A that settles while the list is still loading selects once the list is ready', async () => {
  const user = userEvent.setup();
  install({ 'assets:list': listOf(many(130)) });
  render(<Harness />);
  await screen.findByText('Asset 0');
  await user.click(boxOf('Asset 0'));
  await user.keyboard('{Control>}a{/Control}');
  await user.keyboard('{Control>}a{/Control}');
  await waitFor(() => expect(screen.getByText('130 selected')).toBeTruthy());
});

it('the Delete key works from a table row', async () => {
  window.localStorage.setItem('assetforge.assets.view', 'table');
  try {
    const items = many(3);
    const api = install({ 'assets:list': listOf(items), 'assets:trashMany': TRASH_OK });
    render(<Harness />);
    await screen.findByText('Asset 0');
    itemOf('Asset 1').focus();
    await userEvent.setup().keyboard('{Delete}');
    await waitFor(() => expect(trashed(api)).toEqual([[items[1]!.id]]));
  } finally {
    window.localStorage.clear();
  }
});

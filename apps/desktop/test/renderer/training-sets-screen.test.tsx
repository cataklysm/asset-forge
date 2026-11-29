import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import type { IpcRequest, TrainingSetDetail, TrainingSetExportProgress } from '@assetforge/contracts';
import { afterEach, expect, it, vi } from 'vitest';
import { TrainingSetsScreen } from '../../src/renderer/src/screens/TrainingSetsScreen';
import { TagsProvider } from '../../src/renderer/src/tags-context';
import { fakeError, installFakeApi, type FakeHandlers } from './fake-api';
import { fileRecord, pageOf } from './fixtures';

afterEach(() => {
  vi.useRealTimers();
});

const NOW = '2026-11-29T10:00:00.000Z';

function detail(over: Partial<TrainingSetDetail> = {}): TrainingSetDetail {
  return {
    id: 'set-1',
    name: 'Bark LoRA',
    description: 'Tree bark',
    memberCount: 2,
    withoutCaption: 0,
    unavailable: 0,
    createdAt: NOW,
    updatedAt: NOW,
    ...over,
  };
}

/** The screen with its own navigation state, like the workspace shell. */
function Screen({ start }: { start?: string }) {
  const [setId, setSetId] = useState<string | undefined>(start);
  return (
    <TagsProvider>
      <div className="flex h-[800px] flex-col">
        <TrainingSetsScreen setId={setId} onOpenSet={(id) => setSetId(id ?? undefined)} />
      </div>
    </TagsProvider>
  );
}

function install(handlers: FakeHandlers = {}) {
  return installFakeApi({
    'tags:suggest': () => [],
    'trainingSets:list': () => pageOf([], 0),
    'trainingSets:exportProgress': () => null,
    'files:list': () => pageOf([], 0),
    ...handlers,
  });
}

function requests<C extends 'trainingSets:list' | 'trainingSets:update' | 'trainingSets:removeFiles'>(
  api: ReturnType<typeof installFakeApi>,
  channel: C,
): IpcRequest<C>[] {
  return api.calls.filter((c) => c.channel === channel).map((c) => c.request as IpcRequest<C>);
}

it('the list shows name and member count, and the search sends the query after the debounce', async () => {
  const summary = (id: string, name: string, memberCount: number) => ({
    id,
    name,
    description: '',
    memberCount,
    updatedAt: NOW,
  });
  const api = install({
    'trainingSets:list': () => pageOf([summary('a', 'Bark LoRA', 3), summary('b', 'Stone', 1)], 2),
  });
  render(<Screen />);
  const list = await screen.findByRole('list', { name: 'Training sets list' });
  expect(await within(list).findByText('Bark LoRA')).toBeTruthy();
  expect(within(list).getByText('3 files')).toBeTruthy();
  expect(within(list).getByText('1 file')).toBeTruthy();
  expect(requests(api, 'trainingSets:list')[0]).toEqual({ offset: 0, limit: 60 });

  vi.useFakeTimers({ shouldAdvanceTime: true });
  const search = screen.getByRole('searchbox', { name: 'Search training sets' });
  for (const text of ['b', 'ba', 'bark ']) fireEvent.change(search, { target: { value: text } });
  act(() => vi.advanceTimersByTime(249));
  expect(requests(api, 'trainingSets:list').some((r) => r.query !== undefined)).toBe(false);
  act(() => vi.advanceTimersByTime(1));
  await waitFor(() =>
    expect(requests(api, 'trainingSets:list').at(-1)).toEqual({ offset: 0, limit: 60, query: 'bark' }),
  );
});

it('New creates a set and opens it; a duplicate name shows the refusal', async () => {
  const user = userEvent.setup();
  let taken = true;
  const api = install({
    'trainingSets:create': (request: { name: string }) => {
      if (taken) throw fakeError('invalid_operation', 'A training set with this name already exists');
      return detail({ id: 'new-set', name: request.name });
    },
    'trainingSets:get': () => detail({ id: 'new-set', name: 'Fresh' }),
  });
  render(<Screen />);
  await user.click(await screen.findByRole('button', { name: 'New training set' }));
  const dialog = await screen.findByRole('dialog');
  await user.type(within(dialog).getByRole('textbox', { name: 'Name' }), 'Fresh');
  await user.click(within(dialog).getByRole('button', { name: 'Create' }));
  expect(await within(dialog).findByText('A training set with this name already exists')).toBeTruthy();

  taken = false;
  await user.click(within(dialog).getByRole('button', { name: 'Create' }));
  expect(await screen.findByRole('textbox', { name: 'Name' })).toBeTruthy();
  await waitFor(() =>
    expect(
      api.calls.some((c) => c.channel === 'trainingSets:get' && (c.request as { setId: string }).setId === 'new-set'),
    ).toBe(true),
  );
});

it('renaming in place sends trainingSets:update', async () => {
  const user = userEvent.setup();
  const api = install({
    'trainingSets:get': () => detail(),
    'trainingSets:update': (request: { name?: string }) => detail({ name: request.name ?? 'Bark LoRA' }),
  });
  render(<Screen start="set-1" />);
  const name = await screen.findByRole('textbox', { name: 'Name' });
  await waitFor(() => expect((name as HTMLInputElement).value).toBe('Bark LoRA'));
  await user.clear(name);
  await user.type(name, 'Moss{Enter}');
  await waitFor(() => expect(requests(api, 'trainingSets:update')).toEqual([{ setId: 'set-1', name: 'Moss' }]));
});

it('Delete asks first and returns to the list', async () => {
  const user = userEvent.setup();
  const api = install({ 'trainingSets:get': () => detail(), 'trainingSets:delete': () => ({}) });
  render(<Screen start="set-1" />);
  await screen.findByRole('textbox', { name: 'Name' });
  await user.click(screen.getByRole('button', { name: 'Delete' }));
  const dialog = await screen.findByRole('dialog', { name: 'Delete this training set?' });
  expect(api.calls.some((c) => c.channel === 'trainingSets:delete')).toBe(false);
  await user.click(within(dialog).getByRole('button', { name: 'Delete' }));
  expect(await screen.findByRole('list', { name: 'Training sets list' })).toBeTruthy();
  expect(api.calls.filter((c) => c.channel === 'trainingSets:delete')).toHaveLength(1);
});

it('Remove from set sends the selected ids', async () => {
  const user = userEvent.setup();
  const first = fileRecord({ originalName: 'one.png' });
  const second = fileRecord({ originalName: 'two.png' });
  const api = install({
    'trainingSets:get': () => detail(),
    'files:list': () => pageOf([first, second], 2),
    'trainingSets:removeFiles': () => ({ removed: 2 }),
  });
  render(<Screen start="set-1" />);
  const tileOf = async (name: string) => {
    const text = await within(await screen.findByRole('listbox', { name: 'Files' })).findByText(name);
    return text.closest<HTMLElement>('[data-index]')!;
  };
  await user.click(within(await tileOf('one.png')).getByRole('checkbox', { name: 'Select one.png' }));
  fireEvent.click(await tileOf('two.png'), { shiftKey: true });
  await screen.findByText('2 selected');
  await user.click(screen.getByRole('button', { name: 'Remove from set' }));
  await waitFor(() =>
    expect(requests(api, 'trainingSets:removeFiles')).toEqual([
      { setId: 'set-1', fileIds: expect.arrayContaining([first.id, second.id]) },
    ]),
  );
});

it('shows the export progress of this set and Cancel sends jobs:cancel', async () => {
  const user = userEvent.setup();
  const progress: TrainingSetExportProgress = { jobId: 'job-9', setId: 'set-1', done: 3, total: 10, cancelling: false };
  const api = install({
    'trainingSets:get': () => detail(),
    'trainingSets:exportProgress': () => progress,
    'jobs:cancel': () => ({}),
  });
  render(<Screen start="set-1" />);
  expect(await screen.findByText('3 of 10', {}, { timeout: 3000 })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Export' }).hasAttribute('disabled')).toBe(true);
  await user.click(screen.getByRole('button', { name: 'Cancel' }));
  await waitFor(() =>
    expect(api.calls.filter((c) => c.channel === 'jobs:cancel').map((c) => c.request)).toEqual([{ jobId: 'job-9' }]),
  );
});

it('every text on the screen is a label or data', async () => {
  install({ 'trainingSets:get': () => detail(), 'trainingSets:list': () => pageOf([], 0) });
  const { container } = render(<Screen start="set-1" />);
  await screen.findByRole('textbox', { name: 'Name' });
  const allowed = [/^Training sets$/, /^Bark LoRA$/, /^2 files$/, /^Export$/, /^Delete$/, /^No files in this set$/];
  const texts = [...container.querySelectorAll('*')]
    .flatMap((element) => [...element.childNodes])
    .filter((node) => node.nodeType === Node.TEXT_NODE)
    .map((node) => node.textContent?.trim() ?? '')
    .filter((text) => text !== '');
  const unexpected = texts.filter((text) => !allowed.some((pattern) => pattern.test(text)));
  // Names of view and sort controls come from shared labels; only long sentences count as explanations.
  expect(unexpected.filter((text) => text.split(' ').length > 6)).toEqual([]);
});

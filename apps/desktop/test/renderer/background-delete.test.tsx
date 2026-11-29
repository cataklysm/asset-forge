import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { FileRecord } from '@assetforge/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { chunksOf, inChunks } from '../../src/renderer/src/batch-chunks';
import { FileDeleteProvider, useFileDelete, useFilesDeleted } from '../../src/renderer/src/file-delete-context';
import { TOAST_DURATION_MS, TOAST_LEAVE_MS, ToastProvider, useToast } from '../../src/renderer/src/toast-context';
import { installFakeApi } from './fake-api';
import { fileRecord } from './fixtures';

const many = (count: number): FileRecord[] => Array.from({ length: count }, (_, i) => fileRecord({ id: `f${i}` }));

describe('chunks', () => {
  it('splits into consecutive chunks of at most 1000', () => {
    expect(chunksOf([])).toEqual([]);
    expect(chunksOf([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(chunksOf(Array.from({ length: 2500 }, (_, i) => i)).map((chunk) => chunk.length)).toEqual([1000, 1000, 500]);
  });

  it('sends the chunks one after the other and joins the answers in order', async () => {
    const sent: number[][] = [];
    const results = await inChunks(
      Array.from({ length: 1500 }, (_, i) => i),
      async (chunk) => {
        sent.push(chunk);
        return chunk.map((item) => item * 2);
      },
    );
    expect(sent.map((chunk) => chunk.length)).toEqual([1000, 500]);
    expect(results).toHaveLength(1500);
    expect(results.at(-1)).toBe(2998);
  });
});

describe('toasts', () => {
  afterEach(() => vi.useRealTimers());

  function Show({ onActivate }: { onActivate?(): void }) {
    const toast = useToast();
    return (
      <button type="button" onClick={() => toast.show({ message: 'Done', onActivate, activateTitle: 'Opens it' })}>
        Show
      </button>
    );
  }

  it('slides in, stays about five seconds and leaves', () => {
    vi.useFakeTimers();
    render(
      <ToastProvider>
        <Show />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Show' }));
    const toast = screen.getByRole('button', { name: 'Done' }).parentElement!.parentElement!;
    expect(toast.className).toContain('toast-enter');
    act(() => vi.advanceTimersByTime(TOAST_DURATION_MS - 1));
    expect(toast.className).toContain('toast-enter');
    act(() => vi.advanceTimersByTime(1));
    expect(toast.className).toContain('toast-leave');
    act(() => vi.advanceTimersByTime(TOAST_LEAVE_MS));
    expect(screen.queryByRole('button', { name: 'Done' })).toBeNull();
  });

  it('stays while the pointer is on it', () => {
    vi.useFakeTimers();
    render(
      <ToastProvider>
        <Show />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Show' }));
    const toast = screen.getByRole('button', { name: 'Done' }).parentElement!.parentElement!;
    fireEvent.mouseEnter(toast);
    act(() => vi.advanceTimersByTime(TOAST_DURATION_MS * 3));
    expect(toast.className).toContain('toast-enter');
    fireEvent.mouseLeave(toast);
    act(() => vi.advanceTimersByTime(TOAST_DURATION_MS));
    act(() => vi.advanceTimersByTime(TOAST_LEAVE_MS));
    expect(screen.queryByRole('button', { name: 'Done' })).toBeNull();
  });

  it('a click runs its action and closes it', async () => {
    const user = userEvent.setup();
    const onActivate = vi.fn();
    render(
      <ToastProvider>
        <Show onActivate={onActivate} />
      </ToastProvider>,
    );
    await user.click(screen.getByRole('button', { name: 'Show' }));
    const toast = screen.getByRole('button', { name: 'Done' });
    expect(toast.getAttribute('title')).toBe('Opens it');
    await user.click(toast);
    expect(onActivate).toHaveBeenCalledTimes(1);
    expect(toast.parentElement!.parentElement!.className).toContain('toast-leave');
  });
});

describe('background delete', () => {
  function Start({ files, onDeleted }: { files: FileRecord[]; onDeleted(ids: readonly string[]): void }) {
    const fileDelete = useFileDelete();
    useFilesDeleted(onDeleted);
    return (
      <button
        type="button"
        onClick={() => fileDelete.start(files, { view: { name: 'asset', id: 'a1' }, place: 'Oak' })}
      >
        Start
      </button>
    );
  }

  function renderStart(files: FileRecord[]) {
    const onDeleted = vi.fn();
    const onNavigate = vi.fn();
    render(
      <ToastProvider>
        <FileDeleteProvider onNavigate={onNavigate}>
          <Start files={files} onDeleted={onDeleted} />
        </FileDeleteProvider>
      </ToastProvider>,
    );
    return { onDeleted, onNavigate };
  }

  const trashAll = (request: { fileIds: string[] }) => ({
    items: request.fileIds.map((fileId) => ({ fileId, file: null, error: null })),
  });

  it('sends more than 1000 files in requests of 1000, reports each and ends with one toast', async () => {
    const user = userEvent.setup();
    const api = installFakeApi({ 'files:trashMany': trashAll });
    const { onDeleted, onNavigate } = renderStart(many(2300));
    await user.click(screen.getByRole('button', { name: 'Start' }));
    const toast = await screen.findByRole('button', { name: 'Oak: 2300 files deleted' });
    const sizes = api.calls
      .filter((call) => call.channel === 'files:trashMany')
      .map((call) => (call.request as { fileIds: string[] }).fileIds.length);
    expect(sizes).toEqual([1000, 1000, 300]);
    expect(onDeleted.mock.calls.map(([ids]) => (ids as string[]).length)).toEqual([1000, 1000, 300]);
    await user.click(toast);
    expect(onNavigate).toHaveBeenCalledWith({ name: 'asset', id: 'a1' });
  });

  it('a failed request stops the run and the toast says so', async () => {
    const user = userEvent.setup();
    let calls = 0;
    installFakeApi({
      'files:trashMany': (request) => {
        calls += 1;
        if (calls === 2) throw new Error('boom');
        return trashAll(request);
      },
    });
    renderStart(many(2500));
    await user.click(screen.getByRole('button', { name: 'Start' }));
    const alert = await screen.findByRole('alert');
    expect(within(alert).getByRole('button', { name: /^Oak: 1000 files deleted, stopped: / })).toBeTruthy();
    expect(calls).toBe(2);
  });

  it('a second start of files already queued sends nothing for them', async () => {
    const user = userEvent.setup();
    let release: () => void = () => {};
    const api = installFakeApi({
      'files:trashMany': (request) =>
        new Promise((resolve) => {
          release = () => resolve(trashAll(request));
        }),
    });
    renderStart(many(3));
    await user.click(screen.getByRole('button', { name: 'Start' }));
    await user.click(screen.getByRole('button', { name: 'Start' }));
    await act(async () => release());
    expect(await screen.findByRole('button', { name: 'Oak: 3 files deleted' })).toBeTruthy();
    expect(api.calls.filter((call) => call.channel === 'files:trashMany')).toHaveLength(1);
  });
});

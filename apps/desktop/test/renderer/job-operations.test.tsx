import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import type { JobOperation, JobSummary } from '@assetforge/contracts';
import { JobsScreen } from '../../src/renderer/src/screens/JobsScreen';
import { JOB_POLL_MS, JobsProvider } from '../../src/renderer/src/jobs-context';
import { ProviderSettingsProvider } from '../../src/renderer/src/provider-context';
import { installFakeApi, fakeError, noChanges } from './fake-api';
import { nextId } from './fixtures';

const operation = (patch: Partial<JobOperation> = {}): JobOperation => ({
  id: nextId(),
  name: 'Website import',
  type: 'file.download',
  assetName: 'Oak',
  createdAt: '2026-11-29T12:00:00.000Z',
  total: 1000,
  succeeded: 820,
  running: 4,
  queued: 174,
  waiting: 0,
  failed: 2,
  cancelled: 0,
  ...patch,
});
const renderScreen = () =>
  render(
    <JobsProvider>
      <ProviderSettingsProvider>
        <JobsScreen />
      </ProviderSettingsProvider>
    </JobsProvider>,
  );

it.each([
  { failed: 3, cancelled: 0, succeeded: 0, status: 'Failed' },
  { failed: 0, cancelled: 3, succeeded: 0, status: 'Cancelled' },
  { failed: 1, cancelled: 0, succeeded: 2, status: 'Completed with errors' },
  { failed: 0, cancelled: 0, succeeded: 3, status: 'Completed' },
])('reports a completed operation as $status with its actual outcome', async ({ status, ...counts }) => {
  installFakeApi({
    'jobs:operations': () => ({
      items: [operation({ total: 3, queued: 0, running: 0, ...counts })],
      total: 1,
    }),
  });
  renderScreen();
  await screen.findByText(status);
  const progress = screen.getByRole('progressbar', { name: 'Operation progress' });
  expect(progress.getAttribute('aria-valuetext')).toBe(
    `${counts.succeeded} succeeded, ${counts.failed} failed, ${counts.cancelled} cancelled; 3 of 3 processed`,
  );
  expect(screen.getByText(`${counts.succeeded} succeeded`)).toBeTruthy();
});

it.each([
  { queued: 3, waiting: 0, status: 'Queued' },
  { queued: 0, waiting: 3, status: 'Waiting' },
])('names an operation with no running jobs as $status', async ({ status, ...counts }) => {
  installFakeApi({
    'jobs:operations': () => ({
      items: [operation({ total: 3, running: 0, succeeded: 0, failed: 0, ...counts })],
      total: 1,
    }),
  });
  renderScreen();
  expect(await screen.findByText(status)).toBeTruthy();
  expect(screen.queryByText('0 running')).toBeNull();
});

it('starts with collapsed operations and fetches only the expanded operation members', async () => {
  const first = operation();
  const second = operation({
    name: 'Analysis',
    assetName: 'Rock',
    total: 1,
    succeeded: 1,
    running: 0,
    queued: 0,
    failed: 0,
  });
  const api = installFakeApi({
    'jobs:operations': () => ({ items: [first, second], total: 2 }),
    'jobs:list': () => ({ items: [], total: 0 }),
  });
  renderScreen();
  const button = await screen.findByRole('button', { name: /Website import/ });
  expect(button.getAttribute('aria-expanded')).toBe('false');
  expect(screen.getByText('822 / 1000 finished')).toBeTruthy();
  expect(screen.getByText('2 failed')).toBeTruthy();
  expect(api.calls.filter((call) => call.channel === 'jobs:list')).toEqual([]);
  await userEvent.click(button);
  await waitFor(() =>
    expect(
      api.calls.some(
        (call) => call.channel === 'jobs:list' && (call.request as { operationId?: string }).operationId === first.id,
      ),
    ).toBe(true),
  );
  expect(button.getAttribute('aria-expanded')).toBe('true');
  expect(
    api.calls
      .filter((call) => call.channel === 'jobs:list')
      .every((call) => (call.request as { operationId?: string }).operationId === first.id),
  ).toBe(true);
  await userEvent.click(button);
  expect(button.getAttribute('aria-expanded')).toBe('false');
});

it('retries a failed operation summary read', async () => {
  let fail = true;
  installFakeApi({
    'jobs:operations': () => {
      if (fail) throw fakeError('internal_error');
      return { items: [operation()], total: 1 };
    },
  });
  renderScreen();
  await screen.findByRole('alert');
  fail = false;
  await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
  expect(await screen.findByRole('button', { name: /Website import/ })).toBeTruthy();
});

it('returns to a valid page when the final page is cleared', async () => {
  const user = userEvent.setup();
  let total = 21;
  const api = installFakeApi({
    'jobs:operations': ({ offset }) => ({ items: total === 0 ? [] : [operation({ name: `Page ${offset}` })], total }),
  });
  renderScreen();
  await screen.findByRole('button', { name: /Page 0/ });
  await user.click(screen.getByRole('button', { name: 'Next' }));
  await screen.findByRole('button', { name: /Page 20/ });
  total = 0;
  await user.click(screen.getByRole('button', { name: 'Refresh' }));
  await screen.findByText('No jobs');
  await waitFor(() =>
    expect(
      (api.calls.filter((call) => call.channel === 'jobs:operations').at(-1)!.request as { offset: number }).offset,
    ).toBe(0),
  );
  expect(screen.getByText('1 / 1')).toBeTruthy();
});

it('updates counts from the change feed while preserving an expanded operation', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    const op = operation();
    let changes = noChanges();
    let summary: JobSummary = {
      queued: 174,
      running: 4,
      waiting: 0,
      succeeded: 820,
      failed: 2,
      cancelled: 0,
      changes: 1,
      paused: [],
      pausedHosts: [],
    };
    installFakeApi({
      'jobs:summary': () => summary,
      'changes:since': () => changes,
      'jobs:operations': () => ({ items: [{ ...op }], total: 1 }),
      'jobs:list': () => ({ items: [], total: 0 }),
    });
    renderScreen();
    const button = await screen.findByRole('button', { name: /Website import/ });
    await userEvent.click(button);
    op.succeeded++;
    op.queued--;
    summary = { ...summary, changes: 2 };
    changes = noChanges({ jobIds: [nextId()] });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(JOB_POLL_MS);
    });
    await screen.findByText('823 / 1000 finished');
    expect(screen.getByRole('button', { name: /Website import/ })).toBe(button);
    expect(button.getAttribute('aria-expanded')).toBe('true');
  } finally {
    vi.useRealTimers();
  }
});

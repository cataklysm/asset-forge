import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import type { JobOperation } from '@assetforge/contracts';
import { JobsScreen } from '../../src/renderer/src/screens/JobsScreen';
import { JobsProvider } from '../../src/renderer/src/jobs-context';
import { ProviderSettingsProvider } from '../../src/renderer/src/provider-context';
import { installFakeApi, fakeError } from './fake-api';
import { nextId } from './fixtures';

const operation = (patch: Partial<JobOperation> = {}): JobOperation => ({
  id: nextId(), name: 'Website import', type: 'file.download', assetName: 'Oak',
  createdAt: '2026-11-29T12:00:00.000Z', total: 1000, succeeded: 820, running: 4,
  queued: 174, waiting: 0, failed: 2, cancelled: 0, ...patch,
});
const renderScreen = () => render(<JobsProvider><ProviderSettingsProvider><JobsScreen /></ProviderSettingsProvider></JobsProvider>);

it('starts with collapsed operations and fetches only the expanded operation members', async () => {
  const first = operation();
  const second = operation({ name: 'Analysis', assetName: 'Rock' });
  const api = installFakeApi({
    'jobs:operations': () => ({ items: [first, second], total: 2 }),
    'jobs:list': () => ({ items: [], total: 0 }),
  });
  renderScreen();
  const button = await screen.findByRole('button', { name: /Website import/ });
  expect(button.getAttribute('aria-expanded')).toBe('false');
  expect(screen.getByText('820 / 1000 finished')).toBeTruthy();
  expect(screen.getByText('2 failed')).toBeTruthy();
  expect(api.calls.filter((call) => call.channel === 'jobs:list')).toEqual([]);
  await userEvent.click(button);
  await waitFor(() => expect(api.calls.some((call) => call.channel === 'jobs:list' && call.request.operationId === first.id)).toBe(true));
  expect(button.getAttribute('aria-expanded')).toBe('true');
  expect(api.calls.filter((call) => call.channel === 'jobs:list').every((call) => call.request.operationId === first.id)).toBe(true);
  await userEvent.click(button);
  expect(button.getAttribute('aria-expanded')).toBe('false');
});

it('retries a failed operation summary read', async () => {
  let fail = true;
  installFakeApi({ 'jobs:operations': () => {
    if (fail) throw fakeError('internal_error');
    return { items: [operation()], total: 1 };
  } });
  renderScreen();
  await screen.findByRole('alert');
  fail = false;
  await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
  expect(await screen.findByRole('button', { name: /Website import/ })).toBeTruthy();
});

import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { vi } from 'vitest';
import { DuplicatesScreen } from '../../src/renderer/src/screens/DuplicatesScreen';
import { deferred, fakeError } from './fake-api';
import { details, groups, reference, refreshFixture, variant } from './duplicate-refresh-fixtures';
import type { DuplicateDetail, DuplicatePage } from '@assetforge/contracts';

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
async function advance(milliseconds = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(milliseconds);
  });
}
async function openGroup() {
  fireEvent.click(screen.getByRole('button', { name: 'Review Original.png' }));
  await advance();
}

it('updates counters without a manual refresh button or catalog reads when the revision is unchanged', async () => {
  const { api, status } = refreshFixture();
  render(<DuplicatesScreen onOpenAsset={() => {}} />);
  await advance();
  expect(screen.queryByRole('button', { name: 'Refresh' })).toBeNull();
  await openGroup();
  const reads = api.calls.filter(
    (call) => call.channel === 'duplicates:list' || call.channel === 'duplicates:group',
  ).length;
  status.indexed = 3;
  status.pending = 17;
  await advance(2000);
  expect(screen.getByText(/3 indexed/)).toBeTruthy();
  expect(
    api.calls.filter((call) => call.channel === 'duplicates:list' || call.channel === 'duplicates:group'),
  ).toHaveLength(reads);
});

it('keeps mounted cards, focus, selection and scroll while a background detail request is pending', async () => {
  const { api, status } = refreshFixture();
  render(<DuplicatesScreen onOpenAsset={() => {}} />);
  await advance();
  await openGroup();
  const checkbox = screen.getByRole('checkbox', { name: 'Select Smaller.jpg' }) as HTMLInputElement;
  fireEvent.click(checkbox);
  checkbox.focus();
  const article = checkbox.closest('article')!;
  const comparison = screen.getByRole('region', { name: 'Duplicate comparison' }).querySelector('.overflow-y-auto')!;
  comparison.scrollTop = 120;
  const pending = deferred<DuplicateDetail>();
  api.set('duplicates:group', () => pending.promise);
  status.revision++;
  await advance(2000);
  expect(article.isConnected).toBe(true);
  expect(screen.getByRole('checkbox', { name: 'Select Smaller.jpg' })).toBe(checkbox);
  expect(checkbox.checked).toBe(true);
  expect(document.activeElement).toBe(checkbox);
  expect(comparison.scrollTop).toBe(120);
  expect(screen.queryByRole('progressbar', { name: 'Loading comparison' })).toBeNull();
  pending.resolve(details);
  await advance();
  expect(checkbox.isConnected).toBe(true);
  expect(comparison.scrollTop).toBe(120);
});

it('keeps the viewer, its current image and zoom when indexing refreshes or resolves the group', async () => {
  const { api, status } = refreshFixture();
  render(<DuplicatesScreen onOpenAsset={() => {}} />);
  await advance();
  await openGroup();
  fireEvent.click(screen.getByRole('button', { name: 'View Original.png' }));
  await advance();
  const dialog = screen.getByRole('dialog', { name: 'Compare duplicate' });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Next image' }));
  await advance();
  fireEvent.click(within(dialog).getByRole('button', { name: '100%' }));
  await advance();
  const pending = deferred<DuplicateDetail>();
  api.set('duplicates:group', (request) => (request.limit === 50 ? pending.promise : details));
  const fileReads = api.calls.filter((call) => call.channel === 'files:list').length;
  status.revision++;
  await advance(2000);
  expect(screen.getByRole('dialog', { name: 'Compare duplicate' })).toBe(dialog);
  expect(within(dialog).getByRole('button', { name: '100%' }).getAttribute('aria-pressed')).toBe('true');
  pending.resolve({ total: 0, items: [], reference: null });
  await advance();
  expect(screen.getByRole('dialog', { name: 'Compare duplicate' })).toBe(dialog);
  expect(within(dialog).getByText('2 / 2')).toBeTruthy();
  expect(within(dialog).getByRole('button', { name: '100%' }).getAttribute('aria-pressed')).toBe('true');
  expect(api.calls.filter((call) => call.channel === 'files:list')).toHaveLength(fileReads);
});

it('coalesces changing revisions into one follow-up read instead of stacking slow requests', async () => {
  const { api, status } = refreshFixture();
  render(<DuplicatesScreen onOpenAsset={() => {}} />);
  await advance();
  await openGroup();
  const list = deferred<DuplicatePage>();
  const detail = deferred<DuplicateDetail>();
  let listReads = 0;
  let detailReads = 0;
  api.set('duplicates:list', () => (++listReads === 1 ? list.promise : groups));
  api.set('duplicates:group', () => (++detailReads === 1 ? detail.promise : details));
  for (let index = 0; index < 3; index++) {
    status.revision++;
    await advance(2000);
  }
  expect(listReads).toBe(1);
  expect(detailReads).toBe(1);
  list.resolve(groups);
  detail.resolve(details);
  await advance();
  expect(listReads).toBe(2);
  expect(detailReads).toBe(2);
  expect(screen.getByRole('checkbox', { name: 'Select Smaller.jpg' })).toBeTruthy();
});

it('retains the last successful comparison after a transient error and retries without a click', async () => {
  const { api, status } = refreshFixture();
  render(<DuplicatesScreen onOpenAsset={() => {}} />);
  await advance();
  await openGroup();
  const article = screen.getByRole('checkbox', { name: 'Select Smaller.jpg' }).closest('article')!;
  let reads = 0;
  api.set('duplicates:group', () => {
    if (++reads === 1) throw fakeError('internal_error', 'temporary failure');
    return details;
  });
  status.revision++;
  await advance(2000);
  expect(article.isConnected).toBe(true);
  expect(screen.getByRole('alert')).toBeTruthy();
  await advance(2000);
  expect(reads).toBe(2);
  expect(screen.queryByRole('alert')).toBeNull();
  expect(article.isConnected).toBe(true);
});

it('updates pause status immediately without re-reading the catalog and stops polling after unmount', async () => {
  const { api } = refreshFixture();
  const view = render(
    <StrictMode>
      <DuplicatesScreen onOpenAsset={() => {}} />
    </StrictMode>,
  );
  await advance();
  await openGroup();
  const reads = api.calls.filter(
    (call) => call.channel === 'duplicates:list' || call.channel === 'duplicates:group',
  ).length;
  fireEvent.click(screen.getByRole('button', { name: 'Pause indexing' }));
  await advance();
  expect(screen.getByText('Image indexing paused')).toBeTruthy();
  expect(
    api.calls.filter((call) => call.channel === 'duplicates:list' || call.channel === 'duplicates:group'),
  ).toHaveLength(reads);
  view.unmount();
  const count = api.calls.length;
  await advance(6000);
  expect(api.calls).toHaveLength(count);
});

it('retries an initially failed catalog read without a refresh button or a new revision', async () => {
  const { api } = refreshFixture();
  let reads = 0;
  api.set('duplicates:list', () => {
    if (++reads === 1) throw fakeError('internal_error', 'temporary failure');
    return groups;
  });
  render(<DuplicatesScreen onOpenAsset={() => {}} />);
  await advance();
  expect(screen.getByRole('alert')).toBeTruthy();
  await advance(2000);
  expect(reads).toBe(2);
  expect(screen.getByRole('button', { name: 'Review Original.png' })).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
});

it('ignores the previous selection response when a different group is selected during a slow read', async () => {
  const { api } = refreshFixture();
  const pending = deferred<DuplicateDetail>();
  api.set('duplicates:list', () => ({
    total: 2,
    items: [
      ...groups.items,
      { id: variant.sha256, kind: 'visual', count: 2, reference: variant, preview: [reference] },
    ],
  }));
  api.set('duplicates:group', (request) =>
    request.id === reference.sha256
      ? pending.promise
      : { ...details, reference: variant, items: [...details.items].reverse() },
  );
  render(<DuplicatesScreen onOpenAsset={() => {}} />);
  await advance();
  await openGroup();
  fireEvent.click(screen.getByRole('button', { name: 'Review Smaller.jpg' }));
  await advance();
  pending.resolve(details);
  await advance();
  expect(screen.getAllByRole('article')[0]?.textContent).toContain('Smaller.jpg');
  expect(screen.getByRole('button', { name: 'Review Smaller.jpg' }).getAttribute('aria-pressed')).toBe('true');
});

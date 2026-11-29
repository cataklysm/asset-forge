import { act, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { Breadcrumb } from '../../src/renderer/src/components/Breadcrumb';
import { Spinner } from '../../src/renderer/src/components/Spinner';
import { useReloadInPlace } from '../../src/renderer/src/hooks/useReloadInPlace';
import { isListBusy } from '../../src/renderer/src/paged-view';

it('the spinner is a named native progress element while busy and keeps its space otherwise', () => {
  const { container, rerender } = render(<Spinner busy />);
  const progress = screen.getByRole('progressbar', { name: 'Loading' });
  expect(progress.tagName).toBe('PROGRESS');
  expect(progress.hasAttribute('value')).toBe(false);
  const space = container.firstElementChild!;
  rerender(<Spinner busy={false} />);
  expect(screen.queryByRole('progressbar')).toBeNull();
  expect(container.firstElementChild).toBe(space);
  expect(space.className).toContain('size-4');
});

it('the large spinner carries its own name', () => {
  render(<Spinner size="large" label="Loading comparison" />);
  expect(screen.getByRole('progressbar', { name: 'Loading comparison' })).toBeTruthy();
});

it('a reload token refreshes in place on every change but never on mount', () => {
  const refresh = vi.fn();
  function Probe({ token }: { token: number }) {
    useReloadInPlace(token, refresh);
    return null;
  }
  const { rerender } = render(<Probe token={0} />);
  expect(refresh).not.toHaveBeenCalled();
  rerender(<Probe token={0} />);
  expect(refresh).not.toHaveBeenCalled();
  act(() => rerender(<Probe token={1} />));
  act(() => rerender(<Probe token={2} />));
  expect(refresh).toHaveBeenCalledTimes(2);
});

it('a list is busy while its filters change, while it refreshes and before its first page', () => {
  const loaded = { state: { total: 3, pages: new Map() }, pending: false, refreshing: false } as never;
  expect(isListBusy(loaded)).toBe(false);
  expect(isListBusy({ ...(loaded as object), pending: true } as never)).toBe(true);
  expect(isListBusy({ ...(loaded as object), refreshing: true } as never)).toBe(true);
  expect(isListBusy({ state: { total: null, pages: new Map() }, pending: false, refreshing: false } as never)).toBe(
    true,
  );
});

it('the breadcrumb shows a spinner only while a loaded item is read again', () => {
  const { rerender } = render(<Breadcrumb listLabel="Assets" current={null} onList={() => {}} busy />);
  expect(screen.queryByRole('progressbar')).toBeNull();
  rerender(<Breadcrumb listLabel="Assets" current="Oak" onList={() => {}} busy />);
  expect(screen.getByRole('progressbar', { name: 'Loading' })).toBeTruthy();
  rerender(<Breadcrumb listLabel="Assets" current="Oak" onList={() => {}} busy={false} />);
  expect(screen.queryByRole('progressbar')).toBeNull();
});

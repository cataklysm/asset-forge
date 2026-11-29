import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ASSET_OPERATION_POLL_MS, useAssetOperation } from '../../src/renderer/src/hooks/useAssetOperation';
import { installFakeApi } from './fake-api';

const ASSET = '3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e';
const progressOf = (done: number, cancelling = false) => ({
  kind: 'merge' as const,
  assetId: ASSET,
  done,
  total: 4,
  cancelling,
});

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const advance = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

function Probe() {
  const [active, setActive] = useState(false);
  const { progress, cancel, cancelRequested } = useAssetOperation(active);
  return (
    <div>
      <button type="button" onClick={() => setActive((value) => !value)}>
        Toggle
      </button>
      <button type="button" onClick={cancel}>
        Stop
      </button>
      <output aria-label="Progress">{progress === null ? 'none' : JSON.stringify(progress)}</output>
      <output aria-label="Requested">{String(cancelRequested)}</output>
    </div>
  );
}

const click = (name: string) => act(async () => fireEvent.click(screen.getByRole('button', { name })));
const text = (name: string) => screen.getByRole('status', { name }).textContent;

it('polls only while active and resets to null afterwards', async () => {
  let done = 1;
  const api = installFakeApi({ 'assets:operationProgress': () => progressOf(done) });
  render(<Probe />);
  await advance(ASSET_OPERATION_POLL_MS * 3);
  expect(api.calls.filter((c) => c.channel === 'assets:operationProgress')).toHaveLength(0);
  await click('Toggle');
  await advance(ASSET_OPERATION_POLL_MS);
  expect(JSON.parse(text('Progress')!)).toMatchObject({ done: 1 });
  done = 3;
  await advance(ASSET_OPERATION_POLL_MS);
  expect(JSON.parse(text('Progress')!)).toMatchObject({ done: 3 });
  await click('Toggle');
  expect(text('Progress')).toBe('none');
});

it('a cancel marks the progress and reverts when the main process refuses it', async () => {
  installFakeApi({
    'assets:operationProgress': () => progressOf(1),
    'assets:cancelOperation': () => ({ cancelling: false }),
  });
  render(<Probe />);
  await click('Toggle');
  await advance(ASSET_OPERATION_POLL_MS);
  await click('Stop');
  await advance(0);
  expect(text('Requested')).toBe('false');
});

it('a cancel that the main process accepts stays requested', async () => {
  installFakeApi({
    'assets:operationProgress': () => progressOf(1),
    'assets:cancelOperation': () => ({ cancelling: true }),
  });
  render(<Probe />);
  await click('Toggle');
  await advance(ASSET_OPERATION_POLL_MS);
  await click('Stop');
  await advance(ASSET_OPERATION_POLL_MS);
  expect(text('Requested')).toBe('true');
  expect(JSON.parse(text('Progress')!)).toMatchObject({ cancelling: true });
});

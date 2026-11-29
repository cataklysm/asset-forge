import { expect, it, vi } from 'vitest';
import * as core from '../src/index.js';

function fixture() {
  const signature = {
    version: 1,
    width: 100,
    height: 100,
    phash: '0'.repeat(16),
    dhash: '0'.repeat(16),
    colorHistogram: '0'.repeat(128),
  };
  const repository = {
    stats: vi.fn(async () => ({ paused: false })),
    pending: vi.fn(async () => [
      { sha256: 'a', relativePath: 'a.png' },
      { sha256: 'b', relativePath: 'b.png' },
    ]),
    put: vi.fn(async () => {}),
  };
  const source = { fingerprint: vi.fn(async () => signature) };
  const make = (core as any).createImageFingerprintHandler;
  expect(typeof make).toBe('function');
  return { repository, source, handler: make(repository, { absolutePath: async (path: string) => path }, source) };
}
it('fingerprints and persists pending contents sequentially off-thread', async () => {
  const { handler, repository, source } = fixture();
  await handler.run({}, new AbortController().signal);
  expect(source.fingerprint).toHaveBeenCalledTimes(2);
  expect(repository.put).toHaveBeenCalledTimes(2);
});
it('does no work when paused and leaves an aborted fingerprint pending', async () => {
  const { handler, repository, source } = fixture();
  repository.stats.mockResolvedValue({ paused: true });
  await handler.run({}, new AbortController().signal);
  expect(source.fingerprint).not.toHaveBeenCalled();
  repository.stats.mockResolvedValue({ paused: false });
  const controller = new AbortController();
  source.fingerprint.mockImplementation(async () => {
    controller.abort();
    return null as any;
  });
  await expect(handler.run({}, controller.signal)).rejects.toThrow();
  expect(repository.put).not.toHaveBeenCalled();
});

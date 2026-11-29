import type { DuplicateDetail, DuplicatePage, DuplicateStatus } from '@assetforge/contracts';
import { installFakeApi } from './fake-api';
import { fileRecord } from './fixtures';

export const original = fileRecord({
  id: 'original',
  originalName: 'Original.png',
  sha256: 'a'.repeat(64),
  width: 4000,
  height: 3000,
  sizeBytes: 4000000,
});
export const smaller = fileRecord({
  id: 'smaller',
  originalName: 'Smaller.jpg',
  sha256: 'b'.repeat(64),
  width: 800,
  height: 600,
  sizeBytes: 100000,
});
export const reference = { ...original, sha256: 'a'.repeat(64), sizeBytes: 4000000 };
export const variant = { ...smaller, sha256: 'b'.repeat(64), sizeBytes: 100000 };
export const groups: DuplicatePage = {
  total: 1,
  items: [{ id: reference.sha256, kind: 'visual', count: 2, reference, preview: [variant] }],
};
export const details: DuplicateDetail = {
  total: 2,
  reference,
  items: [reference, variant].map((file) => ({ file, distance: 0, ignored: false, ignoredReferenceId: null })),
};
/** Controlled revisions exercise background updates without real-time delays. */
export function refreshFixture() {
  const status: DuplicateStatus = { total: 20, indexed: 2, pending: 18, unavailable: 0, paused: false, revision: 1 };
  const api = installFakeApi({
    'duplicates:status': () => ({ ...status }),
    'duplicates:list': () => groups,
    'duplicates:group': (request) => ({
      ...details,
      items: details.items.slice(request.offset, request.offset + request.limit),
    }),
    'files:list': (request) => ({ total: 1, items: [request.ids?.[0] === smaller.id ? smaller : original] }),
    'duplicates:setPaused': (request) => {
      status.paused = request.paused;
      return {};
    },
    'duplicates:dismiss': () => {
      status.revision++;
      return {};
    },
    'assets:list': () => ({ total: 0, items: [] }),
  });
  return { api, status };
}

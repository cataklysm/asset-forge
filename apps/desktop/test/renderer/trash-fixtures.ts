import type { TrashedProject } from '@assetforge/contracts';
import { nextId } from './fixtures';

/** A project in the trash. */
export function trashedProject(overrides: Partial<TrashedProject> = {}): TrashedProject {
  return {
    id: nextId(),
    name: 'Old project',
    status: 'active',
    deletedAt: '2026-11-20T10:00:00.000Z',
    assetCount: 0,
    ...overrides,
  };
}

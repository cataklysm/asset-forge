import type { Project } from '@assetforge/contracts';
import type { project } from './schema.js';

/**
 * The project of a row.
 *
 * @param row the project row
 * @returns the project
 */
export const toProject = (row: typeof project.$inferSelect): Project => ({
  id: row.id,
  name: row.name,
  description: row.description,
  status: row.status,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
  deletedAt: row.deletedAt,
});

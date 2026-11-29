import { z } from 'zod';
import { CountSchema, IdSchema } from './ipc-shared';
import { ProjectStatusSchema } from './library';
import { pageOf } from './paging';

// The project trash: what the trash screen lists.

/** The refusal of every change to a project in the trash. */
export const TRASHED_PROJECT_MESSAGE = 'The project is in the trash';

/** A project in the trash as the trash screen lists it. */
export const TrashedProjectSchema = z.object({
  id: IdSchema,
  name: z.string(),
  status: ProjectStatusSchema,
  deletedAt: z.iso.datetime(),
  /** The assets assigned to the project; the assignments stay while it is in the trash. */
  assetCount: CountSchema,
});
/** A project in the trash. */
export type TrashedProject = z.infer<typeof TrashedProjectSchema>;

/** One page of trashed projects, newest deletion first. */
export const TrashedProjectListSchema = pageOf(TrashedProjectSchema);
/** One page of trashed projects. */
export type TrashedProjectList = z.infer<typeof TrashedProjectListSchema>;

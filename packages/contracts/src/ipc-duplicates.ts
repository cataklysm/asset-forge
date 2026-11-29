import { z } from 'zod';
import { DuplicateDetailSchema, DuplicatePageSchema, DuplicateQuerySchema, DuplicateStatusSchema } from './duplicates';
import { EmptyRequestSchema, IdSchema, type ChannelContracts } from './ipc-shared';

/** Workspace duplicate review and persistent background index controls. */
export const duplicateChannels = {
  'duplicates:status': { request: EmptyRequestSchema, response: DuplicateStatusSchema },
  'duplicates:list': { request: DuplicateQuerySchema, response: DuplicatePageSchema },
  'duplicates:group': {
    request: DuplicateQuerySchema.extend({ id: z.string().regex(/^[a-f0-9]{64}$/) }),
    response: DuplicateDetailSchema,
  },
  'duplicates:setPaused': { request: z.object({ paused: z.boolean() }), response: EmptyRequestSchema },
  'duplicates:retry': { request: EmptyRequestSchema, response: EmptyRequestSchema },
  'duplicates:reset': {
    request: z.object({ clearDismissed: z.boolean() }),
    response: EmptyRequestSchema,
  },
  'duplicates:dismiss': {
    request: z.object({ referenceId: IdSchema, fileId: IdSchema, ignored: z.boolean() }),
    response: EmptyRequestSchema,
  },
} as const satisfies ChannelContracts;

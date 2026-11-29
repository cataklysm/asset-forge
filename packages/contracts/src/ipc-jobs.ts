import { z } from 'zod';
import { JobOperationSchema, JobStatusSchema, JobSummarySchema, JobViewSchema, WaitingByProviderSchema } from './jobs';
import { PageRequestSchema, pageOf } from './paging';
import { ModelNameSchema, ProviderIdSchema } from './provider-ref';
import { type ChannelContracts, ChosenIdsSchema, CountSchema, EmptyRequestSchema, IdSchema } from './ipc-shared';

/** The job channels: the job list and summary, cancel, retry, resume and moving waiting jobs to another provider. */
export const jobChannels = {
  /**
   * Newest first. `providerId` narrows to the jobs of that entry; `providerRemoved` to the analysis and generation
   * jobs whose entry no longer exists (never the downloads or the jobs without a provider). Not both.
   */
  'jobs:list': {
    request: PageRequestSchema.extend({
      status: JobStatusSchema.optional(),
      providerId: ProviderIdSchema.optional(),
      providerRemoved: z.literal(true).optional(),
      ids: ChosenIdsSchema.optional(),
      operationId: IdSchema.optional(),
    }).refine((request) => request.providerId === undefined || request.providerRemoved === undefined),
    response: pageOf(JobViewSchema),
  },
  'jobs:operations': {
    request: PageRequestSchema.extend({
      status: JobStatusSchema.optional(),
      providerId: ProviderIdSchema.optional(),
      providerRemoved: z.literal(true).optional(),
    }).refine((request) => request.providerId === undefined || request.providerRemoved === undefined),
    response: pageOf(JobOperationSchema),
  },
  'jobs:summary': {
    request: EmptyRequestSchema,
    response: JobSummarySchema,
  },
  /** A finished job is left alone. */
  'jobs:cancel': {
    request: z.object({ jobId: IdSchema }),
    response: z.object({}),
  },
  /** Every queued, waiting and running job. */
  'jobs:cancelAll': {
    request: EmptyRequestSchema,
    response: z.object({ cancelled: CountSchema }),
  },
  /** `invalid_operation` unless the job is failed or cancelled and its file has no active job. */
  'jobs:retry': {
    request: z.object({ jobId: IdSchema }),
    response: z.object({}),
  },
  /** Every failed or cancelled job whose file has no active job. */
  'jobs:retryFailed': {
    request: EmptyRequestSchema,
    response: z.object({ retried: CountSchema }),
  },
  /** Waiting analysis jobs per provider; `providerId` null is the jobs without one. */
  'jobs:waitingByProvider': {
    request: EmptyRequestSchema,
    response: z.array(WaitingByProviderSchema),
  },
  /** Ends the pause of one provider's analysis queue; `null` is the jobs without a provider. */
  'jobs:resume': {
    request: z.object({ providerId: ProviderIdSchema.nullable() }),
    response: z.object({}),
  },
  /** Ends the pause of one download host. */
  'jobs:resumeHost': {
    request: z.object({ host: z.string().min(1).max(300) }),
    response: z.object({}),
  },
  /** Moves every waiting analysis job of one provider onto another with this model; a running job stays. */
  'jobs:reroute': {
    request: z.object({
      fromProviderId: ProviderIdSchema.nullable(),
      toProviderId: ProviderIdSchema,
      model: ModelNameSchema,
    }),
    response: z.object({ moved: CountSchema }),
  },
  /** Opens the folder a succeeded training set export wrote; the main process reads the path from the job. */
  'jobs:showExportFolder': {
    request: z.object({ jobId: IdSchema }),
    response: z.object({}),
  },
  /** Deletes every succeeded, failed and cancelled job. */
  'jobs:clearFinished': {
    request: EmptyRequestSchema,
    response: z.object({ removed: CountSchema }),
  },
} as const satisfies ChannelContracts;

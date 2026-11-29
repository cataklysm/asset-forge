import { z } from 'zod';
import {
  AddTrainingSetFilesResultSchema,
  CreateTrainingSetSchema,
  ListTrainingSetsSchema,
  StartTrainingSetExportSchema,
  TrainingSetDetailSchema,
  TrainingSetExportPreviewSchema,
  TrainingSetExportProgressSchema,
  TrainingSetFilesSchema,
  TrainingSetPageSchema,
  TrainingSetRefSchema,
  UpdateTrainingSetSchema,
} from './training-sets';
import { type ChannelContracts, CountSchema, EmptyRequestSchema, IdSchema } from './ipc-shared';

/** The training set channels: the sets, their members and the export. All need an open workspace. */
export const trainingSetChannels = {
  'trainingSets:list': { request: ListTrainingSetsSchema, response: TrainingSetPageSchema },
  'trainingSets:get': { request: z.object({ setId: IdSchema }), response: TrainingSetDetailSchema },
  'trainingSets:create': { request: CreateTrainingSetSchema, response: TrainingSetDetailSchema },
  'trainingSets:update': { request: UpdateTrainingSetSchema, response: TrainingSetDetailSchema },
  'trainingSets:delete': { request: z.object({ setId: IdSchema }), response: z.object({}) },
  'trainingSets:addFiles': { request: TrainingSetFilesSchema, response: AddTrainingSetFilesResultSchema },
  'trainingSets:removeFiles': { request: TrainingSetFilesSchema, response: z.object({ removed: CountSchema }) },
  'trainingSets:forFile': { request: z.object({ fileId: IdSchema }), response: z.array(TrainingSetRefSchema) },
  'trainingSets:previewExport': { request: z.object({ setId: IdSchema }), response: TrainingSetExportPreviewSchema },
  'trainingSets:export': { request: StartTrainingSetExportSchema, response: z.object({ jobId: IdSchema }) },
  'trainingSets:exportProgress': { request: EmptyRequestSchema, response: TrainingSetExportProgressSchema },
} as const satisfies ChannelContracts;

/** The name of a training set channel. */
export type TrainingSetChannel = keyof typeof trainingSetChannels;

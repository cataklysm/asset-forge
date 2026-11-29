import { z } from 'zod';
import { IpcErrorSchema } from './errors';
import { FileIdsSchema } from './files';
import { CountSchema, IdSchema } from './ipc-shared';
import { PageRequestSchema, pageOf } from './paging';

// Training sets: named, ordered lists of captioned images, and the export of one set into a folder.

/** The longest training set name, in characters after trimming. */
export const TRAINING_SET_NAME_MAX = 120;
/** The longest training set description, in characters. */
export const TRAINING_SET_DESCRIPTION_MAX = 2000;
/** The most files one training set holds. */
export const MAX_TRAINING_SET_MEMBERS = 5000;
/** The most files one add request carries. */
export const MAX_TRAINING_SET_ADD = 1000;

/** The refusal of a name another training set already has, regardless of case. */
export const TRAINING_SET_NAME_TAKEN_MESSAGE = 'A training set with this name already exists';
/** The refusal of an add that would pass `MAX_TRAINING_SET_MEMBERS`. */
export const TRAINING_SET_FULL_MESSAGE = 'This training set cannot take more files';
/** The refusal of an export while one of the same set is queued or running. */
export const TRAINING_SET_EXPORT_ACTIVE_MESSAGE = 'This training set is already being exported';
/** The answer when the folder of a finished export is gone. */
export const EXPORT_FOLDER_GONE_MESSAGE = 'The export folder no longer exists';
/** The refusal of showing the folder of a job that has none. */
export const NO_EXPORT_FOLDER_MESSAGE = 'This job has no export folder';
/** The refusal of a file that cannot be a member. */
export const TRAINING_SET_FILE_REFUSED_MESSAGE = 'This file cannot be added to a training set';
/** The refusal of a name outside 1 to 120 characters. */
export const TRAINING_SET_NAME_INVALID_MESSAGE = 'The name must have 1 to 120 characters';
/** The refusal of a description over its limit. */
export const TRAINING_SET_DESCRIPTION_INVALID_MESSAGE = 'The description is too long';

/** What an export does with a member that has no caption: leave it out, or write an empty text file. */
export const MissingCaptionSchema = z.enum(['skip', 'empty']);
/** What an export does with a member that has no caption. */
export type MissingCaption = z.infer<typeof MissingCaptionSchema>;

/** A training set as a list row. */
export const TrainingSetSummarySchema = z.object({
  id: IdSchema,
  name: z.string(),
  description: z.string(),
  memberCount: CountSchema,
  updatedAt: z.string(),
});
/** A training set as a list row. */
export type TrainingSetSummary = z.infer<typeof TrainingSetSummarySchema>;

/** A training set with the counts of its members that an export would leave out. */
export const TrainingSetDetailSchema = TrainingSetSummarySchema.extend({
  withoutCaption: CountSchema,
  unavailable: CountSchema,
  createdAt: z.string(),
});
/** A training set with the counts of its members that an export would leave out. */
export type TrainingSetDetail = z.infer<typeof TrainingSetDetailSchema>;

/** One page of training sets. */
export const TrainingSetPageSchema = pageOf(TrainingSetSummarySchema);
/** One page of training sets. */
export type TrainingSetPage = z.infer<typeof TrainingSetPageSchema>;

/** A training set a file belongs to. */
export const TrainingSetRefSchema = z.object({ id: IdSchema, name: z.string() });
/** A training set a file belongs to. */
export type TrainingSetRef = z.infer<typeof TrainingSetRefSchema>;

// The transport bounds are wider than the rules, so core answers the fixed messages.

/** The request of `trainingSets:list`. */
export const ListTrainingSetsSchema = PageRequestSchema.extend({ query: z.string().max(200).optional() });
/** The request of `trainingSets:list`. */
export type ListTrainingSets = z.infer<typeof ListTrainingSetsSchema>;

/** The request of `trainingSets:create`. */
export const CreateTrainingSetSchema = z.object({ name: z.string().max(500), description: z.string().max(5000) });
/** The request of `trainingSets:create`. */
export type CreateTrainingSet = z.infer<typeof CreateTrainingSetSchema>;

/** The request of `trainingSets:update`; a missing field stays as it is. */
export const UpdateTrainingSetSchema = z.object({
  setId: IdSchema,
  name: z.string().max(500).optional(),
  description: z.string().max(5000).optional(),
});
/** The request of `trainingSets:update`. */
export type UpdateTrainingSet = z.infer<typeof UpdateTrainingSetSchema>;

/** The request of `trainingSets:addFiles` and `trainingSets:removeFiles`. */
export const TrainingSetFilesSchema = z.object({ setId: IdSchema, fileIds: FileIdsSchema });
/** The request of `trainingSets:addFiles` and `trainingSets:removeFiles`. */
export type TrainingSetFiles = z.infer<typeof TrainingSetFilesSchema>;

/** The answer of `trainingSets:addFiles`: one result per file in request order, and how many were new. */
export const AddTrainingSetFilesResultSchema = z.object({
  items: z.array(z.object({ fileId: IdSchema, error: IpcErrorSchema.nullable() })),
  added: CountSchema,
});
/** The answer of `trainingSets:addFiles`. */
export type AddTrainingSetFilesResult = z.infer<typeof AddTrainingSetFilesResultSchema>;

/** What an export would write now. */
export const TrainingSetExportPreviewSchema = z.object({
  exportable: CountSchema,
  withoutCaption: CountSchema,
  unavailable: CountSchema,
  bytes: z.number().int().min(0),
  withoutCaptionBytes: z.number().int().min(0),
});
/** What an export would write now. */
export type TrainingSetExportPreview = z.infer<typeof TrainingSetExportPreviewSchema>;

/** The request of `trainingSets:export`. */
export const StartTrainingSetExportSchema = z.object({
  setId: IdSchema,
  directory: z.string().min(1).max(4096),
  missingCaption: MissingCaptionSchema,
});
/** The request of `trainingSets:export`. */
export type StartTrainingSetExport = z.infer<typeof StartTrainingSetExportSchema>;

/** The progress of the running export; null when none runs. */
export const TrainingSetExportProgressSchema = z
  .object({ jobId: IdSchema, setId: IdSchema, done: CountSchema, total: CountSchema, cancelling: z.boolean() })
  .nullable();
/** The progress of the running export. */
export type TrainingSetExportProgress = z.infer<typeof TrainingSetExportProgressSchema>;

/** What a finished export wrote and left out. */
export const TrainingSetExportResultSchema = z.object({
  exported: CountSchema,
  skippedUnavailable: CountSchema,
  skippedNoCaption: CountSchema,
  folderName: z.string(),
});
/** What a finished export wrote and left out. */
export type TrainingSetExportResult = z.infer<typeof TrainingSetExportResultSchema>;

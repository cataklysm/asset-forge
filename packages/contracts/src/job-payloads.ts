import { z } from 'zod';
import { CountSchema, IdSchema } from './ipc-shared';
import { AnalysisModeSchema, type AnalysisMode } from './analysis';
import { AnalysisPromptNameSchema, AnalysisPromptTextSchema, AnalysisTagLimitSchema } from './analysis-prompts';
import { FileTargetSchema } from './files';
import { ModelNameSchema, ProviderIdSchema, ProviderNameSchema } from './provider-ref';
import { SiteFilterSchema } from './site-import';
import { MAX_TRAINING_SET_MEMBERS, MissingCaptionSchema } from './training-sets';

/** The job type of the tag analysis of one file. */
export const ANALYZE_FILE_JOB = 'vision.analyze_file';
/** The job type of the caption of one file. */
export const CAPTION_FILE_JOB = 'vision.caption_file';
/** The job types that run in the lane of a vision provider; reroute, the waiting counts and delete cover all. */
export const VISION_JOB_TYPES = [ANALYZE_FILE_JOB, CAPTION_FILE_JOB] as const;
/** The job type of one image generation. */
export const IMAGE_GENERATE_JOB = 'image.generate';
/** The job type of one download of the URL or site import. */
export const FILE_DOWNLOAD_JOB = 'file.download';

/** The job type of the export of one training set. */
export const TRAINING_SET_EXPORT_JOB = 'training_set.export';
/** The lane of every training set export; a colon followed by a non-digit can never be a URL host. */
export const TRAINING_SET_EXPORT_LANE = 'export:training-sets';

/**
 * The dedupe key of a training set export: one active export per set.
 *
 * @param setId the training set
 * @returns the key
 */
export const trainingSetExportDedupeKey = (setId: string): string => `${TRAINING_SET_EXPORT_JOB}:${setId}`;

/**
 * The payload of a training set export: the snapshot taken when it was queued. `withoutCaption` is the number of
 * members left out at enqueue (always 0 under `empty`), so a recovered run can recompute its counts.
 */
export const TrainingSetExportPayloadSchema = z.object({
  v: z.literal(1),
  setId: IdSchema,
  setName: z.string(),
  directory: z.string().min(1),
  folderName: z.string().min(1),
  missingCaption: MissingCaptionSchema,
  withoutCaption: CountSchema,
  members: z.array(z.object({ fileId: IdSchema, number: z.number().int().min(1) })).max(MAX_TRAINING_SET_MEMBERS),
});
/** The payload of a training set export. */
export type TrainingSetExportPayload = z.infer<typeof TrainingSetExportPayloadSchema>;

/** The fields every download payload version has. */
const downloadFields = {
  url: z.string().min(1).max(2000),
  target: FileTargetSchema.nullable(),
  skipDuplicates: z.boolean(),
};

/** A download job of the URL import; `target` null leaves the file in the inbox. */
export const FileDownloadPayloadV1Schema = z.object({ v: z.literal(1), ...downloadFields });
/** A download of the site import: sent with the profile's login, kept only when it passes `filter`. */
export const FileDownloadPayloadV2Schema = z.object({
  v: z.literal(2),
  ...downloadFields,
  siteProfileId: IdSchema,
  filter: SiteFilterSchema,
});
/** The payload of a `file.download` job, by version. */
export const FileDownloadPayloadSchema = z.discriminatedUnion('v', [
  FileDownloadPayloadV1Schema,
  FileDownloadPayloadV2Schema,
]);
/** The payload of a `file.download` job. */
export type FileDownloadPayload = z.infer<typeof FileDownloadPayloadSchema>;

/**
 * The address and host lane of a download job, for the job list.
 *
 * @param payload the stored payload of any job
 * @returns `{ url, host }` of a download payload, `host` lower case with a non-default port; nulls for anything else
 */
export function downloadJobFields(payload: unknown): { url: string | null; host: string | null } {
  const parsed = FileDownloadPayloadSchema.safeParse(payload);
  if (!parsed.success) return { url: null, host: null };
  try {
    return { url: parsed.data.url, host: new URL(parsed.data.url).host };
  } catch {
    return { url: null, host: null };
  }
}

/** An image generation job names its generation row; everything else lives on that row. */
export const ImageGeneratePayloadSchema = z.object({ v: z.literal(1), generationId: IdSchema });
/** The payload of an `image.generate` job. */
export type ImageGeneratePayload = z.infer<typeof ImageGeneratePayloadSchema>;

/** The analysis prompt a v3 job runs with, copied at enqueue so later edits do not reach waiting jobs. */
export const AnalyzeFilePromptSchema = z.object({
  name: AnalysisPromptNameSchema,
  text: AnalysisPromptTextSchema,
  maxTags: AnalysisTagLimitSchema,
});
/** The analysis prompt copied into a job. */
export type AnalyzeFilePrompt = z.infer<typeof AnalyzeFilePromptSchema>;

/**
 * v1 rows were written by phase 4a and run in mode `apply` with the tagging default model;
 * v2 carries the model chosen at enqueue and whether the result is applied or proposed;
 * v3 adds the analysis prompt; v4 adds a copy of the provider name, and its prompt may be null.
 * v1 and v2 jobs run with the built-in prompt and at most 20 tags.
 */
export const AnalyzeFilePayloadSchema = z.union([
  z.object({ version: z.literal(1) }),
  z.object({ version: z.literal(2), model: ModelNameSchema, mode: z.enum(['apply', 'propose']) }),
  z.object({
    version: z.literal(3),
    model: ModelNameSchema,
    mode: z.enum(['apply', 'propose']),
    prompt: AnalyzeFilePromptSchema,
  }),
  z.object({
    version: z.literal(4),
    model: ModelNameSchema,
    mode: z.enum(['apply', 'propose']),
    prompt: AnalyzeFilePromptSchema.nullable(),
    providerName: ProviderNameSchema,
  }),
]);
/** The payload of a `vision.analyze_file` job. */
export type AnalyzeFilePayload = z.infer<typeof AnalyzeFilePayloadSchema>;

/**
 * The provider name and model of an analysis job, for the job list.
 *
 * @param payload the stored payload of any job
 * @returns the provider name (v4) and model (v2 to v4) of an analysis payload; nulls otherwise or when unparsable
 */
export function analysisJobFields(payload: unknown): { providerName: string | null; model: string | null } {
  const parsed = AnalyzeFilePayloadSchema.safeParse(payload);
  if (!parsed.success || parsed.data.version === 1) return { providerName: null, model: null };
  return { providerName: parsed.data.version === 4 ? parsed.data.providerName : null, model: parsed.data.model };
}

/**
 * Whether an analysis job applies its result or proposes it, for the analysis dialog.
 *
 * @param payload the stored payload of any job
 * @returns the mode of a v2 to v4 payload, `apply` for v1 (phase 4a always applied); null when unparsable
 */
export function analysisJobMode(payload: unknown): AnalysisMode | null {
  const parsed = AnalyzeFilePayloadSchema.safeParse(payload);
  if (!parsed.success) return null;
  return parsed.data.version === 1 ? 'apply' : parsed.data.mode;
}

/**
 * The payload of a `vision.caption_file` job: a copy of the provider name and of the prompt, so later edits never
 * reach a waiting job. `force` replaces an AI caption and proposes over a manual one.
 */
export const CaptionFilePayloadSchema = z.object({
  v: z.literal(1),
  providerId: ProviderIdSchema,
  providerName: ProviderNameSchema,
  model: ModelNameSchema,
  prompt: z.object({ name: AnalysisPromptNameSchema, text: AnalysisPromptTextSchema }),
  force: z.boolean(),
});
/** The payload of a `vision.caption_file` job. */
export type CaptionFilePayload = z.infer<typeof CaptionFilePayloadSchema>;

/**
 * The provider name and model of a caption job, for the job list.
 *
 * @param payload the stored payload of any job
 * @returns the provider name and model of a caption payload; nulls otherwise or when unparsable
 */
export function captionJobFields(payload: unknown): { providerName: string | null; model: string | null } {
  const parsed = CaptionFilePayloadSchema.safeParse(payload);
  if (!parsed.success) return { providerName: null, model: null };
  return { providerName: parsed.data.providerName, model: parsed.data.model };
}

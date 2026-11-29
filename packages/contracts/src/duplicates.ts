import { z } from 'zod';
import { IdSchema, CountSchema } from './ipc-shared';
import { pageOf, PageRequestSchema } from './paging';

/** Versioned, normalized image features; no encoded image bytes cross IPC. */
export const ImageFingerprintSchema = z.object({
  version: z.literal(1),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  phash: z.string().regex(/^[a-f0-9]{16}$/),
  dhash: z.string().regex(/^[a-f0-9]{16}$/),
  colorHistogram: z.string().regex(/^[a-f0-9]{128}$/),
});
export type ImageFingerprint = z.infer<typeof ImageFingerprintSchema>;
/** Small projection used by duplicate browsing, separate from full file records. */
export const DuplicateFileSchema = z.object({
  id: IdSchema,
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  originalName: z.string(),
  sizeBytes: CountSchema,
  mimeType: z.string().nullable(),
  assetId: IdSchema.nullable(),
  assetName: z.string().nullable(),
  width: z.number().int().positive().nullable(),
  height: z.number().int().positive().nullable(),
  kind: z.string(),
  thumbnail: z.boolean(),
});
export type DuplicateFile = z.infer<typeof DuplicateFileSchema>;
/** Review heuristics, not probabilities of a match. */
export const DuplicateQuerySchema = PageRequestSchema.extend({
  limit: z.number().int().min(1).max(50),
  mode: z.enum(['all', 'exact', 'visual']).default('all'),
  sensitivity: z.enum(['strict', 'balanced', 'broad']).default('strict'),
  assetId: IdSchema.nullable().optional(),
  includeIgnored: z.boolean().default(false),
});
export type DuplicateQuery = z.infer<typeof DuplicateQuerySchema>;
export const DuplicateGroupSchema = z.object({
  id: z.string().regex(/^[a-f0-9]{64}$/),
  kind: z.enum(['exact', 'visual']),
  count: CountSchema,
  reference: DuplicateFileSchema,
  preview: z.array(DuplicateFileSchema).max(3),
});
export type DuplicateGroup = z.infer<typeof DuplicateGroupSchema>;
export const DuplicatePageSchema = pageOf(DuplicateGroupSchema);
export type DuplicatePage = z.infer<typeof DuplicatePageSchema>;
export const DuplicateMemberSchema = z.object({
  file: DuplicateFileSchema,
  distance: z.number().int().min(0).max(64).nullable(),
  ignored: z.boolean(),
  /** The dismissed pair may refer to another member after a larger reference was imported. */
  ignoredReferenceId: IdSchema.nullable(),
});
export const DuplicateDetailSchema = pageOf(DuplicateMemberSchema).extend({
  reference: DuplicateFileSchema.nullable(),
});
export type DuplicateDetail = z.infer<typeof DuplicateDetailSchema>;
export const DuplicateStatusSchema = z.object({
  total: CountSchema,
  indexed: CountSchema,
  pending: CountSchema,
  unavailable: CountSchema,
  paused: z.boolean(),
  revision: CountSchema,
});
export type DuplicateStatus = z.infer<typeof DuplicateStatusSchema>;

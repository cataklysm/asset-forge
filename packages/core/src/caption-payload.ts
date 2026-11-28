import { CaptionFilePayloadSchema, type CaptionFilePayload } from '@assetforge/contracts';
import { JobError } from './job-types.js';

// The payload of a `vision.caption_file` job: read for a run, and rewritten when its jobs move to another provider.

/**
 * The payload of a caption job.
 *
 * @param payload the stored payload
 * @returns the parsed payload
 * @throws JobError with `internal_error` for a payload that does not parse (for example one of a newer app version)
 */
export function parseCaptionPayload(payload: unknown): CaptionFilePayload {
  const parsed = CaptionFilePayloadSchema.safeParse(payload);
  if (!parsed.success) throw new JobError('internal_error');
  return parsed.data;
}

/**
 * The payload of a caption job moved to another provider entry and model: the entry's id and name and the model
 * replace the stored ones; the prompt and `force` stay.
 *
 * @param payload the stored payload
 * @param to the target entry's id and name and the model
 * @returns the rewritten payload
 * @throws JobError with `internal_error` for a payload that does not parse
 */
export function rewriteCaptionForProvider(
  payload: unknown,
  to: { id: string; name: string; model: string },
): CaptionFilePayload {
  const stored = parseCaptionPayload(payload);
  return { ...stored, providerId: to.id, providerName: to.name, model: to.model };
}

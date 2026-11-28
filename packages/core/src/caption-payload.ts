import { CAPTION_NOT_SUPPORTED_MESSAGE, type CaptionFilePayload } from '@assetforge/contracts';
import { InvalidOperationError } from './errors.js';

// The payload of a `vision.caption_file` job: read for a run, and rewritten when its jobs move to another provider.
// Stubs so far: both are refused.

/**
 * The payload of a caption job.
 *
 * @param _payload the stored payload
 * @returns the parsed payload
 * @throws InvalidOperationError with `CAPTION_NOT_SUPPORTED_MESSAGE` (stub)
 */
export function parseCaptionPayload(_payload: unknown): CaptionFilePayload {
  throw new InvalidOperationError(CAPTION_NOT_SUPPORTED_MESSAGE);
}

/**
 * The payload of a caption job moved to another provider entry and model.
 *
 * @param _payload the stored payload
 * @param _to the target entry's name and the model
 * @returns the rewritten payload
 * @throws InvalidOperationError with `CAPTION_NOT_SUPPORTED_MESSAGE` (stub)
 */
export function rewriteCaptionForProvider(_payload: unknown, _to: { name: string; model: string }): CaptionFilePayload {
  throw new InvalidOperationError(CAPTION_NOT_SUPPORTED_MESSAGE);
}

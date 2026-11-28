import {
  CAPTION_NOT_SUPPORTED_MESSAGE,
  type AnalysisTarget,
  type CaptionPreview,
  type EnqueueCaptionResult,
} from '@assetforge/contracts';
import { InvalidOperationError } from './errors.js';
import type { WorkspaceSession } from './session.js';

// The start of caption jobs: what a start of a target would do, and one job per file it takes.
// Stubs so far: both are refused.

/** A caption start: the target, whether present captions are redone, and the resolved provider, model and prompt. */
export interface EnqueueCaptionRequest {
  /** The files the start covers. */
  target: AnalysisTarget;
  /** Also take files with a caption: an `ai` one is replaced, a `manual` one gets a proposal. */
  force: boolean;
  /** The model the jobs ask. */
  model: string;
  /** The provider entry; its id is the jobs' lane, its name is copied into the payload. */
  provider: { id: string; name: string };
  /** A copy of the caption prompt. */
  prompt: { name: string; text: string };
}

/**
 * What a caption start of this target would do, as counts.
 *
 * @param _session the open workspace
 * @param _request the target and whether present captions are redone
 * @returns the counts
 * @throws InvalidOperationError with `CAPTION_NOT_SUPPORTED_MESSAGE` (stub)
 */
export async function previewCaptions(
  _session: WorkspaceSession,
  _request: { target: AnalysisTarget; force: boolean },
): Promise<CaptionPreview> {
  throw new InvalidOperationError(CAPTION_NOT_SUPPORTED_MESSAGE);
}

/**
 * Creates one caption job per file the start takes; the others are counted as skipped.
 *
 * @param _session the open workspace
 * @param _request the start
 * @returns the number of jobs and the skipped counts
 * @throws InvalidOperationError with `CAPTION_NOT_SUPPORTED_MESSAGE` (stub)
 */
export async function enqueueCaptions(
  _session: WorkspaceSession,
  _request: EnqueueCaptionRequest,
): Promise<EnqueueCaptionResult> {
  throw new InvalidOperationError(CAPTION_NOT_SUPPORTED_MESSAGE);
}

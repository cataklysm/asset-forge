import { JobError, type JobEffects, type JobHandler } from './job-types.js';
import type { ModelImageSource, VisionProvider } from './ports/vision-provider.js';
import type { WorkspaceSession } from './session.js';

// The `vision.caption_file` job: asks the vision provider of the job's lane for a caption of one image.
// A stub so far: every run fails.

/** What the `vision.caption_file` job needs. */
export interface CaptionFileHandlerDependencies {
  /** The open workspace. */
  session: WorkspaceSession;
  /** The provider of the job's lane (its entry id) when the job runs; null when that entry does not exist or cannot be used. */
  vision: (lane: string) => VisionProvider | null;
  /** Makes the model JPEG of a file. */
  images: ModelImageSource;
  /** Told about the file once its caption or proposal was stored. */
  effects?: JobEffects;
}

/**
 * The handler of `vision.caption_file`.
 *
 * @param _dependencies the workspace, the providers of the lanes, the image maker and the effects
 * @returns the job handler (stub: every run fails with `internal_error`)
 */
export function createCaptionFileHandler(_dependencies: CaptionFileHandlerDependencies): JobHandler {
  return {
    resourceClass: 'local_gpu',
    onInterrupted: 'requeue',
    run: failRun,
  };
}

/**
 * The run of the stub handler.
 *
 * @returns never
 * @throws JobError with `internal_error`
 */
async function failRun(): Promise<void> {
  throw new JobError('internal_error');
}

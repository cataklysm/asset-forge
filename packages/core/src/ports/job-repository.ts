import type {
  JobErrorCode,
  JobResult,
  JobStatus,
  JobView,
  JobOperation,
  ResourceClass,
  TrainingSetExportResult,
} from '@assetforge/contracts';
import type { Job, NewJob } from '../job-types.js';

/** The persistent job queue of a workspace. Every transition is guarded by the status it starts from. */
export interface JobRepository {
  /** Summaries of complete operations, oldest first regardless of status; filters select operations containing matching jobs. */
  operations(filter: {
    limit: number;
    offset: number;
    status?: JobStatus;
    lane?: string | null;
    laneOutside?: { resourceClasses: readonly ResourceClass[]; lanes: readonly string[] };
  }): Promise<{ items: JobOperation[]; total: number }>;
  /**
   * One transaction. Inserts each job as `queued`, attempt 0; a job whose dedupe key is held by an active job (or by
   * an earlier job of the same call) is skipped.
   *
   * @param request the jobs and the time
   * @returns the inserted ids
   */
  enqueue(request: { jobs: readonly NewJob[]; now: string }): Promise<string[]>;
  /**
   * One job.
   *
   * @param id the job
   * @returns the job; null for an unknown id
   */
  get(id: string): Promise<Job | null>;
  /**
   * Every job in one status.
   *
   * @param status the status
   * @returns the jobs, oldest created_at first, then id
   */
  listByStatus(status: JobStatus): Promise<Job[]>;
  /** @param type job type @returns active ids only, without deserializing unrelated job payloads */
  activeIdsOfType(type: string): Promise<string[]>;
  /** @param profileId site profile @returns whether a valid v2 download of this profile is active */
  hasActiveDownloadForProfile(profileId: string): Promise<boolean>;
  /**
   * Oldest job (created_at, id) of the class and one of `types` that is `queued`, or `retry_wait` with run_after <= now,
   * whose lane is not in `excludeLanes` (`null` in it excludes the jobs without a lane). Atomically sets `running`,
   * attempt + 1, started_at = now, clears run_after and the error.
   *
   * @param request the resource class, the job types, the time and the lanes to leave out
   * @returns the claimed job; null when none is due
   */
  claimNext(request: {
    resourceClass: ResourceClass;
    types: readonly string[];
    now: string;
    excludeLanes?: readonly (string | null)[];
  }): Promise<Job | null>;
  /**
   * When the next retry of these types is due.
   *
   * @param types the job types
   * @param excludeLanes the lanes to leave out
   * @returns the earliest run_after of `retry_wait` jobs of these types whose lane is not in `excludeLanes`; null when
   *   there is none
   */
  nextRunAfter(types: readonly string[], excludeLanes?: readonly (string | null)[]): Promise<string | null>;
  /**
   * running → succeeded | failed | cancelled, finished_at = now, message from JOB_ERROR_MESSAGES.
   * `settled` runs inside the transaction, once and only when the row changed; a throw rolls the end back.
   *
   * @param id the job
   * @param end the final status, the error code (null for none), the time and the optional `settled` step
   * @returns false when the row is not `running`
   */
  finish(
    id: string,
    end: {
      status: 'succeeded' | 'failed' | 'cancelled';
      errorCode: JobErrorCode | null;
      now: string;
      settled?: () => void;
    },
  ): Promise<boolean>;
  /**
   * running → retry_wait with run_after and the error.
   *
   * @param id the job
   * @param retry the error code, when the retry is due and the time
   * @returns false when the row is not `running`
   */
  scheduleRetry(id: string, retry: { errorCode: JobErrorCode; runAfter: string; now: string }): Promise<boolean>;
  /**
   * Sets file_id and result of a running job; `fileId` null clears it (a `filtered` download keeps no file).
   *
   * @param id the job
   * @param outcome the file, the result and the time
   * @returns false when the row is not `running` or the file does not exist
   */
  setOutcome(id: string, outcome: { fileId: string | null; result: JobResult | null; now: string }): Promise<boolean>;
  /**
   * Stores the result of a running training set export as JSON in the result column.
   *
   * @param id the job
   * @param outcome the counts and folder name, and the time
   * @returns false when the row is not `running`
   */
  setExportResult(id: string, outcome: { result: TrainingSetExportResult; now: string }): Promise<boolean>;
  /**
   * queued | retry_wait jobs of these types in this lane (`null` is the jobs without one) whose run_after is null or
   * earlier than `until`: status retry_wait, run_after = until; attempt and error untouched.
   *
   * @param hold the job types, the lane, the end of the hold and the time
   * @returns how many jobs were held
   */
  holdLane(hold: { types: readonly string[]; lane: string | null; until: string; now: string }): Promise<number>;
  /**
   * running → queued, attempt − 1 (not below 0), started_at cleared.
   *
   * @param id the job
   * @param now the time
   * @returns false when the row is not `running`
   */
  release(id: string, now: string): Promise<boolean>;
  /**
   * queued | retry_wait | waiting_remote → cancelled, for one job or for all. `settled` runs inside the transaction
   * with each cancelled job; a throw rolls every cancel back.
   *
   * @param cancel the job (absent: all), the time and the optional `settled` step
   * @returns how many jobs were cancelled
   */
  cancelPending(cancel: { id?: string; now: string; settled?: (job: Job) => void }): Promise<number>;
  /**
   * One transaction over the jobs of one file: when one of them is `running` and of a type in `refuseRunning`,
   * changes nothing and answers `refused: true`; otherwise every queued, retry_wait or waiting_remote job of the
   * file becomes cancelled like `cancelPending` (with `settled` per job, a throw rolls every cancel back).
   *
   * @param cancel the file, the job types whose running job refuses the cancel, the time and the optional `settled`
   *   step
   * @returns whether the cancel was refused and how many jobs were cancelled
   */
  cancelPendingOfFile(cancel: {
    fileId: string;
    refuseRunning: readonly string[];
    now: string;
    settled?: (job: Job) => void;
  }): Promise<{ refused: boolean; cancelled: number }>;
  /**
   * failed | cancelled → queued with attempt 0, error, run_after, started_at and finished_at cleared; for one job or
   * for all, newest created_at first, skipping a job whose dedupe key is held by an active job and a job of one of
   * `excludeTypes`. Clears `result`, and for `FILE_DOWNLOAD_JOB` jobs `file_id`.
   *
   * @param retry the job (absent: all), the time and the job types never retried
   * @returns how many jobs were queued again
   */
  retry(retry: { id?: string; now: string; excludeTypes?: readonly string[] }): Promise<number>;
  /**
   * Deletes every succeeded, failed or cancelled job.
   *
   * @returns how many jobs were deleted
   */
  clearFinished(): Promise<number>;
  /**
   * The size of the queue per status.
   *
   * @returns the number of jobs in every status
   */
  counts(): Promise<Record<JobStatus, number>>;
  /**
   * Oldest created_at first, then id ascending; with `lane` only the jobs of that lane (null: the jobs without one). `fileName` is the file's
   * original name, `providerId` the lane, `providerName` and `model` come from `analysisJobFields` of the payload,
   * `url` and `host` from `downloadJobFields`, `result` from the stored column. A `FILE_DOWNLOAD_JOB` answers
   * `providerId`, `providerName` and `model` null. `ids` narrows the list to those jobs within the other filters.
   * `laneOutside` narrows it to the jobs of those resource classes that have a lane and whose lane is not one of
   * `lanes`, such as the jobs of a provider entry that no longer exists.
   *
   * @param filter the page, and the status, lane, lanes outside and ids to narrow it to
   * @returns the page and the total
   */
  list(filter: {
    limit: number;
    offset: number;
    status?: JobStatus;
    lane?: string | null;
    laneOutside?: { resourceClasses: readonly ResourceClass[]; lanes: readonly string[] };
    ids?: readonly string[];
    operationId?: string;
  }): Promise<{ items: JobView[]; total: number }>;
  /**
   * The `file.download` jobs in `queued` or `retry_wait` whose payload targets the asset.
   *
   * @param assetId the asset
   * @returns the jobs
   */
  waitingDownloadsOfAsset(assetId: string): Promise<Job[]>;
  /**
   * Jobs of these types in `queued` or `retry_wait`, counted per lane, in one query; lanes without such a job are
   * left out. Each lane carries the payload `latestPayloadOfLane` answers for it.
   *
   * @param types the job types
   * @returns the lane, its number of waiting jobs and the raw payload of its newest job of these types, per lane
   */
  waitingByLane(types: readonly string[]): Promise<{ lane: string | null; waiting: number; latestPayload: unknown }[]>;
  /**
   * The payload of the newest job (created_at, then id) of these types and lane in any status.
   *
   * @param types the job types
   * @param lane the lane; `null` is the jobs without one
   * @returns the raw payload; null when there is none
   */
  latestPayloadOfLane(types: readonly string[], lane: string | null): Promise<unknown | null>;
  /**
   * Jobs of these types and lane in `queued`, `retry_wait`, `running` or `waiting_remote`.
   *
   * @param types the job types
   * @param lane the lane
   * @returns how many there are
   */
  countActiveInLane(types: readonly string[], lane: string): Promise<number>;
  /**
   * One transaction. Every job of these types and `fromLane` in `queued` or `retry_wait` gets `toLane`, the payload
   * `rewrite` answers, status `queued`, attempt 0, and run_after and the error cleared. Refused, changing nothing,
   * when both lanes are the same (InvalidOperationError `Jobs cannot be moved onto the same lane`) and when a rewrite
   * answers a value without a JSON form such as undefined (Error `A job payload must be JSON`).
   *
   * @param reroute the job types, the source lane (`null` is the jobs without one), the target lane, the payload
   *   rewrite (given the payload and the job type) and the time
   * @returns how many jobs moved
   */
  rerouteWaiting(reroute: {
    types: readonly string[];
    fromLane: string | null;
    toLane: string;
    rewrite: (payload: unknown, type: string) => unknown;
    now: string;
  }): Promise<number>;
  /**
   * One transaction. Every active job of these types without a lane gets `lane` and the payload `rewrite` answers;
   * a row for which `rewrite` answers null, or a value without a JSON form such as undefined, is left as it is.
   * Status and attempt stay.
   *
   * @param assignment the job types, the lane, the payload rewrite (given the payload and the job type) and the time
   * @returns how many jobs changed
   */
  assignLane(assignment: {
    types: readonly string[];
    lane: string;
    rewrite: (payload: unknown, type: string) => unknown | null;
    now: string;
  }): Promise<number>;
  /**
   * The active or latest job of this type for the file: the newest active job (created_at, then id)
   * when there is one, otherwise the newest job whatever its status.
   *
   * @param fileId the file
   * @param type the job type
   * @returns the job; null when there is none
   */
  latestForFile(fileId: string, type: string): Promise<Job | null>;
  /**
   * Every job of the file in `queued`, `retry_wait`, `running` or `waiting_remote`.
   *
   * @param fileId the file
   * @returns the active jobs
   */
  activeForFile(fileId: string): Promise<Job[]>;
}

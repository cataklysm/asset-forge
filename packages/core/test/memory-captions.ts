import { ACTIVE_JOB_STATUSES, CAPTION_FILE_JOB, type AnalysisTarget, type FileRecord } from '@assetforge/contracts';
import type { Job } from '../src/job-types.js';
import type {
  CaptionProposalOutcome,
  CaptionRecord,
  CaptionRepository,
  CaptionTargetCounts,
  CaptionTargetEntry,
  CaptionTargetReader,
  FileCaptionRows,
  JobCaptionOutcome,
  ManualSaveOutcome,
  StoredCaption,
  StoredCaptionProposal,
} from '../src/ports/caption-repositories.js';
import type { InMemoryDatabase } from './fakes.js';

// In-memory captions for the core tests, mirroring the decision table of the SQLite caption repository. The fake
// database builds both classes without arguments; `connectCaptions` hands them the files and jobs they read.

/** Whether a file exists, and whether it is in the trash. */
type FileState = 'unknown' | 'live' | 'trashed';

/** The files and jobs the caption fakes read, from the in-memory database. */
interface CaptionSources {
  /** The file rows by id. */
  records: Map<string, FileRecord>;
  /** The job rows. */
  jobs: readonly Job[];
  /** The file ids of a target, as the in-memory analysis target reader resolves them. */
  fileIdsOf: (target: AnalysisTarget) => Promise<string[]>;
  /** Whether an asset is in the trash. */
  assetTrashed: (assetId: string) => boolean;
}

/**
 * Hands the caption fakes of an in-memory database the files and jobs they read. Call it once after the database
 * exists; the target files are resolved exactly as the in-memory analysis target reader resolves them.
 *
 * @param database the in-memory database
 */
export function connectCaptions(database: InMemoryDatabase): void {
  // The analysis reader's target resolution is private to the fake; reusing it keeps both readers in step.
  const analysisTargets = database.analysisTargets as unknown as {
    fileIdsOf(target: AnalysisTarget): Promise<string[]>;
  };
  const sources: CaptionSources = {
    records: database.files.records,
    jobs: database.jobs.rows,
    fileIdsOf: (target) => analysisTargets.fileIdsOf(target),
    assetTrashed: (assetId) => database.assets.isTrashed(assetId),
  };
  database.captions.sources = sources;
  database.captionTargets.sources = sources;
  database.captionTargets.captions = database.captions;
}

/**
 * The state of a file in the sources.
 *
 * @param sources the connected sources
 * @param fileId the file
 * @returns unknown, live or trashed
 */
function fileStateOf(sources: CaptionSources | null, fileId: string): FileState {
  if (sources === null) throw new Error('connectCaptions was not called for this database');
  const record = sources.records.get(fileId);
  if (record === undefined) return 'unknown';
  return record.deletedAt === null ? 'live' : 'trashed';
}

/**
 * The `updatedAt` of a write: `now`, or 1 ms after the stored value when `now` is not after it, so every write of
 * a file gets a strictly newer time.
 *
 * @param stored the stored caption; null when there is none
 * @param now the time of the write
 * @returns the time to store
 */
function nextUpdatedAt(stored: StoredCaption | null, now: string): string {
  if (stored === null || now > stored.updatedAt) return now;
  return new Date(Date.parse(stored.updatedAt) + 1).toISOString();
}

/** The captions and caption proposals of the in-memory workspace. */
export class InMemoryCaptions implements CaptionRepository {
  /** The captions by file id. */
  readonly captions = new Map<string, StoredCaption>();
  /** The proposals by file id. */
  readonly proposals = new Map<string, StoredCaptionProposal>();
  /** Set by `connectCaptions`: the files the writes check. */
  sources: CaptionSources | null = null;

  /**
   * The caption and the proposal of a file.
   *
   * @param fileId the file
   * @returns both rows, each null when absent
   */
  async get(fileId: string): Promise<FileCaptionRows> {
    return { caption: this.captions.get(fileId) ?? null, proposal: this.proposals.get(fileId) ?? null };
  }

  /**
   * The owner's save: refused when the stored caption is not the base; null removes caption and proposal.
   *
   * @param input the file, the cleaned text or null, the base and the time
   * @returns the outcome
   */
  async saveManual(input: {
    fileId: string;
    text: string | null;
    baseUpdatedAt: string | null;
    now: string;
  }): Promise<ManualSaveOutcome> {
    const state = fileStateOf(this.sources, input.fileId);
    if (state !== 'live') return state === 'unknown' ? 'missing' : 'trashed';
    const stored = this.captions.get(input.fileId) ?? null;
    if ((stored?.updatedAt ?? null) !== input.baseUpdatedAt) return 'changed';
    if (input.text === null) {
      this.captions.delete(input.fileId);
      this.proposals.delete(input.fileId);
      return 'saved';
    }
    this.captions.set(input.fileId, {
      fileId: input.fileId,
      text: input.text,
      origin: 'manual',
      providerName: null,
      model: null,
      promptName: null,
      updatedAt: nextUpdatedAt(stored, input.now),
    });
    return 'saved';
  }

  /**
   * An AI caption with its record, whatever was there; the proposal goes.
   *
   * @param input the file, the cleaned text, the record and the time
   * @returns the outcome
   */
  async saveAi(input: {
    fileId: string;
    text: string;
    record: CaptionRecord;
    now: string;
  }): Promise<'saved' | 'trashed' | 'missing'> {
    const state = fileStateOf(this.sources, input.fileId);
    if (state !== 'live') return state === 'unknown' ? 'missing' : 'trashed';
    this.writeAi(input.fileId, input.text, input.record, input.now);
    return 'saved';
  }

  /**
   * The decision table: none is captioned, `ai` replaced with force, `manual` gets a proposal with force, else
   * nothing.
   *
   * @param input the file, the cleaned text, the record, the force flag and the time
   * @returns the outcome
   */
  async applyJobResult(input: {
    fileId: string;
    text: string;
    record: CaptionRecord;
    force: boolean;
    now: string;
  }): Promise<JobCaptionOutcome> {
    const state = fileStateOf(this.sources, input.fileId);
    if (state !== 'live') return state === 'unknown' ? 'missing' : 'trashed';
    const stored = this.captions.get(input.fileId) ?? null;
    if (stored === null) {
      this.writeAi(input.fileId, input.text, input.record, input.now);
      return 'captioned';
    }
    if (!input.force) return 'already_captioned';
    if (stored.origin === 'ai') {
      this.writeAi(input.fileId, input.text, input.record, input.now);
      return 'replaced';
    }
    this.proposals.set(input.fileId, {
      fileId: input.fileId,
      text: input.text,
      ...input.record,
      createdAt: input.now,
    });
    return 'proposed';
  }

  /**
   * Replaces the caption with the proposal named by its creation time; origin `ai` with the proposal's record.
   *
   * @param input the file, the proposal's creation time and the time
   * @returns the outcome
   */
  async acceptProposal(input: { fileId: string; createdAt: string; now: string }): Promise<CaptionProposalOutcome> {
    const state = fileStateOf(this.sources, input.fileId);
    if (state !== 'live') return state === 'unknown' ? 'missing' : 'trashed';
    const proposal = this.proposals.get(input.fileId);
    if (proposal === undefined) return 'missing';
    if (proposal.createdAt !== input.createdAt) return 'stale';
    const record = { providerName: proposal.providerName, model: proposal.model, promptName: proposal.promptName };
    this.writeAi(input.fileId, proposal.text, record, input.now);
    return 'accepted';
  }

  /**
   * Deletes the proposal of a file; idempotent.
   *
   * @param fileId the file
   */
  async discardProposal(fileId: string): Promise<void> {
    this.proposals.delete(fileId);
  }

  /**
   * The purge transaction: the caption and the proposal go with the file.
   *
   * @param fileId the purged file
   */
  purge(fileId: string): void {
    this.captions.delete(fileId);
    this.proposals.delete(fileId);
  }

  /**
   * Stores an AI caption and deletes the proposal, which exists only beside a manual caption.
   *
   * @param fileId the file
   * @param text the cleaned text
   * @param record the provider name, model and prompt name
   * @param now the time of the write
   */
  private writeAi(fileId: string, text: string, record: CaptionRecord, now: string): void {
    const stored = this.captions.get(fileId) ?? null;
    this.captions.set(fileId, { fileId, text, origin: 'ai', ...record, updatedAt: nextUpdatedAt(stored, now) });
    this.proposals.delete(fileId);
  }
}

/** The in-memory caption targets over the connected files, captions and jobs. */
export class InMemoryCaptionTargets implements CaptionTargetReader {
  /** Set by `connectCaptions`: the files and jobs. */
  sources: CaptionSources | null = null;
  /** Set by `connectCaptions`: the captions. */
  captions: InMemoryCaptions | null = null;
  /** How often `page` was called. */
  pageCalls = 0;

  /**
   * One page of the target's files, ordered by id.
   *
   * @param input the target, the MIME types, the id after which the page starts and the page size
   * @returns the entries
   */
  async page(input: {
    target: AnalysisTarget;
    mimeTypes: readonly string[];
    afterId: string | null;
    limit: number;
  }): Promise<CaptionTargetEntry[]> {
    this.pageCalls++;
    const entries = await this.entries(input.target, input.mimeTypes);
    return entries.filter((entry) => input.afterId === null || entry.fileId > input.afterId).slice(0, input.limit);
  }

  /**
   * The target's files, counted into disjoint groups: not captionable, queued, then by origin.
   *
   * @param input the target and the MIME types
   * @returns the counts
   */
  async count(input: { target: AnalysisTarget; mimeTypes: readonly string[] }): Promise<CaptionTargetCounts> {
    const counts: CaptionTargetCounts = { notAnalysable: 0, alreadyQueued: 0, missing: 0, ai: 0, manual: 0 };
    for (const entry of await this.entries(input.target, input.mimeTypes)) {
      if (!entry.captionable) counts.notAnalysable++;
      else if (entry.queued) counts.alreadyQueued++;
      else if (entry.origin === null) counts.missing++;
      else counts[entry.origin]++;
    }
    return counts;
  }

  /**
   * Every file of the target as an entry, ordered by id.
   *
   * @param target the target
   * @param mimeTypes the MIME types that can carry a caption
   * @returns the entries
   */
  private async entries(target: AnalysisTarget, mimeTypes: readonly string[]): Promise<CaptionTargetEntry[]> {
    const sources = this.sources;
    if (sources === null || this.captions === null) {
      throw new Error('connectCaptions was not called for this database');
    }
    const ids = [...new Set(await sources.fileIdsOf(target))].sort();
    const queued = queuedFileIds(sources.jobs);
    return ids.map((fileId) => {
      const record = sources.records.get(fileId)!;
      const captionable =
        record.status === 'complete' &&
        record.deletedAt === null &&
        !(record.assetId !== null && sources.assetTrashed(record.assetId)) &&
        mimeTypes.includes(record.mimeType);
      return {
        fileId,
        captionable,
        origin: this.captions!.captions.get(fileId)?.origin ?? null,
        queued: queued.has(fileId),
      };
    });
  }
}

/**
 * The files an active caption job holds.
 *
 * @param jobs the job rows
 * @returns their file ids
 */
function queuedFileIds(jobs: readonly Job[]): Set<string | null> {
  const active = ACTIVE_JOB_STATUSES as readonly string[];
  return new Set(
    jobs.filter((job) => job.type === CAPTION_FILE_JOB && active.includes(job.status)).map((job) => job.fileId),
  );
}

import type { AnalysisTarget, CaptionOrigin } from '@assetforge/contracts';

// The image captions of a workspace: one caption and at most one waiting proposal per file, and the enumeration of
// the files a caption start covers.

/** Which provider entry, model and analysis prompt wrote a caption or a proposal, as they were then. */
export interface CaptionRecord {
  /** The provider entry's name. */
  providerName: string;
  /** The model that answered. */
  model: string;
  /** The analysis prompt's name. */
  promptName: string;
}

/** The stored caption of a file. */
export interface StoredCaption {
  /** The file. */
  fileId: string;
  /** The cleaned text, 1 to 8000 characters. */
  text: string;
  /** `manual` when the owner wrote or edited it, `ai` when a model wrote it. */
  origin: CaptionOrigin;
  /** The provider entry's name; null for a manual caption. */
  providerName: string | null;
  /** The model; null for a manual caption. */
  model: string | null;
  /** The analysis prompt's name; null for a manual caption. */
  promptName: string | null;
  /** When the caption was last written. */
  updatedAt: string;
}

/** A caption a job proposed in place of a manual one, waiting for the owner. */
export interface StoredCaptionProposal extends CaptionRecord {
  /** The file. */
  fileId: string;
  /** The proposed text. */
  text: string;
  /** When the proposal was written; names it on accept. */
  createdAt: string;
}

/** The caption and the proposal of one file. */
export interface FileCaptionRows {
  /** The caption; null when the file has none. */
  caption: StoredCaption | null;
  /** The waiting proposal; null when there is none. */
  proposal: StoredCaptionProposal | null;
}

/** What a manual save did: written, refused because the caption changed, or the file is trashed or gone. */
export type ManualSaveOutcome = 'saved' | 'changed' | 'trashed' | 'missing';

/** What a caption job's result did to the file. */
export type JobCaptionOutcome = 'captioned' | 'replaced' | 'proposed' | 'already_captioned' | 'trashed' | 'missing';

/** What accepting a caption proposal did. */
export type CaptionProposalOutcome = 'accepted' | 'missing' | 'stale' | 'trashed';

/** The captions and caption proposals of the files. */
export interface CaptionRepository {
  /**
   * The caption and the proposal of a file, also of a trashed one.
   *
   * @param fileId the file
   * @returns both rows, each null when absent
   */
  get(fileId: string): Promise<FileCaptionRows>;
  /**
   * `text` null removes the caption and its proposal; otherwise origin `manual`, the proposal kept.
   *
   * @param input the file, the cleaned text or null, the `updatedAt` the editor started from and the time
   * @returns the outcome
   */
  saveManual(input: {
    fileId: string;
    text: string | null;
    baseUpdatedAt: string | null;
    now: string;
  }): Promise<ManualSaveOutcome>;
  /**
   * Origin `ai` with the record, whatever was there; deletes the proposal.
   *
   * @param input the file, the cleaned text, the record and the time
   * @returns the outcome
   */
  saveAi(input: {
    fileId: string;
    text: string;
    record: CaptionRecord;
    now: string;
  }): Promise<'saved' | 'trashed' | 'missing'>;
  /**
   * The decision table of the spec, in one transaction.
   *
   * @param input the file, the cleaned text, the record, whether the start forced it and the time
   * @returns the outcome
   */
  applyJobResult(input: {
    fileId: string;
    text: string;
    record: CaptionRecord;
    force: boolean;
    now: string;
  }): Promise<JobCaptionOutcome>;
  /**
   * Replaces the caption with the proposal named by its creation time.
   *
   * @param input the file, the proposal's creation time and the time
   * @returns the outcome
   */
  acceptProposal(input: { fileId: string; createdAt: string; now: string }): Promise<CaptionProposalOutcome>;
  /**
   * Deletes the proposal of a file; idempotent.
   *
   * @param fileId the file
   */
  discardProposal(fileId: string): Promise<void>;
}

/** One file a caption start covers. */
export interface CaptionTargetEntry {
  /** The file. */
  fileId: string;
  /** Whether the file can carry a caption (complete, outside the trash, of an analysable MIME type). */
  captionable: boolean;
  /** The origin of its caption; null when it has none. */
  origin: CaptionOrigin | null;
  /** Whether a caption job of the file is active. */
  queued: boolean;
}

/** The files a caption start covers, counted. */
export interface CaptionTargetCounts {
  /** Files that cannot carry a caption. */
  notAnalysable: number;
  /** Captionable files with an active caption job. */
  alreadyQueued: number;
  /** Captionable files without a caption. */
  missing: number;
  /** Captionable files with a caption of origin `ai`. */
  ai: number;
  /** Captionable files with a caption of origin `manual`. */
  manual: number;
}

/** The enumeration of the files a caption start covers. */
export interface CaptionTargetReader {
  /**
   * One page of the target's files, ordered by id.
   *
   * @param input the target, the analysable MIME types, the id after which the page starts and the page size
   * @returns the entries
   */
  page(input: {
    target: AnalysisTarget;
    mimeTypes: readonly string[];
    afterId: string | null;
    limit: number;
  }): Promise<CaptionTargetEntry[]>;
  /**
   * The target's files, counted.
   *
   * @param input the target and the analysable MIME types
   * @returns the counts
   */
  count(input: { target: AnalysisTarget; mimeTypes: readonly string[] }): Promise<CaptionTargetCounts>;
}

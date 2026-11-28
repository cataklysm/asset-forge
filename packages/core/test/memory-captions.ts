import { CAPTION_NOT_SUPPORTED_MESSAGE } from '@assetforge/contracts';
import { InvalidOperationError } from '../src/errors.js';
import type {
  CaptionRepository,
  CaptionTargetCounts,
  CaptionTargetEntry,
  CaptionTargetReader,
  FileCaptionRows,
  StoredCaption,
  StoredCaptionProposal,
} from '../src/ports/caption-repositories.js';

// In-memory captions for the core tests. A skeleton so far: reads answer nothing, writes are refused.

/** The captions and caption proposals of the in-memory workspace. */
export class InMemoryCaptions implements CaptionRepository {
  /** The captions by file id. */
  readonly captions = new Map<string, StoredCaption>();
  /** The proposals by file id. */
  readonly proposals = new Map<string, StoredCaptionProposal>();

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
   * Refused by the skeleton.
   *
   * @returns never
   */
  async saveManual(): Promise<never> {
    return refuse();
  }

  /**
   * Refused by the skeleton.
   *
   * @returns never
   */
  async saveAi(): Promise<never> {
    return refuse();
  }

  /**
   * Refused by the skeleton.
   *
   * @returns never
   */
  async applyJobResult(): Promise<never> {
    return refuse();
  }

  /**
   * Refused by the skeleton.
   *
   * @returns never
   */
  async acceptProposal(): Promise<never> {
    return refuse();
  }

  /**
   * Refused by the skeleton.
   *
   * @returns never
   */
  async discardProposal(): Promise<never> {
    return refuse();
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
}

/** The in-memory caption targets. A skeleton so far: no files. */
export class InMemoryCaptionTargets implements CaptionTargetReader {
  /**
   * No entries.
   *
   * @returns an empty page
   */
  async page(): Promise<CaptionTargetEntry[]> {
    return [];
  }

  /**
   * Zero counts.
   *
   * @returns the counts
   */
  async count(): Promise<CaptionTargetCounts> {
    return { notAnalysable: 0, alreadyQueued: 0, missing: 0, ai: 0, manual: 0 };
  }
}

/**
 * Refuses a write the skeleton does not support.
 *
 * @returns never
 * @throws InvalidOperationError with `CAPTION_NOT_SUPPORTED_MESSAGE`
 */
function refuse(): never {
  throw new InvalidOperationError(CAPTION_NOT_SUPPORTED_MESSAGE);
}

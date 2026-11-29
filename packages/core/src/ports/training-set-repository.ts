import type { TrainingSetDetail, TrainingSetRef, TrainingSetSummary } from '@assetforge/contracts';

/** What the export snapshot and the preview need to know about one member. */
export interface TrainingSetMemberState {
  /** The member file. */
  fileId: string;
  /** Its position in the set, ascending. */
  position: number;
  /** The stored size of the binary. */
  sizeBytes: number;
  /** Whether the file is live (outside the trash, asset not trashed) and can carry a caption. */
  available: boolean;
  /** Whether the file has a caption. */
  hasCaption: boolean;
}

/** The training sets of a workspace and their members. */
export interface TrainingSetRepository {
  /**
   * One page of training sets.
   *
   * @param request the words every name or description must contain (folded), and the page
   * @returns the page, ordered by name, and the total
   */
  list(request: {
    query?: string;
    offset: number;
    limit: number;
  }): Promise<{ items: TrainingSetSummary[]; total: number }>;
  /**
   * One training set with its counts.
   *
   * @param id the training set
   * @returns the set; null for an unknown id
   */
  get(id: string): Promise<TrainingSetDetail | null>;
  /**
   * Inserts a training set.
   *
   * @param row the id, name, case-folded name key, description and time
   * @returns `name_taken` when the name key exists, otherwise `inserted`
   */
  insert(row: {
    id: string;
    name: string;
    nameKey: string;
    description: string;
    now: string;
  }): Promise<'inserted' | 'name_taken'>;
  /**
   * Changes the name and description of a training set and sets its `updated_at`.
   *
   * @param id the training set
   * @param change the new values, absent fields stay, and the time
   * @returns whether it was updated, is unknown or the name is taken by another set
   */
  update(
    id: string,
    change: { name?: string; nameKey?: string; description?: string; now: string },
  ): Promise<'updated' | 'missing' | 'name_taken'>;
  /**
   * Deletes a training set and its members; never a file.
   *
   * @param id the training set
   * @returns false for an unknown id
   */
  remove(id: string): Promise<boolean>;
  /**
   * One transaction: skips members already present; 'full' writes nothing. Positions follow fileIds order.
   *
   * @param request the set, the files in order, the time and the most members a set holds
   * @returns the files that were new, `full` when the set would pass `max`, `missing` for an unknown set
   */
  addMembers(request: {
    setId: string;
    fileIds: readonly string[];
    now: string;
    max: number;
  }): Promise<{ added: string[] } | 'full' | 'missing'>;
  /**
   * Removes members and sets the `updated_at` of the set when any was removed.
   *
   * @param request the set, the files and the time
   * @returns how many members were removed
   */
  removeMembers(request: { setId: string; fileIds: readonly string[]; now: string }): Promise<number>;
  /**
   * The training sets a file belongs to.
   *
   * @param fileId the file
   * @returns the sets, ordered by name
   */
  setsOfFile(fileId: string): Promise<TrainingSetRef[]>;
  /**
   * Every member in position order with what the snapshot and the preview need.
   *
   * @param setId the training set
   * @returns the member states
   */
  memberStates(setId: string): Promise<TrainingSetMemberState[]>;
}

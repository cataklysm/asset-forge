import type {
  AddTrainingSetFilesResult,
  CreateTrainingSet,
  ListTrainingSets,
  TrainingSetDetail,
  TrainingSetFiles,
  TrainingSetPage,
  TrainingSetRef,
  UpdateTrainingSet,
} from '@assetforge/contracts';
import type { WorkspaceSession } from './session.js';

// The use cases of training sets: named, ordered lists of captioned images. Filled in by the core lane.

/**
 * The case-folded key a name is unique by.
 *
 * @param name the trimmed name
 * @returns the key
 */
export function trainingSetNameKey(name: string): string {
  void name;
  throw new Error('not implemented');
}

/**
 * One page of training sets.
 *
 * @param session the open workspace
 * @param request the words every name or description must contain, and the page
 * @returns the page
 */
export function listTrainingSets(session: WorkspaceSession, request: ListTrainingSets): Promise<TrainingSetPage> {
  void session;
  void request;
  throw new Error('not implemented');
}

/**
 * One training set with the counts of members an export would leave out.
 *
 * @param session the open workspace
 * @param setId the training set
 * @returns the set
 * @throws NotFoundError for an unknown set
 */
export function getTrainingSet(session: WorkspaceSession, setId: string): Promise<TrainingSetDetail> {
  void session;
  void setId;
  throw new Error('not implemented');
}

/**
 * Creates a training set; the name is trimmed and 1 to 120 characters, the description at most 2000.
 *
 * @param session the open workspace
 * @param request the name and description
 * @returns the new set
 * @throws ValidationFailedError for a bad name or description, InvalidOperationError for a taken name
 */
export function createTrainingSet(session: WorkspaceSession, request: CreateTrainingSet): Promise<TrainingSetDetail> {
  void session;
  void request;
  throw new Error('not implemented');
}

/**
 * Changes the name and description of a training set; an absent field stays.
 *
 * @param session the open workspace
 * @param request the set and the new values
 * @returns the changed set
 * @throws NotFoundError, ValidationFailedError or InvalidOperationError as `createTrainingSet`
 */
export function updateTrainingSet(session: WorkspaceSession, request: UpdateTrainingSet): Promise<TrainingSetDetail> {
  void session;
  void request;
  throw new Error('not implemented');
}

/**
 * Deletes a training set and its member links; never a file.
 *
 * @param session the open workspace
 * @param setId the training set
 * @throws NotFoundError for an unknown set
 */
export function deleteTrainingSet(session: WorkspaceSession, setId: string): Promise<void> {
  void session;
  void setId;
  throw new Error('not implemented');
}

/**
 * Adds files to a training set in request order; a file already in it is skipped without an error.
 *
 * @param session the open workspace
 * @param request the set and the files
 * @returns one result per file and how many were new
 * @throws InvalidOperationError when the set would pass its member limit; nothing is written then
 */
export function addTrainingSetFiles(
  session: WorkspaceSession,
  request: TrainingSetFiles,
): Promise<AddTrainingSetFilesResult> {
  void session;
  void request;
  throw new Error('not implemented');
}

/**
 * Removes files from a training set.
 *
 * @param session the open workspace
 * @param request the set and the files
 * @returns how many members were removed
 */
export function removeTrainingSetFiles(
  session: WorkspaceSession,
  request: TrainingSetFiles,
): Promise<{ removed: number }> {
  void session;
  void request;
  throw new Error('not implemented');
}

/**
 * The training sets a file belongs to.
 *
 * @param session the open workspace
 * @param fileId the file
 * @returns the sets
 */
export function trainingSetsOfFile(session: WorkspaceSession, fileId: string): Promise<TrainingSetRef[]> {
  void session;
  void fileId;
  throw new Error('not implemented');
}

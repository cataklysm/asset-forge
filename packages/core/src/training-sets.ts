import {
  MAX_TRAINING_SET_MEMBERS,
  TRAINING_SET_DESCRIPTION_INVALID_MESSAGE,
  TRAINING_SET_DESCRIPTION_MAX,
  TRAINING_SET_FILE_REFUSED_MESSAGE,
  TRAINING_SET_FULL_MESSAGE,
  TRAINING_SET_NAME_INVALID_MESSAGE,
  TRAINING_SET_NAME_MAX,
  TRAINING_SET_NAME_TAKEN_MESSAGE,
  canCarryCaption,
  type AddTrainingSetFilesResult,
  type CreateTrainingSet,
  type IpcError,
  type ListTrainingSets,
  type TrainingSetDetail,
  type TrainingSetFiles,
  type TrainingSetPage,
  type TrainingSetRef,
  type UpdateTrainingSet,
} from '@assetforge/contracts';
import { InvalidOperationError, NotFoundError, ValidationFailedError } from './errors.js';
import { TRASHED_FILE_MESSAGE } from './file-trash.js';
import type { WorkspaceSession } from './session.js';

// The use cases of training sets: named, ordered lists of captioned images.

/** The refusal of an unknown training set. */
export const TRAINING_SET_NOT_FOUND_MESSAGE = 'This training set does not exist';
/** The per-item answer for an unknown file. */
const FILE_NOT_FOUND_MESSAGE = 'File not found';

/**
 * The case-folded key a name is unique by.
 *
 * @param name the trimmed name
 * @returns the key
 */
export function trainingSetNameKey(name: string): string {
  return name.trim().toLowerCase();
}

/** A checked name and description; an absent field stays absent. */
interface TrainingSetHead {
  name?: string;
  nameKey?: string;
  description?: string;
}

/**
 * Trims and checks the name and description.
 *
 * @param request the name and description as sent
 * @returns the cleaned fields
 * @throws ValidationFailedError for a name outside 1 to 120 characters or a description over 2000
 */
function cleanHead(request: { name?: string; description?: string }): TrainingSetHead {
  const head: TrainingSetHead = {};
  if (request.name !== undefined) {
    const name = request.name.trim();
    if (name === '' || name.length > TRAINING_SET_NAME_MAX) {
      throw new ValidationFailedError(TRAINING_SET_NAME_INVALID_MESSAGE);
    }
    head.name = name;
    head.nameKey = trainingSetNameKey(name);
  }
  if (request.description !== undefined) {
    const description = request.description.trim();
    if (description.length > TRAINING_SET_DESCRIPTION_MAX) {
      throw new ValidationFailedError(TRAINING_SET_DESCRIPTION_INVALID_MESSAGE);
    }
    head.description = description;
  }
  return head;
}

/**
 * One training set.
 *
 * @param session the open workspace
 * @param setId the training set
 * @returns the set
 * @throws NotFoundError for an unknown set
 */
async function requireSet(session: WorkspaceSession, setId: string): Promise<TrainingSetDetail> {
  const set = await session.database.trainingSets.get(setId);
  if (set === null) throw new NotFoundError(TRAINING_SET_NOT_FOUND_MESSAGE);
  return set;
}

/**
 * Why a file cannot be a member.
 *
 * @param session the open workspace
 * @param fileId the file
 * @returns the error to report for the file; null when it may be added
 */
async function refusalOf(session: WorkspaceSession, fileId: string): Promise<IpcError | null> {
  const file = await session.database.files.get(fileId);
  if (file === null) return { code: 'not_found', message: FILE_NOT_FOUND_MESSAGE };
  if (!canCarryCaption(file)) return { code: 'invalid_operation', message: TRAINING_SET_FILE_REFUSED_MESSAGE };
  if (file.deletedAt !== null || file.assetTrashed) return { code: 'invalid_operation', message: TRASHED_FILE_MESSAGE };
  return null;
}

/**
 * One page of training sets.
 *
 * @param session the open workspace
 * @param request the words every name or description must contain, and the page
 * @returns the page
 */
export async function listTrainingSets(session: WorkspaceSession, request: ListTrainingSets): Promise<TrainingSetPage> {
  return session.database.trainingSets.list({
    offset: request.offset,
    limit: request.limit,
    ...(request.query === undefined ? {} : { query: request.query }),
  });
}

/**
 * One training set with the counts of members an export would leave out.
 *
 * @param session the open workspace
 * @param setId the training set
 * @returns the set
 * @throws NotFoundError for an unknown set
 */
export async function getTrainingSet(session: WorkspaceSession, setId: string): Promise<TrainingSetDetail> {
  return requireSet(session, setId);
}

/**
 * Creates a training set; the name is trimmed and 1 to 120 characters, the description at most 2000.
 *
 * @param session the open workspace
 * @param request the name and description
 * @returns the new set
 * @throws ValidationFailedError for a bad name or description, InvalidOperationError for a taken name
 */
export async function createTrainingSet(
  session: WorkspaceSession,
  request: CreateTrainingSet,
): Promise<TrainingSetDetail> {
  const head = cleanHead(request);
  const id = session.newId();
  const outcome = await session.database.trainingSets.insert({
    id,
    name: head.name!,
    nameKey: head.nameKey!,
    description: head.description ?? '',
    now: session.now().toISOString(),
  });
  if (outcome === 'name_taken') throw new InvalidOperationError(TRAINING_SET_NAME_TAKEN_MESSAGE);
  return requireSet(session, id);
}

/**
 * Changes the name and description of a training set; an absent field stays.
 *
 * @param session the open workspace
 * @param request the set and the new values
 * @returns the changed set
 * @throws NotFoundError, ValidationFailedError or InvalidOperationError as `createTrainingSet`
 */
export async function updateTrainingSet(
  session: WorkspaceSession,
  request: UpdateTrainingSet,
): Promise<TrainingSetDetail> {
  const head = cleanHead(request);
  const outcome = await session.database.trainingSets.update(request.setId, {
    ...head,
    now: session.now().toISOString(),
  });
  if (outcome === 'missing') throw new NotFoundError(TRAINING_SET_NOT_FOUND_MESSAGE);
  if (outcome === 'name_taken') throw new InvalidOperationError(TRAINING_SET_NAME_TAKEN_MESSAGE);
  return requireSet(session, request.setId);
}

/**
 * Deletes a training set and its member links; never a file.
 *
 * @param session the open workspace
 * @param setId the training set
 * @throws NotFoundError for an unknown set
 */
export async function deleteTrainingSet(session: WorkspaceSession, setId: string): Promise<void> {
  const removed = await session.database.trainingSets.remove(setId);
  if (!removed) throw new NotFoundError(TRAINING_SET_NOT_FOUND_MESSAGE);
}

/**
 * Adds files to a training set in request order; a file already in it is skipped without an error.
 *
 * @param session the open workspace
 * @param request the set and the files
 * @returns one result per file and how many were new
 * @throws InvalidOperationError when the set would pass its member limit; nothing is written then
 */
export async function addTrainingSetFiles(
  session: WorkspaceSession,
  request: TrainingSetFiles,
): Promise<AddTrainingSetFilesResult> {
  await requireSet(session, request.setId);
  const refusals = new Map<string, IpcError>();
  const accepted: string[] = [];
  for (const fileId of request.fileIds) {
    const refusal = await refusalOf(session, fileId);
    if (refusal === null) accepted.push(fileId);
    else refusals.set(fileId, refusal);
  }
  const outcome = await session.database.trainingSets.addMembers({
    setId: request.setId,
    fileIds: accepted,
    now: session.now().toISOString(),
    max: MAX_TRAINING_SET_MEMBERS,
  });
  if (outcome === 'missing') throw new NotFoundError(TRAINING_SET_NOT_FOUND_MESSAGE);
  if (outcome === 'full') throw new InvalidOperationError(TRAINING_SET_FULL_MESSAGE);
  return {
    items: request.fileIds.map((fileId) => ({ fileId, error: refusals.get(fileId) ?? null })),
    added: outcome.added.length,
  };
}

/**
 * Removes files from a training set.
 *
 * @param session the open workspace
 * @param request the set and the files
 * @returns how many members were removed
 * @throws NotFoundError for an unknown set
 */
export async function removeTrainingSetFiles(
  session: WorkspaceSession,
  request: TrainingSetFiles,
): Promise<{ removed: number }> {
  await requireSet(session, request.setId);
  const removed = await session.database.trainingSets.removeMembers({
    setId: request.setId,
    fileIds: request.fileIds,
    now: session.now().toISOString(),
  });
  return { removed };
}

/**
 * The training sets a file belongs to.
 *
 * @param session the open workspace
 * @param fileId the file
 * @returns the sets
 */
export async function trainingSetsOfFile(session: WorkspaceSession, fileId: string): Promise<TrainingSetRef[]> {
  return session.database.trainingSets.setsOfFile(fileId);
}

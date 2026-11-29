import type {
  CaptionProposalOutcome,
  CaptionRecord,
  CaptionRepository,
  FileCaptionRows,
  JobCaptionOutcome,
  ManualSaveOutcome,
  StoredCaption,
} from '@assetforge/core';
import { eq } from 'drizzle-orm';
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { asset, file, fileCaption, fileCaptionProposal } from './schema.js';

// The captions and caption proposals of the files. Every write is one transaction that first looks at the file: a
// trashed or unknown file, and a file of an asset in the trash, gets nothing written. A proposal exists only while
// the file's caption is manual, so every write that leaves no manual caption deletes it in the same transaction.

/** What the caption writes need of a transaction handle. */
type CaptionTransaction = Pick<BetterSQLite3Database, 'select' | 'insert' | 'delete'>;

/** A caption row as Drizzle reads it. */
type CaptionRow = typeof fileCaption.$inferSelect;

/** The caption fields a write sets. */
interface CaptionWrite {
  /** The file. */
  fileId: string;
  /** The cleaned text. */
  text: string;
  /** The record of the model that wrote it; null for a manual caption. */
  record: CaptionRecord | null;
  /** The time of the write. */
  now: string;
}

/**
 * The caption repository on the workspace database.
 *
 * @param database the workspace database
 * @returns the repository
 */
export function createCaptionRepository(database: BetterSQLite3Database): CaptionRepository {
  return {
    get: (fileId) => inTransaction(database, (transaction) => readCaption(transaction, fileId), 'deferred'),
    saveManual: (input) => inTransaction(database, (transaction) => saveManual(transaction, input)),
    saveAi: (input) => inTransaction(database, (transaction) => saveAi(transaction, input)),
    applyJobResult: (input) => inTransaction(database, (transaction) => applyJobResult(transaction, input)),
    acceptProposal: (input) => inTransaction(database, (transaction) => acceptProposal(transaction, input)),
    discardProposal: (fileId) => inTransaction(database, (transaction) => deleteProposal(transaction, fileId)),
  };
}

/**
 * Runs one step in one transaction and answers its result as a promise.
 *
 * @param database the workspace database
 * @param step the work inside the transaction
 * @param behavior `deferred` for a read, else the default (immediate) write transaction
 * @returns the step's result
 */
async function inTransaction<Result>(
  database: BetterSQLite3Database,
  step: (transaction: CaptionTransaction) => Result,
  behavior?: 'deferred',
): Promise<Result> {
  return database.transaction(step, behavior === undefined ? undefined : { behavior });
}

/**
 * The caption and the proposal of a file, read in one snapshot; also of a trashed file.
 *
 * @param transaction the caller's read transaction
 * @param fileId the file
 * @returns both rows, each null when absent
 */
function readCaption(transaction: CaptionTransaction, fileId: string): FileCaptionRows {
  const caption = captionOf(transaction, fileId);
  const proposal = transaction.select().from(fileCaptionProposal).where(eq(fileCaptionProposal.fileId, fileId)).get();
  return { caption: caption === undefined ? null : toCaption(caption), proposal: proposal ?? null };
}

/**
 * A caption row as the port's caption. The origin column has no CHECK; anything but `ai` reads as `manual`, so a job
 * never takes it for a model's text.
 *
 * @param row the row
 * @returns the caption
 */
function toCaption(row: CaptionRow): StoredCaption {
  return { ...row, origin: row.origin === 'ai' ? 'ai' : 'manual' };
}

/**
 * The caption row of a file.
 *
 * @param transaction the caller's transaction
 * @param fileId the file
 * @returns the row; undefined without a caption
 */
function captionOf(transaction: CaptionTransaction, fileId: string): CaptionRow | undefined {
  return transaction.select().from(fileCaption).where(eq(fileCaption.fileId, fileId)).get();
}

/**
 * Whether the file can take a write.
 *
 * @param transaction the caller's transaction
 * @param fileId the file
 * @returns `live` for a file outside the trash, `trashed` for a file in the trash or of an asset in the trash, else
 *   `missing`
 */
function fileState(transaction: CaptionTransaction, fileId: string): 'live' | 'trashed' | 'missing' {
  const row = transaction
    .select({ deletedAt: file.deletedAt, assetDeletedAt: asset.deletedAt })
    .from(file)
    .leftJoin(asset, eq(asset.id, file.assetId))
    .where(eq(file.id, fileId))
    .get();
  if (row === undefined) return 'missing';
  return row.deletedAt === null && row.assetDeletedAt === null ? 'live' : 'trashed';
}

/**
 * A time strictly after the stored one: `now`, or the stored time plus 1 ms when `now` is not after it, so two writes
 * in one millisecond (or after the clock went back) never carry the same stamp.
 *
 * @param stored the stored time; null when nothing is stored
 * @param now the time of the write
 * @returns the stamp to store
 */
function laterStamp(stored: string | null, now: string): string {
  if (stored === null) return now;
  const storedTime = Date.parse(stored);
  if (Number.isNaN(storedTime) || Date.parse(now) > storedTime) return now;
  return new Date(storedTime + 1).toISOString();
}

/**
 * Writes the caption, replacing a stored one, with a stamp after the stored one.
 *
 * @param transaction the caller's transaction
 * @param write the file, the text, the record (null for manual) and the time
 * @returns nothing
 */
function writeCaption(transaction: CaptionTransaction, write: CaptionWrite): void {
  const values = {
    text: write.text,
    origin: write.record === null ? 'manual' : 'ai',
    providerName: write.record?.providerName ?? null,
    model: write.record?.model ?? null,
    promptName: write.record?.promptName ?? null,
    updatedAt: laterStamp(captionOf(transaction, write.fileId)?.updatedAt ?? null, write.now),
  };
  transaction
    .insert(fileCaption)
    .values({ fileId: write.fileId, ...values })
    .onConflictDoUpdate({ target: fileCaption.fileId, set: values })
    .run();
}

/**
 * Deletes the caption proposal of a file.
 *
 * @param transaction the caller's transaction
 * @param fileId the file
 * @returns nothing
 */
function deleteProposal(transaction: CaptionTransaction, fileId: string): void {
  transaction.delete(fileCaptionProposal).where(eq(fileCaptionProposal.fileId, fileId)).run();
}

/**
 * Writes the proposal, replacing a waiting one, with a creation time after the replaced one.
 *
 * @param transaction the caller's transaction
 * @param write the file, the text, the record and the time
 * @returns nothing
 */
function writeProposal(transaction: CaptionTransaction, write: CaptionWrite & { record: CaptionRecord }): void {
  const waiting = transaction
    .select({ createdAt: fileCaptionProposal.createdAt })
    .from(fileCaptionProposal)
    .where(eq(fileCaptionProposal.fileId, write.fileId))
    .get();
  const values = { text: write.text, ...write.record, createdAt: laterStamp(waiting?.createdAt ?? null, write.now) };
  transaction
    .insert(fileCaptionProposal)
    .values({ fileId: write.fileId, ...values })
    .onConflictDoUpdate({ target: fileCaptionProposal.fileId, set: values })
    .run();
}

/**
 * The owner's save: refused when the stored caption is not the one the editor started from; a text becomes a manual
 * caption and keeps the proposal, null removes the caption and the proposal.
 *
 * @param transaction the caller's transaction
 * @param input the file, the cleaned text or null, the `updatedAt` the editor started from and the time
 * @returns the outcome
 */
function saveManual(
  transaction: CaptionTransaction,
  input: Parameters<CaptionRepository['saveManual']>[0],
): ManualSaveOutcome {
  const state = fileState(transaction, input.fileId);
  if (state !== 'live') return state;
  if ((captionOf(transaction, input.fileId)?.updatedAt ?? null) !== input.baseUpdatedAt) return 'changed';
  if (input.text === null) {
    transaction.delete(fileCaption).where(eq(fileCaption.fileId, input.fileId)).run();
    deleteProposal(transaction, input.fileId);
    return 'saved';
  }
  writeCaption(transaction, { fileId: input.fileId, text: input.text, record: null, now: input.now });
  return 'saved';
}

/**
 * A model's text saved on the owner's request: origin `ai` with the record, whatever was there; deletes the proposal.
 *
 * @param transaction the caller's transaction
 * @param input the file, the cleaned text, the record and the time
 * @returns the outcome
 */
function saveAi(
  transaction: CaptionTransaction,
  input: Parameters<CaptionRepository['saveAi']>[0],
): 'saved' | 'trashed' | 'missing' {
  const state = fileState(transaction, input.fileId);
  if (state !== 'live') return state;
  writeCaption(transaction, input);
  deleteProposal(transaction, input.fileId);
  return 'saved';
}

/**
 * The decision table of a finished caption job: no caption gets one; an `ai` caption is replaced only with `force`; a
 * manual caption is never touched, with `force` the text becomes its proposal.
 *
 * @param transaction the caller's transaction
 * @param input the file, the cleaned text, the record, whether the start forced it and the time
 * @returns the outcome
 */
function applyJobResult(
  transaction: CaptionTransaction,
  input: Parameters<CaptionRepository['applyJobResult']>[0],
): JobCaptionOutcome {
  const state = fileState(transaction, input.fileId);
  if (state !== 'live') return state;
  const stored = captionOf(transaction, input.fileId);
  if (stored === undefined) {
    writeCaption(transaction, input);
    deleteProposal(transaction, input.fileId);
    return 'captioned';
  }
  if (!input.force) return 'already_captioned';
  if (toCaption(stored).origin === 'manual') {
    writeProposal(transaction, input);
    return 'proposed';
  }
  writeCaption(transaction, input);
  deleteProposal(transaction, input.fileId);
  return 'replaced';
}

/**
 * Replaces the caption with the proposal named by its creation time: origin `ai` with the proposal's record.
 *
 * @param transaction the caller's transaction
 * @param input the file, the proposal's creation time and the time
 * @returns the outcome; `missing` also when no proposal waits, `stale` for another creation time
 */
function acceptProposal(
  transaction: CaptionTransaction,
  input: Parameters<CaptionRepository['acceptProposal']>[0],
): CaptionProposalOutcome {
  const state = fileState(transaction, input.fileId);
  if (state !== 'live') return state;
  const proposal = transaction
    .select()
    .from(fileCaptionProposal)
    .where(eq(fileCaptionProposal.fileId, input.fileId))
    .get();
  if (proposal === undefined) return 'missing';
  if (proposal.createdAt !== input.createdAt) return 'stale';
  const record = { providerName: proposal.providerName, model: proposal.model, promptName: proposal.promptName };
  writeCaption(transaction, { fileId: input.fileId, text: proposal.text, record, now: input.now });
  deleteProposal(transaction, input.fileId);
  return 'accepted';
}

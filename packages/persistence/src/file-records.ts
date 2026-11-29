import { FileKindSchema } from '@assetforge/contracts';
import type { CaptionOrigin, FileRecord, TagAssignment } from '@assetforge/contracts';
import { hasThumbnail, isOpenable, isPreviewable } from '@assetforge/core';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { asset, file, fileAnalysisProposal, fileCaption, fileCaptionProposal, fileTag, tag } from './schema.js';

// File rows as records: the row with its tags, its proposal markers, its caption origin, the name of its asset and the
// name of the asset a trashed file left.

/** A row of the `file` table as Drizzle reads it. */
type FileRow = typeof file.$inferSelect;

/** A handle that can read: the database or a transaction on it. */
type FileReader = Pick<BetterSQLite3Database, 'select'>;

/** What a record carries beside its row and its tags, read for a whole page at once. */
interface RecordMarkers {
  /** Whether a tag proposal waits for the file. */
  hasProposal: boolean;
  /** The origin of the file's caption; null without one. */
  captionOrigin: CaptionOrigin | null;
  /** Whether a caption proposal waits for the file. */
  hasCaptionProposal: boolean;
  /** The name of the file's asset; null without one. */
  assetName: string | null;
  /** Whether the asset of the file is in the trash. */
  assetTrashed: boolean;
  /** The name of the asset a trashed file left; null otherwise. */
  trashedAssetName: string | null;
}

/**
 * One row as a record. Row shape equals FileRecord apart from the tags and the markers; spelled out so schema drift
 * fails at compile time.
 *
 * @param row the row
 * @param tags the file's tags
 * @param markers the proposal markers, the caption origin, the asset name and the name of the asset a trashed file left
 * @returns the record
 */
const toRecord = (row: FileRow, tags: TagAssignment[], markers: RecordMarkers): FileRecord => ({
  id: row.id,
  storageId: row.storageId,
  assetId: row.assetId,
  assetName: markers.assetName,
  assetTrashed: markers.assetTrashed,
  role: row.role,
  originalName: row.originalName,
  relativePath: row.relativePath,
  mimeType: row.mimeType,
  sizeBytes: row.sizeBytes,
  sha256: row.sha256,
  status: row.status,
  error: row.error,
  importedAt: row.importedAt,
  previewable: isPreviewable(row.mimeType),
  thumbnail: hasThumbnail(row.mimeType),
  openable: row.deletedAt === null && isOpenable(row.relativePath), // a trashed file is never opened
  kind: FileKindSchema.catch('other').parse(row.kind), // the column has no CHECK; an unknown value reads as 'other'
  width: row.width,
  height: row.height,
  durationMs: row.durationMs,
  tags,
  hasProposal: markers.hasProposal,
  captionOrigin: markers.captionOrigin,
  hasCaptionProposal: markers.hasCaptionProposal,
  deletedAt: row.deletedAt,
  trashedAssetId: row.trashedAssetId,
  trashedAssetName: markers.trashedAssetName,
  trashedRole: row.trashedRole,
});

/**
 * Turns rows into records; the file tags of all rows come from one query, their tag proposals, caption origins and
 * caption proposals from one query each, and the names of their assets and of the trashed files' origin assets from
 * another (only when there are any).
 *
 * @param reader the database or the caller's transaction
 * @param rows the rows
 * @returns the records in row order
 */
export function toRecords(reader: FileReader, rows: FileRow[]): FileRecord[] {
  if (rows.length === 0) return [];
  const tags = tagsByFile(reader, rows);
  const proposed = proposedFiles(reader, rows);
  const captionOrigins = captionOriginsByFile(reader, rows);
  const captionProposed = captionProposedFiles(reader, rows);
  const assets = assetStates(reader, rows);
  return rows.map((row) =>
    toRecord(row, tags.get(row.id) ?? [], {
      hasProposal: proposed.has(row.id),
      captionOrigin: captionOrigins.get(row.id) ?? null,
      hasCaptionProposal: captionProposed.has(row.id),
      assetName: row.assetId === null ? null : (assets.get(row.assetId)?.name ?? null),
      assetTrashed: row.assetId === null ? false : (assets.get(row.assetId)?.trashed ?? false),
      trashedAssetName: row.trashedAssetId === null ? null : (assets.get(row.trashedAssetId)?.name ?? null),
    }),
  );
}

/**
 * The tags of the files, by name and origin.
 *
 * @param reader the database or the caller's transaction
 * @param rows the files
 * @returns the tags by file id; a file without tags is missing
 */
function tagsByFile(reader: FileReader, rows: FileRow[]): Map<string, TagAssignment[]> {
  const byFile = new Map<string, TagAssignment[]>();
  const assignments = reader
    .select({ fileId: fileTag.fileId, name: tag.name, displayName: tag.displayName, origin: fileTag.origin })
    .from(fileTag)
    .innerJoin(tag, eq(tag.id, fileTag.tagId))
    .where(
      inArray(
        fileTag.fileId,
        rows.map((row) => row.id),
      ),
    )
    .orderBy(asc(tag.name), asc(fileTag.origin))
    .all();
  for (const { fileId, ...assignment } of assignments) {
    const list = byFile.get(fileId);
    if (list) list.push(assignment);
    else byFile.set(fileId, [assignment]);
  }
  return byFile;
}

/**
 * The files a tag proposal waits for.
 *
 * @param reader the database or the caller's transaction
 * @param rows the files
 * @returns their ids
 */
function proposedFiles(reader: FileReader, rows: FileRow[]): Set<string> {
  return new Set(
    reader
      .select({ fileId: fileAnalysisProposal.fileId })
      .from(fileAnalysisProposal)
      .where(
        inArray(
          fileAnalysisProposal.fileId,
          rows.map((row) => row.id),
        ),
      )
      .all()
      .map((proposal) => proposal.fileId),
  );
}

/**
 * The origins of the files' captions.
 *
 * @param reader the database or the caller's transaction
 * @param rows the files
 * @returns the origin by file id; a file without a caption is missing
 */
function captionOriginsByFile(reader: FileReader, rows: FileRow[]): Map<string, CaptionOrigin> {
  return new Map(
    reader
      .select({ fileId: fileCaption.fileId, origin: fileCaption.origin })
      .from(fileCaption)
      .where(
        inArray(
          fileCaption.fileId,
          rows.map((row) => row.id),
        ),
      )
      .all()
      // The column has no CHECK; anything but `ai` reads as `manual`, so nothing treats it as a model's text.
      .map((caption) => [caption.fileId, caption.origin === 'ai' ? 'ai' : 'manual'] as const),
  );
}

/**
 * The files a caption proposal waits for.
 *
 * @param reader the database or the caller's transaction
 * @param rows the files
 * @returns their ids
 */
function captionProposedFiles(reader: FileReader, rows: FileRow[]): Set<string> {
  return new Set(
    reader
      .select({ fileId: fileCaptionProposal.fileId })
      .from(fileCaptionProposal)
      .where(
        inArray(
          fileCaptionProposal.fileId,
          rows.map((row) => row.id),
        ),
      )
      .all()
      .map((proposal) => proposal.fileId),
  );
}

/**
 * The names and trash state of the files' assets and of the assets the trashed files left; read only when there are
 * any.
 *
 * @param reader the database or the caller's transaction
 * @param rows the files
 * @returns the name and trash state by asset id; an asset that is gone is missing
 */
function assetStates(reader: FileReader, rows: FileRow[]): Map<string, { name: string; trashed: boolean }> {
  const assetIds = [
    ...new Set(rows.flatMap((row) => [row.assetId, row.trashedAssetId].filter((id): id is string => id !== null))),
  ];
  if (assetIds.length === 0) return new Map();
  return new Map(
    reader
      .select({ id: asset.id, name: asset.name, deletedAt: asset.deletedAt })
      .from(asset)
      .where(inArray(asset.id, assetIds))
      .all()
      .map((named) => [named.id, { name: named.name, trashed: named.deletedAt !== null }] as const),
  );
}

/**
 * One row as a record.
 *
 * @param reader the database or the caller's transaction
 * @param row the row
 * @returns the record
 */
export function toRecordWithTags(reader: FileReader, row: FileRow): FileRecord {
  return toRecords(reader, [row])[0]!;
}

/**
 * Clears the chosen cover of every asset other than `assetId` (the file's new asset, or null for
 * the inbox) that uses the file. Leaves `updated_at` alone: this is a side effect, not an edit.
 *
 * @param transaction the caller's transaction
 * @param fileId the file
 * @param assetId the asset that may keep it as its cover; null for none
 * @returns nothing
 */
export function clearCoverOutside(
  transaction: Pick<BetterSQLite3Database, 'update'>,
  fileId: string,
  assetId: string | null,
): void {
  transaction
    .update(asset)
    .set({ coverFileId: null })
    .where(and(eq(asset.coverFileId, fileId), sql`${asset.id} is not ${assetId}`))
    .run();
}

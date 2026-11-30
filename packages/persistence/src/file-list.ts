import type { FileAssetFilter, FileScope } from '@assetforge/contracts';
import { foldSearchWord, PREVIEWABLE_MIME_TYPES, searchWords, type FileQuery } from '@assetforge/core';
import { and, asc, count, desc, eq, inArray, isNull, sql, type SQL } from 'drizzle-orm';
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { hasAssetTag } from './asset-filters.js';
import { fileAssetNotTrashed, trashedAssetIds } from './asset-live.js';
import { matchingAssetIds } from './asset-search.js';
import { qualified } from './qualified.js';
import {
  file,
  assetFileSet,
  assetFileSetMember,
  fileAnalysisProposal,
  fileCaption,
  fileCaptionProposal,
  fileTag,
  tag,
  trainingSetMember,
} from './schema.js';
import { filterTags } from './tag-lookup.js';

// The statements of a file list: the condition of its filters, the page and the count.

/** A handle that can read: the database or a transaction on it. */
type ListTransaction = Pick<BetterSQLite3Database, 'select'>;

/** The filters of a file list without the page. */
type FileListFilter = Omit<FileQuery, 'limit' | 'offset'>;

/**
 * Not in the trash and not attached to a trashed asset. The unary `+` keeps `file_deleted_at_idx` out of the plan:
 * nearly every row is live, and without statistics SQLite would otherwise prefer it to the scope's `asset_id` key.
 *
 * @returns the condition
 */
export const live = () => sql`(+${qualified(file, file.deletedAt)} is null and ${fileAssetNotTrashed()})`;

/**
 * In the trash. `unlikely` tells the planner that few rows are, so `file_deleted_at_idx` drives the
 * trash list even under expensive filters (it would otherwise scan `file`).
 *
 * @returns the condition
 */
export const trashed = () => sql`unlikely(${qualified(file, file.deletedAt)} is not null)`;

/**
 * The scope condition. A trashed file has no asset (the repositories keep that invariant), so the trash scope never
 * lists a file of a trashed asset; every other scope carries the live rule, which also hides those files. The
 * `trashedAsset` scope lists complete files only, so its total equals `TrashedAsset.fileCount`.
 *
 * @param scope the scope
 * @returns the condition
 */
function scopeMatches(scope: FileScope) {
  switch (scope.kind) {
    case 'all':
      return live();
    case 'inbox':
      return and(isNull(file.assetId), live());
    case 'asset':
      return and(eq(file.assetId, scope.assetId), live());
    case 'trash':
      return trashed();
    case 'trashedAsset':
      return and(
        eq(file.assetId, scope.assetId),
        eq(file.status, 'complete'),
        isNull(file.deletedAt),
        sql`${qualified(file, file.assetId)} in ${trashedAssetIds()}`,
      );
    case 'trainingSet':
      // The members of the set, trashed ones included: the set lists them and marks what an export would skip.
      return sql`${qualified(file, file.id)} in (select m.file_id from ${trainingSetMember} m where m.set_id = ${scope.setId})`;
  }
}

/**
 * The WHERE of a file list: scope, role, kind, a waiting proposal or none, a caption or none, a waiting caption
 * proposal or none, the properties of the file's asset, every tag on the file itself (with the asset filter: on the
 * file or its asset), and every query word a substring of the folded file name or a word prefix of one of the
 * file's tags (Plan decision 2). Null when a requested tag does not exist, so nothing can match.
 * Written against the outer `file` row; also the file filter of analysis targets.
 *
 * @param reader the caller's transaction
 * @param filter the filters
 * @returns the condition; null when a requested tag does not exist
 */
export function fileListWhere(reader: ListTransaction, filter: FileListFilter): { where: SQL | undefined } | null {
  const conditions: (SQL | undefined)[] = [scopeMatches(filter.scope)];
  if (filter.role !== undefined) conditions.push(eq(file.role, filter.role));
  if (filter.kind !== undefined) conditions.push(eq(file.kind, filter.kind));
  if (filter.ids !== undefined) conditions.push(inArray(file.id, [...filter.ids]));
  if (filter.fileSetId !== undefined)
    conditions.push(sql`${qualified(file, file.id)} in (
    select m.file_id from ${assetFileSetMember} m join ${assetFileSet} s on s.id=m.set_id
    where s.id=${filter.fileSetId} and s.asset_id=${qualified(file, file.assetId)})`);
  if (filter.hasProposal !== undefined) conditions.push(proposalMatches(filter.hasProposal));
  if (filter.caption !== undefined) conditions.push(captionMatches(filter.caption));
  if (filter.hasCaptionProposal !== undefined) conditions.push(captionProposalMatches(filter.hasCaptionProposal));
  const assetConditions = assetMatches(reader, filter.asset);
  if (assetConditions === null) return null;
  conditions.push(...assetConditions);
  const tagConditions = tagsMatch(reader, filter.tagNames, filter.asset !== undefined);
  if (tagConditions === null) return null;
  conditions.push(...tagConditions);
  conditions.push(...wordsMatch(filter.query));
  return { where: and(...conditions) };
}

/**
 * The conditions of the asset filter: a complete file outside the trash whose asset has the type, status, project
 * and search of the filter, decided by the asset list's own rule (`matchingAssetIds`, an uncorrelated subquery read
 * once per statement), and carries every tag of the filter itself.
 *
 * @param reader the caller's transaction
 * @param assetFilter the asset filter; undefined for none
 * @returns the conditions; none without the filter; null when a requested tag does not exist
 */
function assetMatches(reader: ListTransaction, assetFilter: FileAssetFilter | undefined): SQL[] | null {
  if (assetFilter === undefined) return [];
  const { tagNames, ...properties } = assetFilter;
  const assetId = qualified(file, file.assetId);
  const conditions = [sql`${qualified(file, file.status)} = 'complete'`, sql`${assetId} is not null`, live()];
  if (Object.values(properties).some((value) => value !== undefined)) {
    const assetIds = matchingAssetIds(reader, properties);
    if (assetIds === null) return null;
    conditions.push(sql`${assetId} in (${assetIds})`);
  }
  const tags = filterTags(reader, tagNames ?? []);
  if (tags === null) return null;
  conditions.push(...tags.map(({ id }) => hasAssetTag(assetId, id)));
  return conditions;
}

/**
 * The files a tag proposal waits for, or the files without one.
 *
 * @param hasProposal true for the files with a proposal
 * @returns the condition
 */
function proposalMatches(hasProposal: boolean): SQL {
  const fileId = qualified(file, file.id);
  const proposed = sql`exists (select 1 from ${fileAnalysisProposal} where ${qualified(fileAnalysisProposal, fileAnalysisProposal.fileId)} = ${fileId})`;
  return hasProposal ? proposed : sql`not ${proposed}`;
}

/**
 * The files with a caption, or the files without one that could carry one: complete and of a previewable MIME type.
 * The scope, not this filter, decides between the live files and the trash.
 *
 * @param caption `present` for the files with a caption, `missing` for the captionable ones without
 * @returns the condition
 */
function captionMatches(caption: 'missing' | 'present'): SQL {
  const fileId = qualified(file, file.id);
  const captioned = sql`exists (select 1 from ${fileCaption} where ${qualified(fileCaption, fileCaption.fileId)} = ${fileId})`;
  if (caption === 'present') return captioned;
  return sql`(${qualified(file, file.status)} = 'complete' and ${qualified(file, file.mimeType)} in (${sql.join(
    PREVIEWABLE_MIME_TYPES.map((mimeType) => sql`${mimeType}`),
    sql`, `,
  )}) and not ${captioned})`;
}

/**
 * The files a caption proposal waits for, or the files without one.
 *
 * @param hasCaptionProposal true for the files with a caption proposal
 * @returns the condition
 */
function captionProposalMatches(hasCaptionProposal: boolean): SQL {
  const fileId = qualified(file, file.id);
  const proposed = sql`exists (select 1 from ${fileCaptionProposal} where ${qualified(fileCaptionProposal, fileCaptionProposal.fileId)} = ${fileId})`;
  return hasCaptionProposal ? proposed : sql`not ${proposed}`;
}

/**
 * One condition per requested tag: the file carries it itself or, when `orAsset` is set, its asset carries it.
 *
 * @param reader the caller's transaction
 * @param tagNames the normalised tag names
 * @param orAsset whether a tag on the file's asset also counts
 * @returns the conditions; null when a requested tag does not exist
 */
function tagsMatch(reader: ListTransaction, tagNames: readonly string[] | undefined, orAsset: boolean): SQL[] | null {
  const tags = filterTags(reader, tagNames ?? []);
  if (tags === null) return null;
  const fileId = qualified(file, file.id);
  return tags.map(({ id }) => {
    const onFile = sql`exists (select 1 from ${fileTag} where ${qualified(fileTag, fileTag.fileId)} = ${fileId} and ${qualified(fileTag, fileTag.tagId)} = ${id})`;
    return orAsset ? sql`(${onFile} or ${hasAssetTag(qualified(file, file.assetId), id)})` : onFile;
  });
}

/**
 * One condition per query word: a substring of the folded file name or a word prefix of one of the file's tags.
 *
 * @param query the typed search text
 * @returns the conditions; none without a query
 */
function wordsMatch(query: string | undefined): SQL[] {
  const fileId = qualified(file, file.id);
  return (query === undefined ? [] : searchWords(query)).map(foldSearchWord).map(
    (word) =>
      sql`(instr(af_fold(${qualified(file, file.originalName)}), ${word}) > 0 or exists (
        select 1 from ${fileTag} ft join ${tag} t on t.id = ft.tag_id
        where ft.file_id = ${fileId} and af_word_prefix(t.name, ${word})))`,
  );
}

/**
 * The order of a page: newest import first; in the trash newest deletion first; in a training set by position.
 *
 * @param scope the scope of the list
 * @returns the order terms
 */
function pageOrder(scope: FileScope): SQL[] {
  if (scope.kind === 'trash') return [desc(file.deletedAt), desc(file.id)];
  if (scope.kind === 'trainingSet') {
    const position = sql`(select m.position from ${trainingSetMember} m where m.set_id = ${scope.setId} and m.file_id = ${qualified(file, file.id)})`;
    return [asc(position), asc(file.id)];
  }
  return [desc(file.importedAt), desc(file.id)];
}

/**
 * The page statement: newest import first; in the trash newest deletion first; in a training set by position.
 *
 * @param reader the caller's transaction
 * @param query the scope and the page
 * @param where the condition of the filters
 * @returns the statement
 */
export function pageQuery(reader: ListTransaction, query: FileQuery, where: SQL | undefined) {
  const order = pageOrder(query.scope);
  return reader
    .select()
    .from(file)
    .where(where)
    .orderBy(...order)
    .limit(query.limit)
    .offset(query.offset);
}

/**
 * The count statement.
 *
 * @param reader the caller's transaction
 * @param where the condition of the filters
 * @returns the statement
 */
export function countQuery(reader: ListTransaction, where: SQL | undefined) {
  return reader.select({ n: count() }).from(file).where(where);
}

/**
 * The page and count statements of a file list. Exported for the query plan test.
 *
 * @param reader the caller's transaction
 * @param query the filters and the page
 * @returns the statements; null when a requested tag does not exist
 */
export function fileListSql(reader: ListTransaction, query: FileQuery): { page: SQL; count: SQL } | null {
  const filter = fileListWhere(reader, query);
  if (filter === null) return null;
  return { page: pageQuery(reader, query, filter.where).getSQL(), count: countQuery(reader, filter.where).getSQL() };
}

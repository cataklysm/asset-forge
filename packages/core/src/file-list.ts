import type { FileAssetFilter, FileList } from '@assetforge/contracts';
import type { FileQuery } from './ports/file-repositories.js';
import { searchWords } from './search.js';
import { tagName } from './tags.js';
import type { WorkspaceSession } from './session.js';

/**
 * A page of files. A query without a search word is left out, and the tag names are normalised and made unique; the
 * same holds for the search and the tags of the asset filter.
 *
 * @param session the open workspace
 * @param fileQuery the filter, search and page of the list
 * @returns the page of files
 */
export function listFiles(session: WorkspaceSession, fileQuery: FileQuery): Promise<FileList> {
  const { query, tagNames, asset, ...rest } = fileQuery;
  const names = normalisedTagNames(tagNames);
  return session.database.files.list({
    ...rest,
    ...(query !== undefined && searchWords(query).length > 0 && { query }),
    ...(names.length > 0 && { tagNames: names }),
    ...(asset !== undefined && { asset: normalisedAssetFilter(asset) }),
  });
}

/**
 * Tag names normalised and made unique.
 *
 * @param tagNames the typed names; undefined for none
 * @returns the normalised names in their first order
 */
function normalisedTagNames(tagNames: readonly string[] | undefined): string[] {
  return tagNames === undefined ? [] : [...new Set(tagNames.map((name) => tagName(name).name))];
}

/**
 * The asset filter as the repository takes it: a search without words and an empty tag list are left out, the tag
 * names are normalised and made unique. Shared by the file list and the file filter targets of the analysis and the
 * captions, so both select the same files.
 *
 * @param asset the asset filter as requested
 * @returns the normalised filter
 */
export function normalisedAssetFilter(asset: FileAssetFilter): FileAssetFilter {
  const { query, tagNames, ...properties } = asset;
  const names = normalisedTagNames(tagNames);
  return {
    ...properties,
    ...(query !== undefined && searchWords(query).length > 0 && { query }),
    ...(names.length > 0 && { tagNames: names }),
  };
}

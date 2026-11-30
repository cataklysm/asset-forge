import { FileSetNameSchema, type AssetFileSet, type IpcRequest } from '@assetforge/contracts';
import { NotFoundError, ValidationFailedError } from './errors.js';
import { requireAsset } from './require-asset.js';
import type { WorkspaceSession } from './session.js';

/** Resolves a set and verifies its owning asset is live.
 * @param session open workspace
 * @param setId set id
 * @returns stored set
 */
export async function requireFileSet(session: WorkspaceSession, setId: string): Promise<AssetFileSet> {
  const set = await session.database.fileSets.get(setId);
  if (set === null) throw new NotFoundError('This file set does not exist');
  await requireAsset(session, set.assetId);
  return set;
}

/** Normalizes names for display and case-insensitive uniqueness.
 * @param value typed name
 * @returns display name and comparison key
 */
function cleanName(value: string) {
  const parsed = FileSetNameSchema.safeParse(value);
  if (!parsed.success) throw new ValidationFailedError('Enter a set name of 1 to 120 characters');
  return { name: parsed.data, nameKey: parsed.data.normalize('NFKC').toLowerCase() };
}

/** Lists the sets of one live asset.
 * @param session open workspace
 * @param assetId owning asset
 * @returns sets and their live member counts
 */
export async function listFileSets(session: WorkspaceSession, assetId: string) {
  await requireAsset(session, assetId);
  return session.database.fileSets.list(assetId);
}

/** Creates an empty set in a live asset.
 * @param session open workspace
 * @param request asset and name
 * @returns created set
 */
export async function createFileSet(session: WorkspaceSession, request: IpcRequest<'fileSets:create'>) {
  await requireAsset(session, request.assetId);
  return session.database.fileSets.create({
    ...request,
    ...cleanName(request.name),
    id: session.newId(),
    now: session.now().toISOString(),
  });
}

/** Renames an existing set without changing membership.
 * @param session open workspace
 * @param request set and name
 * @returns renamed set
 */
export async function renameFileSet(session: WorkspaceSession, request: IpcRequest<'fileSets:rename'>) {
  await requireFileSet(session, request.setId);
  const { name, nameKey } = cleanName(request.name);
  return session.database.fileSets.rename(request.setId, name, nameKey);
}

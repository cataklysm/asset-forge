import type { AssetFileSet } from '@assetforge/contracts';

/** Named many-to-many groupings owned by an asset. Mutations are atomic. */
export interface FileSetRepository {
  list(assetId: string): Promise<AssetFileSet[]>;
  get(setId: string): Promise<AssetFileSet | null>;
  create(input: { id: string; assetId: string; name: string; nameKey: string; now: string }): Promise<AssetFileSet>;
  rename(setId: string, name: string, nameKey: string): Promise<AssetFileSet>;
  remove(setId: string): Promise<void>;
  /** Refuses the whole batch if any file is missing, incomplete, trashed or belongs to another asset. */
  addFiles(setId: string, fileIds: readonly string[]): Promise<number>;
  removeFiles(setId: string, fileIds: readonly string[]): Promise<number>;
}

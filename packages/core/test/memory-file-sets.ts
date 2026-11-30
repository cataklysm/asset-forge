import type { AssetFileSet, FileRecord } from '@assetforge/contracts';
import type { FileSetRepository } from '../src/ports/file-set-repository.js';
import { InvalidOperationError, NotFoundError } from '../src/errors.js';

/** Repository for core fixtures, preserving asset-scoped many-to-many membership. */
export class InMemoryFileSets implements FileSetRepository {
  readonly rows = new Map<string, AssetFileSet & { nameKey: string }>();
  readonly members = new Map<string, Set<string>>();
  constructor(private readonly files: Map<string, FileRecord>) {}
  async list(assetId: string) {
    return [...this.rows.values()].filter((set) => set.assetId === assetId).map((set) => this.view(set));
  }
  async get(setId: string) {
    const set = this.rows.get(setId);
    return set === undefined ? null : this.view(set);
  }
  async create(input: Parameters<FileSetRepository['create']>[0]) {
    this.unique(input.assetId, input.nameKey);
    const set = { ...input, createdAt: input.now, fileCount: 0 };
    this.rows.set(input.id, set);
    this.members.set(input.id, new Set());
    return this.view(set);
  }
  async rename(setId: string, name: string, nameKey: string) {
    const set = this.require(setId);
    this.unique(set.assetId, nameKey, setId);
    Object.assign(set, { name, nameKey });
    return this.view(set);
  }
  async remove(setId: string) {
    this.require(setId);
    this.rows.delete(setId);
    this.members.delete(setId);
  }
  async addFiles(setId: string, fileIds: readonly string[]) {
    const set = this.require(setId);
    if (
      fileIds.some((id) => {
        const file = this.files.get(id);
        return (
          file === undefined || file.assetId !== set.assetId || file.deletedAt !== null || file.status !== 'complete'
        );
      })
    )
      throw new InvalidOperationError('Only complete files of this asset can be added to its sets');
    const members = this.members.get(setId)!;
    const before = members.size;
    fileIds.forEach((id) => members.add(id));
    return members.size - before;
  }
  async removeFiles(setId: string, fileIds: readonly string[]) {
    this.require(setId);
    const members = this.members.get(setId)!;
    return fileIds.reduce((count, id) => count + Number(members.delete(id)), 0);
  }
  private require(id: string) {
    const set = this.rows.get(id);
    if (set === undefined) throw new NotFoundError('This file set does not exist');
    return set;
  }
  private unique(assetId: string, key: string, except = '') {
    if ([...this.rows.values()].some((set) => set.assetId === assetId && set.nameKey === key && set.id !== except))
      throw new InvalidOperationError('A set with this name already exists in this asset');
  }
  private view(set: AssetFileSet): AssetFileSet {
    const fileCount = [...(this.members.get(set.id) ?? [])].filter((id) => {
      const file = this.files.get(id);
      return file?.assetId === set.assetId && file.status === 'complete' && file.deletedAt === null;
    }).length;
    return { id: set.id, assetId: set.assetId, name: set.name, createdAt: set.createdAt, fileCount };
  }
}

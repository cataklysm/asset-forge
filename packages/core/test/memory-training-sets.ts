import type { FileRecord, TrainingSetDetail, TrainingSetRef, TrainingSetSummary } from '@assetforge/contracts';
import type { TrainingSetMemberState, TrainingSetRepository } from '../src/ports/training-set-repository.js';

// An in-memory training set repository for the core tests. It reads the file rows and captions it is handed.

/** What the fake reads of the rest of the in-memory database. */
export interface TrainingSetSources {
  /** The file rows by id. */
  records: Map<string, FileRecord>;
  /** The file ids that have a caption. */
  captionedIds: () => ReadonlySet<string>;
}

/** One stored training set. */
interface StoredSet {
  id: string;
  name: string;
  nameKey: string;
  description: string;
  createdAt: string;
  updatedAt: string;
  /** The member file ids in position order. */
  members: string[];
}

/** The in-memory training sets. */
export class InMemoryTrainingSets implements TrainingSetRepository {
  /** The stored sets by id. */
  readonly sets = new Map<string, StoredSet>();
  /** @param sources the files and captions the member states read */
  constructor(private readonly sources: TrainingSetSources) {}

  async list(request: { query?: string; offset: number; limit: number }) {
    const words = (request.query ?? '')
      .toLowerCase()
      .split(/\s+/)
      .filter((w) => w !== '');
    const all = [...this.sets.values()]
      .filter((s) => words.every((w) => `${s.name} ${s.description}`.toLowerCase().includes(w)))
      .sort((a, b) => a.name.localeCompare(b.name));
    const items = all.slice(request.offset, request.offset + request.limit).map((s) => this.summary(s));
    return { items, total: all.length };
  }

  async get(id: string): Promise<TrainingSetDetail | null> {
    const set = this.sets.get(id);
    if (set === undefined) return null;
    const states = await this.memberStates(id);
    return {
      ...this.summary(set),
      withoutCaption: states.filter((s) => s.available && !s.hasCaption).length,
      unavailable: states.filter((s) => !s.available).length,
      createdAt: set.createdAt,
    };
  }

  async insert(row: { id: string; name: string; nameKey: string; description: string; now: string }) {
    if ([...this.sets.values()].some((s) => s.nameKey === row.nameKey)) return 'name_taken' as const;
    this.sets.set(row.id, {
      id: row.id,
      name: row.name,
      nameKey: row.nameKey,
      description: row.description,
      createdAt: row.now,
      updatedAt: row.now,
      members: [],
    });
    return 'inserted' as const;
  }

  async update(id: string, change: { name?: string; nameKey?: string; description?: string; now: string }) {
    const set = this.sets.get(id);
    if (set === undefined) return 'missing' as const;
    if (
      change.nameKey !== undefined &&
      [...this.sets.values()].some((s) => s.id !== id && s.nameKey === change.nameKey)
    ) {
      return 'name_taken' as const;
    }
    if (change.name !== undefined) set.name = change.name;
    if (change.nameKey !== undefined) set.nameKey = change.nameKey;
    if (change.description !== undefined) set.description = change.description;
    set.updatedAt = change.now;
    return 'updated' as const;
  }

  async remove(id: string): Promise<boolean> {
    return this.sets.delete(id);
  }

  async addMembers(request: { setId: string; fileIds: readonly string[]; now: string; max: number }) {
    const set = this.sets.get(request.setId);
    if (set === undefined) return 'missing' as const;
    const added = request.fileIds.filter(
      (id, index) => !set.members.includes(id) && request.fileIds.indexOf(id) === index,
    );
    if (set.members.length + added.length > request.max) return 'full' as const;
    set.members.push(...added);
    if (added.length > 0) set.updatedAt = request.now;
    return { added };
  }

  async removeMembers(request: { setId: string; fileIds: readonly string[]; now: string }): Promise<number> {
    const set = this.sets.get(request.setId);
    if (set === undefined) return 0;
    const before = set.members.length;
    set.members = set.members.filter((id) => !request.fileIds.includes(id));
    const removed = before - set.members.length;
    if (removed > 0) set.updatedAt = request.now;
    return removed;
  }

  async setsOfFile(fileId: string): Promise<TrainingSetRef[]> {
    return [...this.sets.values()]
      .filter((s) => s.members.includes(fileId))
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((s) => ({ id: s.id, name: s.name }));
  }

  async memberStates(setId: string): Promise<TrainingSetMemberState[]> {
    const set = this.sets.get(setId);
    if (set === undefined) return [];
    const captioned = this.sources.captionedIds();
    return set.members.map((fileId, index) => {
      const file = this.sources.records.get(fileId);
      const available =
        file !== undefined &&
        file.deletedAt === null &&
        !file.assetTrashed &&
        file.previewable &&
        file.status === 'complete';
      return {
        fileId,
        position: index + 1,
        sizeBytes: file?.sizeBytes ?? 0,
        available,
        hasCaption: captioned.has(fileId),
      };
    });
  }

  /** A list row of a stored set. */
  private summary(set: StoredSet): TrainingSetSummary {
    return {
      id: set.id,
      name: set.name,
      description: set.description,
      memberCount: set.members.length,
      updatedAt: set.updatedAt,
    };
  }
}

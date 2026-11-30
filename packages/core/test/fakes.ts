import { createHash, randomBytes } from 'node:crypto';
import { InMemoryFileSets } from './memory-file-sets.js';
import { Readable } from 'node:stream';
import {
  ACTIVE_JOB_STATUSES,
  ANALYZE_FILE_JOB,
  FILE_DOWNLOAD_JOB,
  IMAGE_GENERATE_JOB,
  MAX_FILE_ORIGINS,
} from '@assetforge/contracts';
import type {
  AnalysisPreview,
  AnalysisTarget,
  Asset,
  AssetAssignment,
  AssetDetail,
  AssetList,
  AssetRelation,
  AssetRelationView,
  AssetSource,
  AssetType,
  TrashedAsset,
  TrashedAssetList,
  TrashedProjectList,
  FileKind,
  FileList,
  FileOrigin,
  FileOriginLocation,
  FileRecord,
  ImportStatus,
  MatchedTag,
  Project,
  ProjectAssignment,
  ProjectList,
  ProjectMemberList,
  TagAssignment,
  TagOrigin,
  TagSuggestion,
  AssetWorkflow,
  WorkflowProgress,
  WorkflowStep,
  WorkflowStepState,
  WorkflowTemplate,
  WorkspaceSummary,
} from '@assetforge/contracts';
import { automaticCover } from '../src/asset-cover.js';
import { RUNNING_GENERATION_MESSAGE, trashFiles } from '../src/file-trash.js';
import type { WorkspaceSession } from '../src/session.js';
import { fileKind, hasThumbnail, isOpenable, isPreviewable, type VideoFormat } from '../src/media-types.js';
import { LAYOUT_DIRS } from '../src/paths.js';
import { foldSearchWord, searchWords, textWords } from '../src/search.js';
import { tagName } from '../src/tags.js';
import {
  ArchiveNotReadableError,
  ArchiveTooLargeError,
  BackupError,
  InvalidOperationError,
  NotFoundError,
  SourceNotReadableError,
  ValidationFailedError,
} from '../src/errors.js';
import type {
  AnalysisFingerprint,
  AnalysisTargetEntry,
  AnalysisTargetReader,
  Proposal,
  ProposalAcceptance,
  FileAnalysis,
  FileAnalysisRepository,
} from '../src/ports/analysis-repositories.js';
import type {
  AssetCover,
  AssetQuery,
  AssetRelationRepository,
  AssetRepository,
  AssetSourceRepository,
  AssetTypeRepository,
  RelationKey,
} from '../src/ports/asset-repositories.js';
import type {
  FileMove,
  FileMoveRepository,
  FileOriginRepository,
  FilePlacement,
  FileQuery,
  FileRepository,
} from '../src/ports/file-repositories.js';
import type { ImageProbe, VideoInfo, VideoProbe } from '../src/ports/media-probes.js';
import type { Page } from '../src/ports/page.js';
import type {
  AssignmentKey,
  ProjectAssetRepository,
  ProjectQuery,
  ProjectRepository,
} from '../src/ports/project-repositories.js';
import type { ArchiveReader, OpenArchive, SourceFiles } from '../src/ports/source-files.js';
import type { Storage } from '../src/ports/storage.js';
import type { TagRepository } from '../src/ports/tag-repository.js';
import type { TrainingSetRepository } from '../src/ports/training-set-repository.js';
import type { ModelImageSource, VisionProvider } from '../src/ports/vision-provider.js';
import type {
  AssetWorkflowRepository,
  NewAssetWorkflow,
  NewWorkflowStep,
  StepContext,
  StepDefinitionInput,
  TemplateVersion,
  WorkflowTemplateRepository,
} from '../src/ports/workflow-repositories.js';
import type {
  StorageRef,
  StorageRepository,
  WorkspaceDatabase,
  WorkspaceMeta,
  WorkspaceMetaRepository,
} from '../src/ports/workspace-database.js';
import type { WorkspaceHost, WorkspaceRegistry } from '../src/ports/workspace-host.js';
import type { DatabaseSnapshot } from '../src/ports/workspace-backups.js';
import { FakeWorkspaceBackups } from './memory-backups.js';
import { InMemoryCaptionTargets, InMemoryCaptions } from './memory-captions.js';

export { FAKE_LINEAGE_ID, FakeWorkspaceBackups, type BackupCall } from './memory-backups.js';
import { InMemoryGenerationRepository } from './memory-generations.js';
import { downloadTargetOf, InMemoryJobRepository } from './memory-jobs.js';
import { InMemorySiteCrawlRepository } from './memory-site-crawls.js';
import { InMemoryTrainingSets } from './memory-training-sets.js';
import { InMemoryPromptRepository, type PromptTagLink } from './memory-prompts.js';

/** In-memory storage. Files live in `files`, directories in `dirs` (relative, `/`-separated). */
export class InMemoryStorage implements Storage {
  readonly files = new Map<string, Buffer>();
  readonly dirs = new Set<string>();
  reachable = true;
  /** When set, `hashFile` returns this value instead of the real hash. */
  hashOverride: string | null = null;
  private readonly failures = new Map<keyof Storage, Error>();

  /** The next call to `method` rejects with `error` (once). */
  failNext(method: keyof Storage, error: Error): void {
    this.failures.set(method, error);
  }

  private async guard(method: keyof Storage): Promise<void> {
    const error = this.failures.get(method);
    if (error) {
      this.failures.delete(method);
      throw error;
    }
  }

  async isReachable(): Promise<boolean> {
    await this.guard('isReachable');
    return this.reachable;
  }

  async isEmptyOrMissing(): Promise<boolean> {
    await this.guard('isEmptyOrMissing');
    return this.files.size === 0 && this.dirs.size === 0;
  }

  async ensureLayout(): Promise<void> {
    await this.guard('ensureLayout');
    for (const dir of LAYOUT_DIRS) this.addDir(dir);
  }

  async readText(relPath: string): Promise<string | null> {
    await this.guard('readText');
    return this.files.get(relPath)?.toString('utf8') ?? null;
  }

  async writeText(relPath: string, text: string): Promise<void> {
    await this.guard('writeText');
    this.addParents(relPath);
    this.files.set(relPath, Buffer.from(text, 'utf8'));
  }

  async writeStream(
    relPath: string,
    source: Readable,
    options: { onProgress?(bytesWritten: number): void } = {},
  ): Promise<{ sizeBytes: number; sha256: string }> {
    await this.guard('writeStream');
    if (this.files.has(relPath)) {
      source.destroy();
      throw new Error(`Target exists: ${relPath}`);
    }
    const chunks: Buffer[] = [];
    let written = 0;
    for await (const chunk of source) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      chunks.push(buffer);
      written += buffer.length;
      options.onProgress?.(written);
    }
    const data = Buffer.concat(chunks);
    this.addParents(relPath);
    this.files.set(relPath, data);
    return { sizeBytes: data.length, sha256: sha256Of(data) };
  }

  async hashFile(relPath: string): Promise<string> {
    await this.guard('hashFile');
    const data = this.files.get(relPath);
    if (!data) throw new Error(`File not found: ${relPath}`);
    return this.hashOverride ?? sha256Of(data);
  }

  async move(from: string, to: string): Promise<void> {
    await this.guard('move');
    const data = this.files.get(from);
    if (!data) throw new Error(`File not found: ${from}`);
    if (this.files.has(to)) throw new Error(`Target exists: ${to}`);
    this.files.delete(from);
    this.addParents(to);
    this.files.set(to, data);
  }

  async exists(relPath: string): Promise<boolean> {
    await this.guard('exists');
    return this.files.has(relPath) || this.dirs.has(relPath);
  }

  async remove(relPath: string): Promise<void> {
    await this.guard('remove');
    this.files.delete(relPath);
  }

  /** Removes the directory and every directory below it, but only when no file lies anywhere below it. */
  async removeEmptyDirectory(relPath: string): Promise<void> {
    await this.guard('removeEmptyDirectory');
    const prefix = `${relPath.replace(/\/+$/, '')}/`;
    if ([...this.files.keys()].some((path) => path.startsWith(prefix))) return;
    for (const dir of [...this.dirs]) if (dir === relPath || dir.startsWith(prefix)) this.dirs.delete(dir);
  }

  async list(relDir: string): Promise<string[]> {
    await this.guard('list');
    const prefix = relDir === '' || relDir === '.' ? '' : `${relDir.replace(/\/+$/, '')}/`;
    const names = new Set<string>();
    for (const path of [...this.files.keys(), ...this.dirs]) {
      if (!path.startsWith(prefix) || path === prefix) continue;
      names.add(path.slice(prefix.length).split('/')[0]!);
    }
    return [...names];
  }

  async absolutePath(relPath: string): Promise<string> {
    await this.guard('absolutePath');
    return `/memory/${relPath}`;
  }

  /** What `freeBytes` answers; null is a storage that cannot tell. */
  free: number | null = null;

  async freeBytes(): Promise<number | null> {
    await this.guard('freeBytes');
    return this.free;
  }

  private addDir(dir: string): void {
    const parts = dir.split('/');
    for (let i = 1; i <= parts.length; i++) this.dirs.add(parts.slice(0, i).join('/'));
  }

  private addParents(relPath: string): void {
    const idx = relPath.lastIndexOf('/');
    if (idx > 0) this.addDir(relPath.slice(0, idx));
  }
}

function sha256Of(data: Buffer): string {
  return createHash('sha256').update(data).digest('hex');
}

/** Descending order of two strings. */
const desc = (a: string, b: string) => (a < b ? 1 : a > b ? -1 : 0);

class InMemoryMeta implements WorkspaceMetaRepository {
  current: WorkspaceMeta | null = null;

  async get(): Promise<WorkspaceMeta | null> {
    return this.current;
  }

  async init(meta: Omit<WorkspaceMeta, 'lineageId'>): Promise<void> {
    if (this.current !== null) throw new InvalidOperationError('The workspace row already exists');
    this.current = { ...meta, lineageId: randomBytes(16).toString('hex') };
  }
}

class InMemoryStorages implements StorageRepository {
  readonly rows: StorageRef[] = [];

  async getPrimary(): Promise<StorageRef | null> {
    return this.rows[0] ?? null;
  }

  async ensurePrimary(r: { id: string; createdAt: string }): Promise<StorageRef> {
    if (this.rows.length === 0) this.rows.push({ id: r.id, kind: 'workspace_root', createdAt: r.createdAt });
    return this.rows[0]!;
  }
}

/** Chosen covers, assetId -> fileId; shared so a file placement can clear a cover like the database does. */
class CoverChoices extends Map<string, string> {}

/** Tags and both kinds of assignment. Assignments are kept in insertion order and sorted on read. */
class InMemoryTags implements TagRepository {
  readonly tags = new Map<string, { id: string; displayName: string }>(); // by normalised name
  readonly assetAssignments: { assetId: string; name: string; origin: TagOrigin }[] = [];
  readonly fileAssignments: { fileId: string; name: string; origin: TagOrigin }[] = [];
  /** Written by the prompt fake. */
  readonly promptAssignments: PromptTagLink[] = [];

  private static sorted(
    rows: { name: string; origin: TagOrigin }[],
    tags: Map<string, { displayName: string }>,
  ): TagAssignment[] {
    return rows
      .map((r) => ({ name: r.name, displayName: tags.get(r.name)!.displayName, origin: r.origin }))
      .sort(
        (a, b) =>
          (a.name < b.name ? -1 : a.name > b.name ? 1 : 0) || (a.origin < b.origin ? -1 : a.origin > b.origin ? 1 : 0),
      );
  }

  async suggest(q: { prefix: string; limit: number }): Promise<TagSuggestion[]> {
    const used = new Map<string, number>();
    // Mirrors the database: a file in the trash does not count.
    const liveFileAssignments = this.fileAssignments.filter((a) => !(this.files?.isTrashed(a.fileId) ?? false));
    for (const a of [...this.assetAssignments, ...liveFileAssignments, ...this.promptAssignments])
      used.set(a.name, (used.get(a.name) ?? 0) + 1);
    return [...used]
      .filter(([name]) => name.startsWith(q.prefix))
      .sort(([an, ac], [bn, bc]) => bc - ac || (an < bn ? -1 : an > bn ? 1 : 0))
      .slice(0, q.limit)
      .map(([name]) => ({ name, displayName: this.tags.get(name)!.displayName }));
  }

  ensureTag(r: { name: string; displayName: string; newId: string }): void {
    if (!this.tags.has(r.name)) this.tags.set(r.name, { id: r.newId, displayName: r.displayName });
  }

  async addToAsset(r: {
    assetId: string;
    name: string;
    displayName: string;
    origin: TagOrigin;
    newId: string;
    now: string;
  }): Promise<void> {
    this.ensureTag(r);
    const list = this.assetAssignments;
    if (r.origin === 'manual') {
      const kept = list.filter((a) => !(a.assetId === r.assetId && a.name === r.name && a.origin === 'ai'));
      list.splice(0, list.length, ...kept);
    }
    if (!list.some((a) => a.assetId === r.assetId && a.name === r.name))
      list.push({ assetId: r.assetId, name: r.name, origin: r.origin });
  }

  async removeFromAsset(r: { assetId: string; name: string }): Promise<void> {
    const list = this.assetAssignments;
    const kept = list.filter((a) => !(a.assetId === r.assetId && a.name === r.name));
    list.splice(0, list.length, ...kept);
  }

  async addToFile(r: {
    fileId: string;
    name: string;
    displayName: string;
    origin: TagOrigin;
    newId: string;
    now: string;
  }): Promise<void> {
    this.ensureTag(r);
    const list = this.fileAssignments;
    if (r.origin === 'manual') {
      const kept = list.filter((a) => !(a.fileId === r.fileId && a.name === r.name && a.origin === 'ai'));
      list.splice(0, list.length, ...kept);
    }
    if (!list.some((a) => a.fileId === r.fileId && a.name === r.name))
      list.push({ fileId: r.fileId, name: r.name, origin: r.origin });
  }

  async removeFromFile(r: { fileId: string; name: string }): Promise<void> {
    const list = this.fileAssignments;
    const kept = list.filter((a) => !(a.fileId === r.fileId && a.name === r.name));
    list.splice(0, list.length, ...kept);
  }

  /** Set by the database; the batches check and return file records. */
  files: InMemoryFiles | null = null;

  /** Throws for an unknown or incomplete file before anything is written, like one transaction. */
  private async requireCompleteFiles(fileIds: readonly string[]): Promise<void> {
    // Mirrors the database: every id is looked up first, then completeness, then the trash.
    const records = fileIds.map((id) => {
      const rec = this.files!.records.get(id);
      if (!rec) throw new NotFoundError(`File ${id} does not exist`);
      return rec;
    });
    const incomplete = records.find((rec) => rec.status !== 'complete');
    if (incomplete) throw new ValidationFailedError(`File ${incomplete.id} is not completely imported`);
    if (records.some((rec) => rec.deletedAt !== null)) throw new InvalidOperationError('The file is in the trash');
  }

  private async recordsOf(fileIds: readonly string[]): Promise<FileRecord[]> {
    return Promise.all(fileIds.map(async (id) => (await this.files!.get(id))!));
  }

  async addToFiles(r: {
    fileIds: readonly string[];
    name: string;
    displayName: string;
    origin: TagOrigin;
    newId: string;
    now: string;
  }): Promise<FileRecord[]> {
    await this.requireCompleteFiles(r.fileIds);
    for (const fileId of r.fileIds) await this.addToFile({ ...r, fileId });
    return this.recordsOf(r.fileIds);
  }

  async removeFromFiles(r: { fileIds: readonly string[]; name: string }): Promise<FileRecord[]> {
    await this.requireCompleteFiles(r.fileIds);
    for (const fileId of r.fileIds) await this.removeFromFile({ ...r, fileId });
    return this.recordsOf(r.fileIds);
  }

  async listForAsset(assetId: string): Promise<TagAssignment[]> {
    return this.forAsset(assetId);
  }

  /** Set by the database; a rename rewrites the waiting proposals. */
  proposals: ProposalRows | null = null;

  async usage(name: string): Promise<{ displayName: string; assets: number; files: number; prompts: number } | null> {
    const tag = this.tags.get(name);
    if (!tag) return null;
    return {
      displayName: tag.displayName,
      assets: this.assetAssignments.filter((a) => a.name === name).length,
      // Mirrors the database: a file in the trash does not count.
      files: this.fileAssignments.filter((a) => a.name === name && !(this.files?.isTrashed(a.fileId) ?? false)).length,
      prompts: this.promptAssignments.filter((a) => a.name === name).length,
    };
  }

  async rename(r: { from: string; name: string; displayName: string; merge: boolean }): Promise<{ merged: boolean }> {
    const source = this.tags.get(r.from);
    if (!source) throw new NotFoundError('Tag does not exist');
    if (r.from === r.name) {
      if (source.displayName !== r.displayName) {
        source.displayName = r.displayName;
        this.rewriteProposals(r);
      }
      return { merged: false };
    }
    const target = this.tags.get(r.name);
    if (target && !r.merge) throw new InvalidOperationError('A tag with this name already exists');
    // Moves each source link to the target; an owner carrying both keeps one link, manual when either was.
    const move = <T extends { name: string; origin: TagOrigin }>(
      list: T[],
      sameOwner: (a: T, b: T) => boolean,
    ): void => {
      const kept: T[] = [];
      for (const link of list) {
        if (link.name !== r.from) {
          kept.push(link);
          continue;
        }
        const other = list.find((a) => a.name === r.name && sameOwner(a, link));
        if (other === undefined) kept.push({ ...link, name: r.name });
        else if (link.origin === 'manual') other.origin = 'manual';
      }
      list.splice(0, list.length, ...kept);
    };
    move(this.assetAssignments, (a, b) => a.assetId === b.assetId);
    move(this.fileAssignments, (a, b) => a.fileId === b.fileId);
    // Prompt links have no origin: a prompt carrying both keeps one link with the earlier createdAt.
    const promptLinks: PromptTagLink[] = [];
    for (const link of this.promptAssignments) {
      if (link.name !== r.from) {
        promptLinks.push(link);
        continue;
      }
      const other = this.promptAssignments.find((a) => a.name === r.name && a.promptId === link.promptId);
      if (other === undefined) promptLinks.push({ ...link, name: r.name });
      else if (link.createdAt < other.createdAt) other.createdAt = link.createdAt;
    }
    this.promptAssignments.splice(0, this.promptAssignments.length, ...promptLinks);
    this.tags.delete(r.from);
    if (target) target.displayName = r.displayName;
    else this.tags.set(r.name, { id: source.id, displayName: r.displayName });
    this.rewriteProposals(r);
    return { merged: target !== undefined };
  }

  /** Mirrors the database: every entry named `from` or `name` becomes `name` spelled `displayName`, first position wins. */
  private rewriteProposals(r: { from: string; name: string; displayName: string }): void {
    const touched = (t: { name: string }) => t.name === r.from || t.name === r.name;
    for (const [fileId, proposal] of this.proposals ?? []) {
      if (!proposal.tags.some((t) => touched(t) && (t.name !== r.name || t.displayName !== r.displayName))) continue;
      const tags: { name: string; displayName: string }[] = [];
      for (const t of proposal.tags) {
        const entry = touched(t) ? { name: r.name, displayName: r.displayName } : t;
        if (!tags.some((x) => x.name === entry.name)) tags.push(entry);
      }
      this.proposals!.set(fileId, { ...proposal, tags });
    }
  }

  forAsset(assetId: string): TagAssignment[] {
    return InMemoryTags.sorted(
      this.assetAssignments.filter((a) => a.assetId === assetId),
      this.tags,
    );
  }

  forFile(fileId: string): TagAssignment[] {
    return InMemoryTags.sorted(
      this.fileAssignments.filter((a) => a.fileId === fileId),
      this.tags,
    );
  }
}

/** Waiting tag proposals by file id; shared so a file record can report `hasProposal` like the database does. */
class ProposalRows extends Map<string, Proposal> {}

class InMemoryFiles implements FileRepository {
  async getForDeletion(id: string) {
    const record = this.records.get(id);
    if (!record) return null;
    const { assetId, status, deletedAt, relativePath, originalName } = record;
    return { id, assetId, status, deletedAt, relativePath, originalName };
  }
  async completeOriginalNames(assetId: string): Promise<string[]> {
    return [...this.records.values()]
      .filter(
        (file) =>
          file.assetId === assetId &&
          file.status === 'complete' &&
          file.deletedAt === null &&
          !this.inTrashedAsset(file),
      )
      .map((file) => file.originalName);
  }
  /** Stored without tags; every method that returns a record attaches the current file tags and `hasProposal`. */
  readonly records = new Map<string, FileRecord>();
  /** Purge tombstones: ids of trashed files whose row is gone and whose binary may still be in the trash. */
  readonly purged = new Set<string>();
  readonly purgePaths = new Map<string, string>();

  constructor(
    private readonly covers: CoverChoices,
    private readonly tags: InMemoryTags,
    private readonly proposals: ProposalRows,
    private readonly origins: InMemoryFileOrigins,
  ) {}

  /** Set by the database: the name of an asset, for `trashedAssetName`. */
  assetName: (assetId: string) => string | null = () => null;
  /** Set by the database: deletes every row that references a purged file, like the purge transaction. */
  onPurge: (fileId: string) => void = () => {};
  /** Set by the database: whether the file has an open move row. */
  hasMove: (fileId: string) => boolean = () => false;
  /** Set by the database: whether a generation job of the file is running. */
  hasRunningGeneration: (fileId: string) => boolean = () => false;
  /** Set by the database: whether an asset is in the trash, for `assetTrashed`. */
  assetDeleted: (assetId: string) => boolean = () => false;

  /** True when the file is attached to an asset in the trash. */
  inTrashedAsset(rec: FileRecord): boolean {
    return rec.assetId !== null && this.assetDeleted(rec.assetId);
  }

  private withTags(rec: FileRecord): FileRecord {
    // Mirrors the database: a trashed file is never openable.
    return {
      ...rec,
      assetTrashed: this.inTrashedAsset(rec),
      openable: rec.deletedAt === null && rec.openable,
      tags: this.tags.forFile(rec.id),
      hasProposal: this.proposals.has(rec.id),
      captionOrigin: null,
      hasCaptionProposal: false,
      trashedAssetName: rec.trashedAssetId === null ? null : this.assetName(rec.trashedAssetId),
    };
  }

  /** True when the file exists and is in the trash. */
  isTrashed(id: string): boolean {
    return (this.records.get(id)?.deletedAt ?? null) !== null;
  }

  /** The commit of a `trash` move: remembers the origin, clears the placement and any chosen cover. */
  moveToTrash(id: string, r: { relativePath: string; deletedAt: string }): FileRecord {
    const rec = this.require(id);
    const next: FileRecord = {
      ...rec,
      trashedAssetId: rec.assetId,
      trashedRole: rec.role,
      assetId: null,
      assetName: null,
      assetTrashed: false,
      role: null,
      deletedAt: r.deletedAt,
      relativePath: r.relativePath,
      openable: isOpenable(r.relativePath),
    };
    this.records.set(id, next);
    for (const [assetId, fileId] of this.covers) if (fileId === id) this.covers.delete(assetId);
    return this.withTags(next);
  }

  /** The commit of a `restore` move: places the file and clears the trash columns; no cover is set. */
  restoreFromTrash(id: string, placement: FilePlacement): FileRecord {
    const next: FileRecord = {
      ...this.require(id),
      ...placement,
      openable: isOpenable(placement.relativePath),
      deletedAt: null,
      trashedAssetId: null,
      trashedRole: null,
    };
    this.records.set(id, next);
    return this.withTags(next);
  }

  async insertPending(r: {
    id: string;
    storageId: string;
    originalName: string;
    relativePath: string;
    mimeType: string;
    importedAt: string;
    kind: FileKind;
    origin?: { id: string; url: string };
  }): Promise<void> {
    // Checked before anything is written, as the rolled-back transaction would leave nothing.
    if (r.origin !== undefined && this.origins.rows.has(r.origin.id))
      throw new Error('UNIQUE constraint failed: file_origin.id');
    if (r.origin !== undefined)
      this.origins.rows.set(r.origin.id, { id: r.origin.id, fileId: r.id, url: r.origin.url, createdAt: r.importedAt });
    this.records.set(r.id, {
      id: r.id,
      storageId: r.storageId,
      assetId: null,
      assetName: null,
      assetTrashed: false,
      role: null,
      originalName: r.originalName,
      relativePath: r.relativePath,
      mimeType: r.mimeType,
      sizeBytes: null,
      sha256: null,
      status: 'pending',
      error: null,
      importedAt: r.importedAt,
      previewable: isPreviewable(r.mimeType),
      thumbnail: hasThumbnail(r.mimeType),
      openable: isOpenable(r.relativePath),
      kind: r.kind,
      width: null,
      height: null,
      durationMs: null,
      tags: [],
      hasProposal: false,
      captionOrigin: null,
      hasCaptionProposal: false,
      deletedAt: null,
      trashedAssetId: null,
      trashedAssetName: null,
      trashedRole: null,
    });
  }

  async deletePending(id: string): Promise<boolean> {
    if (this.records.get(id)?.status !== 'pending') return false;
    this.records.delete(id);
    this.origins.removeOfFile(id);
    return true;
  }

  async listPendingDownloadIds(): Promise<string[]> {
    const carrying = new Set([...this.origins.rows.values()].map((o) => o.fileId));
    return [...this.records.values()]
      .filter((r) => r.status === 'pending' && carrying.has(r.id))
      .map((r) => r.id)
      .sort();
  }

  async markComplete(
    id: string,
    r: { sizeBytes: number; sha256: string; width: number | null; height: number | null },
  ): Promise<void> {
    const rec = this.require(id);
    this.records.set(id, {
      ...rec,
      status: 'complete',
      sizeBytes: r.sizeBytes,
      sha256: r.sha256,
      width: r.width,
      height: r.height,
      error: null,
    });
  }

  async setDimensions(
    id: string,
    size: { width: number; height: number; durationMs?: number | null },
  ): Promise<FileRecord> {
    const current = this.require(id);
    const rec = {
      ...current,
      width: size.width,
      height: size.height,
      durationMs: size.durationMs === undefined ? current.durationMs : size.durationMs,
    };
    this.records.set(id, rec);
    return this.withTags(rec);
  }

  async markFailed(id: string, error: string): Promise<void> {
    const rec = this.require(id);
    this.records.set(id, { ...rec, status: 'failed', error });
  }

  async findCompleteBySha256(sha256: string): Promise<FileRecord[]> {
    return (
      [...this.records.values()]
        .filter((r) => r.status === 'complete' && r.deletedAt === null && r.sha256 === sha256)
        // Mirrors the database: oldest import first, then id.
        .sort((a, b) =>
          a.importedAt < b.importedAt ? -1 : a.importedAt > b.importedAt ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
        )
        .map((r) => this.withTags(r))
    );
  }

  async listByStatus(status: ImportStatus): Promise<FileRecord[]> {
    return [...this.records.values()].filter((r) => r.status === status).map((r) => this.withTags(r));
  }

  async get(id: string): Promise<FileRecord | null> {
    const rec = this.records.get(id);
    return rec ? this.withTags(rec) : null;
  }

  async setPlacement(id: string, placement: FilePlacement): Promise<FileRecord> {
    const next = { ...this.require(id), ...placement, openable: isOpenable(placement.relativePath) };
    this.records.set(id, next);
    // Mirrors the database: a file that leaves an asset stops being that asset's chosen cover.
    for (const [assetId, fileId] of this.covers) {
      if (fileId === id && assetId !== placement.assetId) this.covers.delete(assetId);
    }
    return this.withTags(next);
  }

  async list(q: FileQuery): Promise<FileList> {
    const { scope } = q;
    const inScope = (r: FileRecord) =>
      scope.kind === 'trash'
        ? r.deletedAt !== null
        : scope.kind === 'trashedAsset'
          ? r.deletedAt === null && r.assetId === scope.assetId && this.inTrashedAsset(r)
          : r.deletedAt === null &&
            !this.inTrashedAsset(r) &&
            (scope.kind === 'all' || r.assetId === (scope.kind === 'asset' ? scope.assetId : null));
    // Newest import first; the trash lists the newest deletion first.
    const order = (a: FileRecord, b: FileRecord) =>
      scope.kind === 'trash'
        ? desc(a.deletedAt!, b.deletedAt!) || desc(a.id, b.id)
        : desc(a.importedAt, b.importedAt) || desc(a.id, b.id);
    const words = (q.query === undefined ? [] : searchWords(q.query)).map(foldSearchWord);
    const tagsOf = (fileId: string) => this.tags.fileAssignments.filter((a) => a.fileId === fileId).map((a) => a.name);
    // Plan decision 1/2: a word is a substring of the folded name or a word prefix of a tag name.
    const matchesWord = (r: FileRecord, w: string) =>
      foldSearchWord(r.originalName).includes(w) ||
      tagsOf(r.id).some((name) => startsWithToken(textWords(name).map(foldSearchWord), w));
    const sorted = [...this.records.values()]
      .filter(inScope)
      .filter((r) => q.role === undefined || r.role === q.role)
      .filter((r) => q.kind === undefined || r.kind === q.kind)
      .filter((r) => (q.tagNames ?? []).every((name) => tagsOf(r.id).includes(name)))
      .filter((r) => q.hasProposal === undefined || this.proposals.has(r.id) === q.hasProposal)
      .filter((r) => words.every((w) => matchesWord(r, w)))
      .sort(order);
    return { items: sorted.slice(q.offset, q.offset + q.limit).map((r) => this.withTags(r)), total: sorted.length };
  }

  async listIdsOfAsset(assetId: string): Promise<string[]> {
    return [...this.records.values()]
      .filter((r) => r.assetId === assetId)
      .map((r) => r.id)
      .sort();
  }

  async purgeAttached(input: {
    id: string;
    assetId: string;
    relativePath: string;
    purgedAt: string;
  }): Promise<boolean> {
    const rec = this.records.get(input.id);
    if (
      !rec ||
      rec.status !== 'complete' ||
      rec.assetId !== input.assetId ||
      rec.relativePath !== input.relativePath ||
      !this.assetDeleted(input.assetId)
    )
      return false;
    return this.purge(input.id, input.purgedAt, input.relativePath);
  }

  async listPurgePaths(): Promise<{ fileId: string; relativePath: string }[]> {
    return [...this.purgePaths].map(([fileId, relativePath]) => ({ fileId, relativePath }));
  }

  async purge(id: string, _purgedAt: string, journaledPath?: string): Promise<boolean> {
    const rec = this.records.get(id);
    if (!rec || (!journaledPath && rec.deletedAt === null && rec.status !== 'failed')) return false;
    if (journaledPath && this.purged.has(id)) throw new InvalidOperationError('A purge journal already exists');
    if (this.hasMove(id)) throw new InvalidOperationError('The file is being moved');
    if (this.hasRunningGeneration(id)) throw new InvalidOperationError(RUNNING_GENERATION_MESSAGE);
    this.onPurge(id);
    this.records.delete(id);
    this.origins.removeOfFile(id);
    if (rec.deletedAt !== null || journaledPath) this.purged.add(id);
    if (journaledPath) this.purgePaths.set(id, journaledPath);
    return true;
  }

  async listPurgedIds(): Promise<string[]> {
    return [...this.purged].sort();
  }

  async forgetPurge(id: string): Promise<void> {
    this.purged.delete(id);
    this.purgePaths.delete(id);
  }

  async countTrashed(): Promise<number> {
    return [...this.records.values()].filter((r) => r.deletedAt !== null).length;
  }

  async listTrashedIds(): Promise<string[]> {
    return [...this.records.values()]
      .filter((r) => r.deletedAt !== null)
      .sort((a, b) => desc(a.deletedAt!, b.deletedAt!) || desc(a.id, b.id))
      .map((r) => r.id);
  }

  private require(id: string): FileRecord {
    const rec = this.records.get(id);
    if (!rec) throw new NotFoundError(`Unknown file id: ${id}`);
    return rec;
  }
}

/** Analysis rows by file id; `apply` writes the fake's tag data like the database transaction. */
class InMemoryAnalyses implements FileAnalysisRepository {
  readonly rows = new Map<string, FileAnalysis>();

  constructor(
    private readonly files: InMemoryFiles,
    private readonly tags: InMemoryTags,
    readonly proposals: ProposalRows,
  ) {}

  async get(fileId: string): Promise<FileAnalysis | null> {
    const row = this.rows.get(fileId);
    return row ? { ...row } : null;
  }

  private hasContent(fileId: string, sha256: string): boolean {
    const rec = this.files.records.get(fileId);
    // Mirrors the database: nothing is written to a file in the trash.
    return rec !== undefined && rec.status === 'complete' && rec.deletedAt === null && rec.sha256 === sha256;
  }

  async apply(r: {
    fileId: string;
    sha256: string;
    tags: readonly { name: string; displayName: string; newId: string }[];
    provider: string;
    model: string;
    promptVersion: number;
    promptName: string | null;
    now: string;
  }): Promise<boolean> {
    if (!this.hasContent(r.fileId, r.sha256)) return false;
    this.writeTags(r.fileId, r.tags);
    this.rows.set(r.fileId, {
      fileId: r.fileId,
      sha256: r.sha256,
      provider: r.provider,
      model: r.model,
      promptVersion: r.promptVersion,
      promptName: r.promptName,
      analysedAt: r.now,
    });
    this.proposals.delete(r.fileId);
    return true;
  }

  /** Replaces the file's AI tags with `tags`, leaving tags it carries manually alone. */
  private writeTags(fileId: string, tags: readonly { name: string; displayName: string; newId: string }[]): void {
    const assignments = this.tags.fileAssignments;
    const kept = assignments.filter((a) => !(a.fileId === fileId && a.origin === 'ai'));
    assignments.splice(0, assignments.length, ...kept);
    for (const t of tags) {
      this.tags.ensureTag(t);
      const carried = assignments.some((a) => a.fileId === fileId && a.name === t.name);
      if (!carried) assignments.push({ fileId, name: t.name, origin: 'ai' });
    }
  }

  async propose(r: Proposal): Promise<boolean> {
    if (!this.hasContent(r.fileId, r.sha256)) return false;
    this.proposals.set(r.fileId, structuredClone(r));
    return true;
  }

  async getProposal(fileId: string): Promise<(Proposal & { stale: boolean }) | null> {
    const proposal = this.proposals.get(fileId);
    if (!proposal) return null;
    const record = this.files.records.get(fileId);
    const stale = record?.status !== 'complete' || record.sha256 !== proposal.sha256;
    return { ...structuredClone(proposal), stale };
  }

  async acceptProposal(r: {
    fileId: string;
    sha256: string;
    createdAt: string;
    tags: readonly { name: string; displayName: string; newId: string }[];
    now: string;
  }): Promise<ProposalAcceptance> {
    const proposal = this.proposals.get(r.fileId);
    if (!proposal) return 'missing';
    // The proposal of a trashed file is kept for a restore; only a genuinely stale one is deleted.
    if (this.files.isTrashed(r.fileId)) return 'trashed';
    if (proposal.createdAt !== r.createdAt) return 'stale';
    if (!this.hasContent(r.fileId, proposal.sha256)) {
      this.proposals.delete(r.fileId);
      return 'stale';
    }
    if (proposal.sha256 !== r.sha256) return 'stale';
    if (r.tags.length === 0 || r.tags.some((t) => !proposal.tags.some((p) => p.name === t.name))) return 'stale';
    this.writeTags(r.fileId, r.tags);
    this.rows.set(r.fileId, {
      fileId: r.fileId,
      sha256: proposal.sha256,
      provider: proposal.provider,
      model: proposal.model,
      promptVersion: proposal.promptVersion,
      promptName: proposal.promptName,
      analysedAt: r.now,
    });
    this.proposals.delete(r.fileId);
    return 'accepted';
  }

  async discardProposal(fileId: string): Promise<void> {
    this.proposals.delete(fileId);
  }

  /** The fingerprint and the file's current sha256 equal its analysis row or its waiting proposal. */
  analysedWith(fileId: string, fingerprint: AnalysisFingerprint): boolean {
    const sha256 = this.files.records.get(fileId)?.sha256;
    const same = (row: AnalysisFingerprint & { sha256: string }) =>
      row.sha256 === sha256 &&
      row.provider === fingerprint.provider &&
      row.model === fingerprint.model &&
      row.promptVersion === fingerprint.promptVersion;
    const row = this.rows.get(fileId);
    const proposal = this.proposals.get(fileId);
    return (row !== undefined && same(row)) || (proposal !== undefined && same(proposal));
  }
}

/**
 * A target filter with its tag names normalised and distinct, as the SQLite reader does; throws
 * `ValidationFailedError` for a name that does not normalise.
 */
function normalisedTagFilter<F extends { tagNames?: string[] }>(filter: F): F {
  if (filter.tagNames === undefined) return filter;
  return { ...filter, tagNames: [...new Set(filter.tagNames.map((typed) => tagName(typed).name))] };
}

/** Resolves analysis targets over the fake's rows, following the contract of the SQLite reader. */
class InMemoryAnalysisTargets implements AnalysisTargetReader {
  constructor(
    private readonly files: InMemoryFiles,
    private readonly assets: InMemoryAssets,
    private readonly analyses: InMemoryAnalyses,
    private readonly jobs: InMemoryJobRepository,
  ) {}

  /** How often `page` was called. */
  pageCalls = 0;

  private async fileIdsOf(target: AnalysisTarget): Promise<string[]> {
    const all = { offset: 0, limit: Number.MAX_SAFE_INTEGER };
    switch (target.kind) {
      case 'files':
        return target.fileIds.filter((id) => this.files.records.has(id));
      case 'fileFilter':
        return (await this.files.list({ ...normalisedTagFilter(target.filter), ...all })).items.map((f) => f.id);
      case 'asset':
        return [...this.files.records.values()].filter((f) => f.assetId === target.assetId).map((f) => f.id);
      case 'assetFilter': {
        const { fileRole, fileKind } = target.filter;
        const filter = normalisedTagFilter(target.filter);
        const assetIds = new Set((await this.assets.list({ ...filter, ...all })).items.map((a) => a.id));
        return [...this.files.records.values()]
          .filter((f) => f.assetId !== null && assetIds.has(f.assetId))
          .filter(
            (f) => (fileRole === undefined || f.role === fileRole) && (fileKind === undefined || f.kind === fileKind),
          )
          .map((f) => f.id);
      }
    }
  }

  private async entries(r: {
    target: AnalysisTarget;
    fingerprint: AnalysisFingerprint;
    mimeTypes: readonly string[];
  }): Promise<AnalysisTargetEntry[]> {
    const ids = [...new Set(await this.fileIdsOf(r.target))].sort();
    const queued = this.queuedFileIds();
    return ids.map((fileId) => {
      const f = this.files.records.get(fileId)!;
      const analysable =
        f.status === 'complete' &&
        f.deletedAt === null &&
        !this.files.inTrashedAsset(f) &&
        r.mimeTypes.includes(f.mimeType) &&
        f.sha256 !== null;
      return {
        fileId,
        analysable,
        analysed: analysable && this.analyses.analysedWith(fileId, r.fingerprint),
        queued: queued.has(fileId),
      };
    });
  }

  /** The files an active analysis job holds. */
  private queuedFileIds(): Set<string | null> {
    return new Set(
      this.jobs.rows
        .filter(
          (j) =>
            j.type === ANALYZE_FILE_JOB &&
            j.fileId !== null &&
            (ACTIVE_JOB_STATUSES as readonly string[]).includes(j.status),
        )
        .map((j) => j.fileId),
    );
  }

  async page(r: {
    target: AnalysisTarget;
    fingerprint: AnalysisFingerprint;
    mimeTypes: readonly string[];
    afterId: string | null;
    limit: number;
  }): Promise<AnalysisTargetEntry[]> {
    this.pageCalls++;
    const entries = await this.entries(r);
    return entries.filter((e) => r.afterId === null || e.fileId > r.afterId).slice(0, r.limit);
  }

  async count(r: {
    target: AnalysisTarget;
    fingerprint: AnalysisFingerprint;
    mimeTypes: readonly string[];
  }): Promise<AnalysisPreview> {
    const result: AnalysisPreview = { analysable: 0, alreadyAnalysed: 0, alreadyQueued: 0, notAnalysable: 0 };
    for (const e of await this.entries(r)) {
      if (!e.analysable) result.notAnalysable++;
      else if (e.queued) result.alreadyQueued++;
      else if (e.analysed) result.alreadyAnalysed++;
      else result.analysable++;
    }
    return result;
  }
}

class InMemoryFileMoves implements FileMoveRepository {
  async commitMany(fileIds: readonly string[]): Promise<FileRecord[]> {
    if (fileIds.length > 50 || new Set(fileIds).size !== fileIds.length)
      throw new ValidationFailedError('Move batches require at most 50 distinct files');
    const failure = this.commitFailures.shift();
    if (failure) throw failure;
    // Validate before applying, mirroring the repository transaction's all-or-nothing behavior.
    for (const id of fileIds) {
      const move = this.rows.get(id);
      if (!move || !this.files.records.has(id)) throw new NotFoundError('Missing move');
      const trashed = this.files.isTrashed(id);
      if ((move.kind === 'restore') !== trashed) throw new InvalidOperationError('Move does not fit trash state');
    }
    const records: FileRecord[] = [];
    for (const id of fileIds) records.push(await this.commit(id));
    return records;
  }
  async get(fileId: string): Promise<FileMove | null> {
    return this.rows.get(fileId) ?? null;
  }
  readonly rows = new Map<string, FileMove>();
  /** Errors the next commits reject with, one per commit, before anything is written. */
  private readonly commitFailures: Error[] = [];

  constructor(private readonly files: InMemoryFiles) {}

  /** Makes the next `times` commits reject with `error`, writing nothing. */
  failCommits(times = 1, error: Error = new Error('database is locked')): void {
    for (let i = 0; i < times; i++) this.commitFailures.push(error);
  }

  async begin(move: FileMove): Promise<void> {
    if (this.rows.has(move.fileId)) throw new InvalidOperationError(`File ${move.fileId} is already being moved`);
    this.rows.set(move.fileId, move);
  }

  async commit(fileId: string): Promise<FileRecord> {
    const failure = this.commitFailures.shift();
    if (failure !== undefined) throw failure;
    const move = this.rows.get(fileId);
    if (!move) throw new NotFoundError(`File ${fileId} has no move in progress`);
    // Mirrors `refuseAgainstTrash` of the database: a kind that does not fit the file is refused and writes nothing.
    const trashed = this.files.isTrashed(fileId);
    if (move.kind === 'relocate' && trashed) throw new InvalidOperationError('The file is in the trash');
    if (move.kind === 'trash' && trashed) throw new InvalidOperationError('The file is already in the trash');
    if (move.kind === 'restore' && !trashed) throw new InvalidOperationError('The file is not in the trash');
    const placement = { relativePath: move.targetRelativePath, assetId: move.targetAssetId, role: move.targetRole };
    let next: FileRecord;
    switch (move.kind) {
      case 'relocate':
        next = await this.files.setPlacement(fileId, placement);
        break;
      case 'trash':
        next = this.files.moveToTrash(fileId, { relativePath: move.targetRelativePath, deletedAt: move.createdAt });
        break;
      case 'restore':
        next = this.files.restoreFromTrash(fileId, placement);
        break;
    }
    this.rows.delete(fileId);
    return next;
  }

  async abort(fileId: string): Promise<void> {
    this.rows.delete(fileId);
  }

  async list(): Promise<FileMove[]> {
    return [...this.rows.values()].sort(
      (a, b) =>
        (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0) ||
        (a.fileId < b.fileId ? -1 : a.fileId > b.fileId ? 1 : 0),
    );
  }
}

class InMemoryAssetTypes implements AssetTypeRepository {
  readonly rows = new Map<string, AssetType>();

  async list(): Promise<AssetType[]> {
    return [...this.rows.values()].sort((a, b) => a.sortOrder - b.sortOrder || compareBinary(a.name, b.name));
  }

  async get(id: string): Promise<AssetType | null> {
    return this.rows.get(id) ?? null;
  }

  async insertMissing(types: AssetType[]): Promise<void> {
    for (const t of types) {
      if (![...this.rows.values()].some((r) => r.key === t.key)) this.rows.set(t.id, t);
    }
  }

  async setDefaultWorkflowTemplateIfUnset(typeKey: string, templateId: string): Promise<void> {
    const row = [...this.rows.values()].find((r) => r.key === typeKey);
    if (row && row.defaultWorkflowTemplateId === null)
      this.rows.set(row.id, { ...row, defaultWorkflowTemplateId: templateId });
  }

  /** Test-only: sets or clears the default template of the type with `typeKey`, replacing any existing one. */
  setDefaultWorkflowTemplate(typeKey: string, templateId: string | null): void {
    const row = [...this.rows.values()].find((r) => r.key === typeKey);
    if (!row) throw new Error(`Unknown asset type key: ${typeKey}`);
    this.rows.set(row.id, { ...row, defaultWorkflowTemplateId: templateId });
  }
}

type TemplateRow = { id: string; key: string; name: string; builtIn: boolean; createdAt: string };

class InMemoryWorkflowTemplates implements WorkflowTemplateRepository {
  readonly templates = new Map<string, TemplateRow>();
  readonly versions = new Map<string, TemplateVersion & { createdAt: string }>();

  private versionsOf(templateId: string): (TemplateVersion & { createdAt: string })[] {
    return [...this.versions.values()].filter((v) => v.templateId === templateId).sort((a, b) => b.version - a.version);
  }

  private view(t: TemplateRow): WorkflowTemplate | null {
    const latest = this.versionsOf(t.id)[0];
    return latest ? { id: t.id, key: t.key, name: t.name, builtIn: t.builtIn, latestVersion: latest.version } : null;
  }

  /** The step definition with `id` and the version it belongs to. */
  definition(id: string): { version: TemplateVersion; step: StepDefinitionInput } | null {
    for (const version of this.versions.values()) {
      const step = version.steps.find((s) => s.id === id);
      if (step) return { version, step };
    }
    return null;
  }

  async list(): Promise<WorkflowTemplate[]> {
    return [...this.templates.values()]
      .map((t) => this.view(t))
      .filter((t): t is WorkflowTemplate => t !== null)
      .sort(byNameThenId);
  }

  async get(id: string): Promise<WorkflowTemplate | null> {
    const t = this.templates.get(id);
    return t ? this.view(t) : null;
  }

  async findByKey(key: string): Promise<{ id: string } | null> {
    const t = [...this.templates.values()].find((r) => r.key === key);
    return t ? { id: t.id } : null;
  }

  async insertTemplate(t: TemplateRow): Promise<void> {
    if (this.templates.has(t.id) || [...this.templates.values()].some((r) => r.key === t.key)) {
      throw new Error('UNIQUE constraint failed: workflow_template');
    }
    this.templates.set(t.id, { ...t });
  }

  async hasVersion(templateId: string, version: number): Promise<boolean> {
    return this.versionsOf(templateId).some((v) => v.version === version);
  }

  async insertVersion(v: TemplateVersion & { createdAt: string }): Promise<void> {
    if (!this.templates.has(v.templateId)) throw new Error('FOREIGN KEY constraint failed');
    if (this.versions.has(v.id) || (await this.hasVersion(v.templateId, v.version))) {
      throw new Error('UNIQUE constraint failed: workflow_template_version');
    }
    const unique = (values: unknown[]) => new Set(values).size === values.length;
    if (!unique(v.steps.map((s) => s.key)) || !unique(v.steps.map((s) => s.position))) {
      throw new Error('UNIQUE constraint failed: workflow_step_definition');
    }
    const steps = [...v.steps].sort((a, b) => a.position - b.position).map((s) => ({ ...s }));
    this.versions.set(v.id, { ...v, steps });
  }

  async latestVersion(templateId: string): Promise<TemplateVersion | null> {
    const latest = this.versionsOf(templateId)[0];
    return latest
      ? {
          id: latest.id,
          templateId: latest.templateId,
          version: latest.version,
          steps: latest.steps.map((s) => ({ ...s })),
        }
      : null;
  }
}

type WorkflowRow = { id: string; assetId: string; templateVersionId: string; createdAt: string };
type StepRow = {
  id: string;
  workflowId: string;
  stepDefinitionId: string;
  state: WorkflowStepState;
  notes: string;
  updatedAt: string;
  completedAt: string | null;
};

class InMemoryAssetWorkflows implements AssetWorkflowRepository {
  readonly workflows = new Map<string, WorkflowRow>(); // by assetId
  readonly steps = new Map<string, StepRow>();

  /** Wired by the database: whether an asset row exists, for the foreign key of `asset_id`. */
  assetExists: (assetId: string) => boolean = () => true;

  constructor(private readonly templates: InMemoryWorkflowTemplates) {}

  async insert(w: WorkflowRow, steps: NewWorkflowStep[]): Promise<void> {
    if (this.workflows.has(w.assetId)) throw new Error('UNIQUE constraint failed: asset_workflow.asset_id');
    if (!this.assetExists(w.assetId)) throw new Error('FOREIGN KEY constraint failed');
    if (!this.templates.versions.has(w.templateVersionId)) throw new Error('FOREIGN KEY constraint failed');
    if ([...this.steps.keys()].some((id) => steps.some((s) => s.id === id))) {
      throw new Error('UNIQUE constraint failed: asset_workflow_step.id');
    }
    for (const s of steps) {
      if (this.templates.definition(s.stepDefinitionId) === null) throw new Error('FOREIGN KEY constraint failed');
    }
    this.workflows.set(w.assetId, { ...w });
    for (const s of steps) {
      this.steps.set(s.id, {
        id: s.id,
        workflowId: w.id,
        stepDefinitionId: s.stepDefinitionId,
        state: 'not_started',
        notes: '',
        updatedAt: s.updatedAt,
        completedAt: null,
      });
    }
  }

  async getByAsset(assetId: string): Promise<AssetWorkflow | null> {
    const w = this.workflows.get(assetId);
    if (!w) return null;
    const version = this.templates.versions.get(w.templateVersionId)!;
    const template = this.templates.templates.get(version.templateId)!;
    const steps: WorkflowStep[] = [...this.steps.values()]
      .filter((s) => s.workflowId === w.id)
      .map((s) => {
        const { step } = this.templates.definition(s.stepDefinitionId)!;
        return {
          id: s.id,
          key: step.key,
          name: step.name,
          position: step.position,
          mandatory: step.mandatory,
          state: s.state,
          notes: s.notes,
          updatedAt: s.updatedAt,
          completedAt: s.completedAt,
        };
      })
      .sort((a, b) => a.position - b.position);
    return {
      id: w.id,
      assetId: w.assetId,
      templateId: template.id,
      templateName: template.name,
      templateVersion: version.version,
      createdAt: w.createdAt,
      progress: progressOf(steps),
      steps,
    };
  }

  async getStepContext(stepId: string): Promise<StepContext | null> {
    const s = this.steps.get(stepId);
    if (!s) return null;
    const w = [...this.workflows.values()].find((r) => r.id === s.workflowId)!;
    const { step } = this.templates.definition(s.stepDefinitionId)!;
    return { stepId: s.id, assetId: w.assetId, mandatory: step.mandatory, state: s.state };
  }

  async updateStep(
    stepId: string,
    patch: { state?: WorkflowStepState; notes?: string; completedAt?: string | null; updatedAt: string },
  ): Promise<void> {
    const row = this.steps.get(stepId);
    if (!row) return;
    const next = { ...row, ...definedOnly(patch) };
    // Mirrors the check constraint of the database.
    if ((next.state === 'done') !== (next.completedAt !== null)) {
      throw new Error('CHECK constraint failed: asset_workflow_step_completed_check');
    }
    this.steps.set(stepId, next);
  }

  async remove(assetId: string): Promise<boolean> {
    const w = this.workflows.get(assetId);
    if (!w) return false;
    for (const s of [...this.steps.values()]) if (s.workflowId === w.id) this.steps.delete(s.id);
    this.workflows.delete(assetId);
    return true;
  }

  /** Progress of the asset's workflow, or null when it has none. */
  progressOfAsset(assetId: string): WorkflowProgress | null {
    const w = this.workflows.get(assetId);
    if (!w) return null;
    return progressOf(
      [...this.steps.values()]
        .filter((s) => s.workflowId === w.id)
        .map((s) => ({ mandatory: this.templates.definition(s.stepDefinitionId)!.step.mandatory, state: s.state })),
    );
  }
}

/** `done` = mandatory steps in state `done`, `total` = mandatory steps. */
function progressOf(steps: readonly { mandatory: boolean; state: WorkflowStepState }[]): WorkflowProgress {
  const mandatory = steps.filter((s) => s.mandatory);
  return { done: mandatory.filter((s) => s.state === 'done').length, total: mandatory.length };
}

/**
 * SQLite's built-in `lower()`: only the ASCII letters A to Z are folded.
 *
 * @param text the text
 * @returns the text with A to Z in lower case
 */
export const sqliteLower = (text: string): string => text.replace(/[A-Z]/g, (letter) => letter.toLowerCase());

/**
 * SQLite's default BINARY collation on UTF-8 text: code point order.
 *
 * @param a the first text
 * @param b the second text
 * @returns negative, zero or positive like a comparator
 */
export function compareBinary(a: string, b: string): number {
  const left = [...a].map((c) => c.codePointAt(0)!);
  const right = [...b].map((c) => c.codePointAt(0)!);
  for (let index = 0; index < Math.min(left.length, right.length); index++) {
    if (left[index] !== right[index]) return left[index]! - right[index]!;
  }
  return left.length - right.length;
}

/** `order by lower(name), id` as the SQLite repositories sort. */
const byNameThenId = <T extends { name: string; id: string }>(a: T, b: T) =>
  compareBinary(sqliteLower(a.name), sqliteLower(b.name)) || compareBinary(a.id, b.id);

function definedOnly<T extends object>(patch: T): Partial<T> {
  return Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) as Partial<T>;
}

/** Assignments keyed by `projectId|assetId`; shared so project and asset lists can derive their counts. */
class AssignmentRows extends Map<string, ProjectAssignment> {}
const assignmentKey = (k: AssignmentKey) => `${k.projectId}|${k.assetId}`;

const completeFilesOf = (files: InMemoryFiles, assetId: string): FileRecord[] =>
  [...files.records.values()].filter((f) => f.assetId === assetId && f.status === 'complete');

/** Each tag must be on the asset or on one of its complete files; different tags may have different owners. */
function carriesTags(tags: InMemoryTags, files: InMemoryFiles, assetId: string, names: string[]): boolean {
  if (names.length === 0) return true;
  const fileIds = new Set(completeFilesOf(files, assetId).map((f) => f.id));
  return names.every(
    (name) =>
      tags.assetAssignments.some((a) => a.assetId === assetId && a.name === name) ||
      tags.fileAssignments.some((a) => fileIds.has(a.fileId) && a.name === name),
  );
}

/**
 * One entry per requested tag, in request order, saying whether one of the assets or one of their
 * complete files carries it. Unknown tags are left out.
 */
function matchedTagsOver(tags: InMemoryTags, files: InMemoryFiles, assetIds: string[], names: string[]): MatchedTag[] {
  const owners = new Set(assetIds);
  const fileIds = new Set(assetIds.flatMap((id) => completeFilesOf(files, id).map((f) => f.id)));
  return [...new Set(names)].flatMap((name) => {
    const known = tags.tags.get(name);
    if (known === undefined) return [];
    return [
      {
        name,
        displayName: known.displayName,
        onAsset: tags.assetAssignments.some((t) => owners.has(t.assetId) && t.name === name),
        onFiles: tags.fileAssignments.some((t) => fileIds.has(t.fileId) && t.name === name),
      },
    ];
  });
}

class InMemoryProjects implements ProjectRepository {
  readonly rows = new Map<string, Project>();

  constructor(
    private readonly links: AssignmentRows,
    private readonly files: InMemoryFiles,
    private readonly tags: InMemoryTags,
    private readonly assetIsLive: (assetId: string) => boolean,
  ) {}

  async insert(project: Project): Promise<void> {
    this.rows.set(project.id, project);
  }

  async get(id: string): Promise<Project | null> {
    return this.rows.get(id) ?? null;
  }

  async update(
    id: string,
    patch: Partial<Pick<Project, 'name' | 'description' | 'status'>> & { updatedAt: string },
  ): Promise<Project | null> {
    const row = this.rows.get(id);
    if (!row) return null;
    const next = { ...row, ...definedOnly(patch) };
    this.rows.set(id, next);
    return next;
  }

  async trash(id: string, deletedAt: string): Promise<boolean> {
    const row = this.rows.get(id);
    if (!row || row.deletedAt !== null) return false;
    this.rows.set(id, { ...row, deletedAt });
    return true;
  }

  async restore(id: string, updatedAt: string): Promise<Project | null> {
    const row = this.rows.get(id);
    if (!row || row.deletedAt === null) return null;
    const next = { ...row, deletedAt: null, updatedAt };
    this.rows.set(id, next);
    return next;
  }

  async purge(id: string): Promise<'purged' | 'missing' | 'not_trashed'> {
    const row = this.rows.get(id);
    if (!row) return 'missing';
    if (row.deletedAt === null) return 'not_trashed';
    for (const [key, link] of this.links) if (link.projectId === id) this.links.delete(key);
    this.rows.delete(id);
    return 'purged';
  }

  private trashedRows(): Project[] {
    return [...this.rows.values()]
      .filter((p) => p.deletedAt !== null)
      .sort((x, y) => (y.deletedAt! < x.deletedAt! ? -1 : y.deletedAt! > x.deletedAt! ? 1 : x.id < y.id ? -1 : 1));
  }

  async listTrashed(page: Page): Promise<TrashedProjectList> {
    const all = this.trashedRows();
    const items = all.slice(page.offset, page.offset + page.limit).map((p) => ({
      id: p.id,
      name: p.name,
      status: p.status,
      deletedAt: p.deletedAt!,
      assetCount: this.liveMemberIds(p.id).length,
    }));
    return { items, total: all.length };
  }

  async listTrashedIds(): Promise<string[]> {
    return this.trashedRows().map((p) => p.id);
  }

  async countTrashed(): Promise<number> {
    return this.trashedRows().length;
  }

  /** The members that are not in the asset trash, the only ones the trash list counts. */
  private liveMemberIds(projectId: string): string[] {
    return this.memberIds(projectId).filter((assetId) => this.assetIsLive(assetId));
  }

  private memberIds(projectId: string): string[] {
    return [...this.links.values()].filter((l) => l.projectId === projectId).map((l) => l.assetId);
  }

  async list(q: ProjectQuery): Promise<ProjectList> {
    const text = q.query === undefined ? undefined : foldSearchWord(q.query);
    const names = q.tagNames ?? [];
    /** The members that carry every requested tag (all members without tags). */
    const matchingMembers = (projectId: string) =>
      this.memberIds(projectId).filter((id) => carriesTags(this.tags, this.files, id, names));
    const sorted = [...this.rows.values()]
      .filter((p) => p.deletedAt === null)
      .filter((p) => q.status === undefined || p.status === q.status)
      .filter((p) => text === undefined || [p.name, p.description].some((t) => foldSearchWord(t).includes(text)))
      .filter((p) => names.length === 0 || matchingMembers(p.id).length > 0)
      .sort(byNameThenId);
    const items = sorted.slice(q.offset, q.offset + q.limit).map((p) => {
      const members = this.memberIds(p.id);
      return {
        ...p,
        assetCount: members.length,
        imageCount: members.flatMap((id) => completeFilesOf(this.files, id)).filter((f) => f.kind === 'image').length,
        ...(names.length > 0 && { matchedTags: matchedTagsOver(this.tags, this.files, matchingMembers(p.id), names) }),
      };
    });
    return { items, total: sorted.length };
  }
}

const startsWithToken = (tokens: string[], word: string) => tokens.some((t) => t.startsWith(word));

/** All words of a text, without the 16-word cap of a search query. */
const allWords = textWords;

/** 1 when every query word is a prefix of some name word, else 0 (the fake's two-bucket ranking). */
const nameMatches = (a: Asset, words: string[]) => {
  if (words.length === 0) return 0;
  const tokens = allWords(a.name).map(foldSearchWord);
  return words.every((w) => startsWithToken(tokens, w)) ? 1 : 0;
};

class InMemoryAssets implements AssetRepository {
  readonly rows = new Map<string, Asset>();

  constructor(
    private readonly links: AssignmentRows,
    private readonly files: InMemoryFiles,
    private readonly workflows: InMemoryAssetWorkflows,
    private readonly covers: CoverChoices,
    private readonly tags: InMemoryTags,
    private readonly sources: InMemoryAssetSources,
    private readonly projects: InMemoryProjects,
  ) {}

  coverOf(assetId: string): AssetCover {
    const chosen = this.covers.get(assetId);
    if (chosen !== undefined) return { coverFileId: chosen, coverIsChosen: true };
    const files = [...this.files.records.values()].filter((f) => f.assetId === assetId);
    return { coverFileId: automaticCover(files), coverIsChosen: false };
  }

  async getCover(assetId: string): Promise<AssetCover | null> {
    return this.rows.has(assetId) ? this.coverOf(assetId) : null;
  }

  async getDetail(assetId: string): Promise<AssetDetail | null> {
    const row = this.rows.get(assetId);
    if (!row) return null;
    return {
      ...row,
      ...this.coverOf(assetId),
      tags: await this.tags.listForAsset(assetId),
      sources: await this.sources.listByAsset(assetId),
    };
  }

  /** Set by the database: whether an open file move targets the asset. */
  hasMoveTo: (assetId: string) => boolean = () => false;
  /** Set by the database: deletes the rows outside this class that go with a purged asset (relations). */
  onPurge: (assetId: string) => void = () => {};
  /** Set by the database: moves the rows outside this class from the source to the target (relations, jobs). */
  onMerge: (sourceId: string, targetId: string) => void = () => {};

  /** True when the asset exists and is in the trash. */
  isTrashed(id: string): boolean {
    return (this.rows.get(id)?.deletedAt ?? null) !== null;
  }

  async trash(id: string, deletedAt: string): Promise<boolean> {
    const row = this.rows.get(id);
    if (row === undefined || row.deletedAt !== null) return false;
    this.rows.set(id, { ...row, deletedAt });
    return true;
  }

  async restore(id: string, updatedAt: string): Promise<Asset | null> {
    const row = this.rows.get(id);
    if (row === undefined || row.deletedAt === null) return null;
    const next = { ...row, deletedAt: null, updatedAt };
    this.rows.set(id, next);
    return next;
  }

  /** Why the asset cannot lose its rows now; null when nothing holds it. */
  private holdOf(id: string): 'has_files' | 'open_move' | null {
    if ([...this.files.records.values()].some((f) => f.assetId === id)) return 'has_files';
    return this.hasMoveTo(id) ? 'open_move' : null;
  }

  async purge(id: string): Promise<'purged' | 'missing' | 'not_trashed' | 'has_files' | 'open_move'> {
    const row = this.rows.get(id);
    if (row === undefined) return 'missing';
    if (row.deletedAt === null) return 'not_trashed';
    const hold = this.holdOf(id);
    if (hold !== null) return hold;
    this.dropOwned(id);
    for (const [fileId, file] of this.files.records) {
      if (file.trashedAssetId === id)
        this.files.records.set(fileId, { ...file, trashedAssetId: null, trashedRole: null });
    }
    this.onPurge(id);
    this.rows.delete(id);
    return 'purged';
  }

  /** Deletes the asset's tag links, sources, assignments, workflow and chosen cover. */
  private dropOwned(id: string): void {
    const tags = this.tags.assetAssignments;
    tags.splice(0, tags.length, ...tags.filter((t) => t.assetId !== id));
    for (const [sourceId, source] of this.sources.rows) if (source.assetId === id) this.sources.rows.delete(sourceId);
    for (const [key, link] of this.links) if (link.assetId === id) this.links.delete(key);
    void this.workflows.remove(id);
    this.covers.delete(id);
  }

  async listTrashed(page: { offset: number; limit: number }): Promise<TrashedAssetList> {
    const trashed = [...this.rows.values()]
      .filter((a) => a.deletedAt !== null)
      .sort((a, b) => desc(a.deletedAt!, b.deletedAt!) || desc(a.id, b.id));
    const items = trashed.slice(page.offset, page.offset + page.limit).map((a) => ({
      id: a.id,
      name: a.name,
      typeId: a.typeId,
      deletedAt: a.deletedAt!,
      fileCount: [...this.files.records.values()].filter((f) => f.assetId === a.id).length,
      coverFileId: this.coverOf(a.id).coverFileId,
    }));
    return { items, total: trashed.length };
  }

  async getTrashed(id: string): Promise<TrashedAsset | null> {
    const all = await this.listTrashed({ offset: 0, limit: Number.MAX_SAFE_INTEGER });
    return all.items.find((a) => a.id === id) ?? null;
  }

  async listTrashedIds(): Promise<string[]> {
    return (await this.listTrashed({ offset: 0, limit: Number.MAX_SAFE_INTEGER })).items.map((a) => a.id);
  }

  async countTrashed(): Promise<number> {
    return [...this.rows.values()].filter((a) => a.deletedAt !== null).length;
  }

  async findByName(name: string, limit: number, excludeId?: string): Promise<{ id: string; name: string }[]> {
    const wanted = foldSearchWord(name.trim());
    return [...this.rows.values()]
      .filter((a) => a.deletedAt === null && a.id !== excludeId && foldSearchWord(a.name) === wanted)
      .sort(byNameThenId)
      .slice(0, limit)
      .map((a) => ({ id: a.id, name: a.name }));
  }

  /**
   * The merge transaction, simplified: tags are united, relations and waiting downloads re-pointed and file trash
   * entries rewritten, but the source's sources, project assignments and workflow are dropped instead of united.
   * The union rules live in SQL and are pinned against the real repositories in
   * `packages/persistence/test/asset-merge.test.ts` and `apps/desktop/test/asset-trash-acceptance.test.ts`.
   */
  async merge(input: {
    sourceId: string;
    targetId: string;
    now: string;
  }): Promise<'merged' | 'missing' | 'has_files' | 'open_move'> {
    const source = this.rows.get(input.sourceId);
    const target = this.rows.get(input.targetId);
    if (source === undefined || target === undefined || input.sourceId === input.targetId) return 'missing';
    if (source.deletedAt !== null || target.deletedAt !== null) return 'missing';
    const hold = this.holdOf(input.sourceId);
    if (hold !== null) return hold;
    this.moveTags(input.sourceId, input.targetId);
    for (const [fileId, file] of this.files.records) {
      if (file.trashedAssetId === input.sourceId)
        this.files.records.set(fileId, { ...file, trashedAssetId: input.targetId });
    }
    this.onMerge(input.sourceId, input.targetId);
    this.dropOwned(input.sourceId);
    this.rows.delete(input.sourceId);
    this.rows.set(input.targetId, { ...target, updatedAt: input.now });
    return 'merged';
  }

  /** Unites the source's tag links into the target's; the fake keeps the target's link where both carry a tag. */
  private moveTags(sourceId: string, targetId: string): void {
    for (const link of this.tags.assetAssignments.filter((t) => t.assetId === sourceId)) {
      const kept = this.tags.assetAssignments.some((t) => t.assetId === targetId && t.name === link.name);
      if (!kept) this.tags.assetAssignments.push({ ...link, assetId: targetId });
    }
  }

  /** Like the guarded UPDATE: a chosen file must be a complete, live file with a thumbnail of this asset. */
  async setCover(assetId: string, fileId: string | null, updatedAt: string): Promise<boolean> {
    const row = this.rows.get(assetId);
    if (!row) return false;
    if (fileId === null) this.covers.delete(assetId);
    else {
      const file = this.files.records.get(fileId);
      const usable =
        file !== undefined &&
        file.assetId === assetId &&
        file.status === 'complete' &&
        file.deletedAt === null &&
        hasThumbnail(file.mimeType);
      if (!usable) return false;
      this.covers.set(assetId, fileId);
    }
    this.rows.set(assetId, { ...row, updatedAt });
    return true;
  }

  async insert(asset: Asset): Promise<void> {
    this.rows.set(asset.id, asset);
  }

  /** Like the one transaction: the asset row goes again when the workflow cannot be inserted. */
  async insertWithWorkflow(asset: Asset, workflow: NewAssetWorkflow): Promise<void> {
    if (this.rows.has(asset.id)) throw new Error(`UNIQUE constraint failed: asset.id (${asset.id})`);
    this.rows.set(asset.id, asset);
    try {
      await this.workflows.insert(workflow.workflow, workflow.steps);
    } catch (error) {
      this.rows.delete(asset.id);
      throw error;
    }
  }

  async get(id: string): Promise<Asset | null> {
    return this.rows.get(id) ?? null;
  }

  async update(
    id: string,
    patch: Partial<Pick<Asset, 'name' | 'typeId' | 'status'>> & { updatedAt: string },
  ): Promise<Asset | null> {
    const row = this.rows.get(id);
    if (!row) return null;
    const next = { ...row, ...definedOnly(patch) };
    this.rows.set(id, next);
    return next;
  }

  private completeFiles(assetId: string): FileRecord[] {
    return completeFilesOf(this.files, assetId);
  }

  /** Folded word tokens per searchable field: name, tags and complete file names. */
  private searchFields(a: Asset): string[][] {
    const files = this.completeFiles(a.id);
    const fileIds = new Set(files.map((f) => f.id));
    const texts = [
      a.name,
      ...this.tags.assetAssignments.filter((t) => t.assetId === a.id).map((t) => t.name),
      ...this.tags.fileAssignments.filter((t) => fileIds.has(t.fileId)).map((t) => t.name),
      ...files.map((f) => f.originalName),
    ];
    return texts.map((t) => allWords(t).map(foldSearchWord));
  }

  async list(q: AssetQuery): Promise<AssetList> {
    const words = (q.query === undefined ? [] : searchWords(q.query)).map(foldSearchWord);
    const matching = [...this.rows.values()]
      .filter((a) => a.deletedAt === null)
      .filter((a) => q.typeId === undefined || a.typeId === q.typeId)
      .filter((a) => q.status === undefined || a.status === q.status)
      .filter(
        (a) =>
          q.projectId === undefined ||
          (this.links.has(assignmentKey({ projectId: q.projectId, assetId: a.id })) &&
            this.projects.rows.get(q.projectId)?.deletedAt === null),
      )
      .filter((a) => carriesTags(this.tags, this.files, a.id, q.tagNames ?? []))
      .filter((a) => q.fileRole === undefined || this.completeFiles(a.id).some((f) => f.role === q.fileRole))
      .filter((a) => q.fileKind === undefined || this.completeFiles(a.id).some((f) => f.kind === q.fileKind))
      .filter((a) => words.every((w) => this.searchFields(a).some((tokens) => startsWithToken(tokens, w))))
      .sort((a, b) => nameMatches(b, words) - nameMatches(a, words) || byNameThenId(a, b));
    const items = matching.slice(q.offset, q.offset + q.limit).map((a) => {
      const coverFileId = this.coverOf(a.id).coverFileId;
      return {
        ...a,
        projectCount: [...this.links.values()].filter(
          (l) => l.assetId === a.id && this.projects.rows.get(l.projectId)?.deletedAt === null,
        ).length,
        fileCount: [...this.files.records.values()].filter((f) => f.assetId === a.id).length,
        workflowProgress: this.workflows.progressOfAsset(a.id),
        coverFileId,
        tags: this.tags.forAsset(a.id),
        coverTags: coverFileId === null ? [] : this.tags.forFile(coverFileId),
        ...(q.tagNames !== undefined &&
          q.tagNames.length > 0 && { matchedTags: matchedTagsOver(this.tags, this.files, [a.id], q.tagNames) }),
      };
    });
    return { items, total: matching.length };
  }
}

class InMemoryProjectAssets implements ProjectAssetRepository {
  constructor(
    private readonly links: AssignmentRows,
    private readonly projects: InMemoryProjects,
    private readonly assets: InMemoryAssets,
  ) {}

  async insert(a: ProjectAssignment): Promise<boolean> {
    if (this.links.has(assignmentKey(a))) return false;
    this.links.set(assignmentKey(a), a);
    return true;
  }

  async get(key: AssignmentKey): Promise<ProjectAssignment | null> {
    return this.links.get(assignmentKey(key)) ?? null;
  }

  async update(
    key: AssignmentKey,
    patch: Partial<Pick<ProjectAssignment, 'priority' | 'intendedUse' | 'approvalStatus' | 'notes'>> & {
      updatedAt: string;
    },
  ): Promise<ProjectAssignment | null> {
    const row = this.links.get(assignmentKey(key));
    if (!row) return null;
    const next = { ...row, ...definedOnly(patch) };
    this.links.set(assignmentKey(key), next);
    return next;
  }

  async remove(key: AssignmentKey): Promise<boolean> {
    return this.links.delete(assignmentKey(key));
  }

  async listByAsset(assetId: string): Promise<AssetAssignment[]> {
    return [...this.links.values()]
      .filter((l) => l.assetId === assetId)
      .map((l) => ({ ...l, project: this.projects.rows.get(l.projectId)! }))
      .filter((l) => l.project.deletedAt === null)
      .sort((a, b) => byNameThenId(a.project, b.project));
  }

  async listByProject(projectId: string, q: Page): Promise<ProjectMemberList> {
    const members = [...this.links.values()]
      .filter((l) => l.projectId === projectId)
      .map((l) => ({
        ...l,
        asset: this.assets.rows.get(l.assetId)!,
        coverFileId: this.assets.coverOf(l.assetId).coverFileId,
      }))
      .sort((a, b) => byNameThenId(a.asset, b.asset));
    return { items: members.slice(q.offset, q.offset + q.limit), total: members.length };
  }
}

class InMemoryRelations implements AssetRelationRepository {
  readonly rows: AssetRelation[] = [];

  constructor(private readonly assets: InMemoryAssets) {}

  private find(k: RelationKey): number {
    return this.rows.findIndex(
      (r) => r.fromAssetId === k.fromAssetId && r.toAssetId === k.toAssetId && r.kind === k.kind,
    );
  }

  async insert(r: AssetRelation): Promise<boolean> {
    if (this.find(r) >= 0) return false;
    this.rows.push(r);
    return true;
  }

  async remove(key: RelationKey): Promise<boolean> {
    const idx = this.find(key);
    if (idx < 0) return false;
    this.rows.splice(idx, 1);
    return true;
  }

  async listForAsset(assetId: string): Promise<AssetRelationView[]> {
    const view = (r: AssetRelation, direction: 'outgoing' | 'incoming', otherId: string): AssetRelationView => ({
      ...r,
      direction,
      other: this.assets.rows.get(otherId)!,
    });
    const order = (a: AssetRelationView, b: AssetRelationView) =>
      (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0) || byNameThenId(a.other, b.other);
    const outgoing = this.rows.filter((r) => r.fromAssetId === assetId).map((r) => view(r, 'outgoing', r.toAssetId));
    const incoming = this.rows.filter((r) => r.toAssetId === assetId).map((r) => view(r, 'incoming', r.fromAssetId));
    return [...outgoing.sort(order), ...incoming.sort(order)];
  }
}

/** Source URLs by id; enforces one URL per asset like the unique index of the database. */
class InMemoryAssetSources implements AssetSourceRepository {
  readonly rows = new Map<string, AssetSource & { assetId: string }>();

  async listByAsset(assetId: string): Promise<AssetSource[]> {
    return [...this.rows.values()]
      .filter((r) => r.assetId === assetId)
      .sort((a, b) =>
        a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
      )
      .map(({ id, url, createdAt }) => ({ id, url, createdAt }));
  }

  async get(id: string): Promise<(AssetSource & { assetId: string }) | null> {
    const row = this.rows.get(id);
    return row === undefined ? null : { ...row };
  }

  async countByAsset(assetId: string): Promise<number> {
    return [...this.rows.values()].filter((r) => r.assetId === assetId).length;
  }

  async insert(row: { id: string; assetId: string; url: string; createdAt: string }): Promise<boolean> {
    if ([...this.rows.values()].some((r) => r.assetId === row.assetId && r.url === row.url)) return false;
    this.rows.set(row.id, { ...row });
    this.touch(row.assetId, row.createdAt);
    return true;
  }

  async remove(id: string, updatedAt: string): Promise<boolean> {
    const row = this.rows.get(id);
    if (row === undefined) return false;
    this.rows.delete(id);
    this.touch(row.assetId, updatedAt);
    return true;
  }

  /** Set by the database: moves an asset's `updatedAt`, as the repository's transaction does. */
  touch: (assetId: string, updatedAt: string) => void = () => {};
}

/** Origins by id; one URL per file and at most MAX_FILE_ORIGINS, like the database. Rows go with their file. */
class InMemoryFileOrigins implements FileOriginRepository {
  readonly rows = new Map<string, FileOrigin & { fileId: string }>();
  /** Set by the database: the file records, for the status of the file carrying an origin. */
  records: Map<string, FileRecord> = new Map();
  assetName: (id: string) => string | null = () => null;

  removeOfFile(fileId: string): void {
    for (const [id, row] of this.rows) if (row.fileId === fileId) this.rows.delete(id);
  }

  private ofFile(fileId: string): (FileOrigin & { fileId: string })[] {
    return [...this.rows.values()].filter((r) => r.fileId === fileId);
  }

  /** Complete files (trash included) carrying the URL, oldest import first, then id. */
  private completeFilesWith(url: string): FileRecord[] {
    return [...this.rows.values()]
      .filter((o) => o.url === url)
      .map((o) => this.records.get(o.fileId))
      .filter((f): f is FileRecord => f !== undefined && f.status === 'complete')
      .sort((a, b) =>
        a.importedAt < b.importedAt ? -1 : a.importedAt > b.importedAt ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
      );
  }

  async listByFile(fileId: string): Promise<FileOrigin[]> {
    return this.ofFile(fileId)
      .sort((a, b) =>
        a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
      )
      .map(({ id, url, createdAt }) => ({ id, url, createdAt }));
  }

  async get(id: string): Promise<(FileOrigin & { fileId: string }) | null> {
    const row = this.rows.get(id);
    return row === undefined ? null : { ...row };
  }

  async findCompleteFileByUrl(url: string): Promise<string | null> {
    return this.completeFilesWith(url)[0]?.id ?? null;
  }

  async knownUrls(urls: readonly string[]): Promise<Set<string>> {
    return new Set(urls.filter((url) => this.completeFilesWith(url).length > 0));
  }

  async locationsForUrls(urls: readonly string[]): Promise<Map<string, FileOriginLocation>> {
    const result = new Map<string, FileOriginLocation>();
    for (const url of urls) {
      const file = this.completeFilesWith(url)[0];
      if (file !== undefined)
        result.set(url, {
          fileId: file.id,
          assetId: file.assetId,
          assetName: file.assetId === null ? null : this.assetName(file.assetId),
          trashed: file.deletedAt !== null,
        });
    }
    return result;
  }

  async insert(row: { id: string; fileId: string; url: string; createdAt: string }): Promise<boolean> {
    if (!this.records.has(row.fileId)) throw new NotFoundError(`File ${row.fileId} does not exist`);
    const existing = this.ofFile(row.fileId);
    if (existing.length >= MAX_FILE_ORIGINS || existing.some((r) => r.url === row.url)) return false;
    if (this.rows.has(row.id)) throw new Error('UNIQUE constraint failed: file_origin.id');
    this.rows.set(row.id, { ...row });
    return true;
  }
}

export class InMemoryDatabase implements WorkspaceDatabase {
  readonly meta = new InMemoryMeta();
  readonly storages = new InMemoryStorages();
  private readonly covers = new CoverChoices();
  readonly tags = new InMemoryTags();
  readonly assetSources = new InMemoryAssetSources();
  private readonly proposals = new ProposalRows();
  readonly fileOrigins = new InMemoryFileOrigins();
  readonly files = new InMemoryFiles(this.covers, this.tags, this.proposals, this.fileOrigins);
  readonly fileMoves = new InMemoryFileMoves(this.files);
  readonly assetTypes = new InMemoryAssetTypes();
  private readonly links = new AssignmentRows();
  readonly projects = new InMemoryProjects(
    this.links,
    this.files,
    this.tags,
    (assetId) => !this.assets.isTrashed(assetId),
  );
  readonly workflowTemplates = new InMemoryWorkflowTemplates();
  readonly assetWorkflows = new InMemoryAssetWorkflows(this.workflowTemplates);
  readonly assets = new InMemoryAssets(
    this.links,
    this.files,
    this.assetWorkflows,
    this.covers,
    this.tags,
    this.assetSources,
    this.projects,
  );
  readonly projectAssets = new InMemoryProjectAssets(this.links, this.projects, this.assets);
  readonly relations = new InMemoryRelations(this.assets);
  readonly jobs = new InMemoryJobRepository(
    (fileId) => this.files.records.get(fileId)?.originalName ?? null,
    (fileId) => {
      const rec = this.files.records.get(fileId);
      if (rec === undefined) return 'unknown';
      return rec.deletedAt === null && !this.files.inTrashedAsset(rec) ? 'live' : 'trashed';
    },
    (assetId) => this.assets.isTrashed(assetId),
  );
  readonly analyses = new InMemoryAnalyses(this.files, this.tags, this.proposals);
  readonly siteCrawls = new InMemorySiteCrawlRepository(this.jobs);
  readonly analysisTargets = new InMemoryAnalysisTargets(this.files, this.assets, this.analyses, this.jobs);
  readonly captions = new InMemoryCaptions();
  readonly captionTargets = new InMemoryCaptionTargets();
  readonly prompts = new InMemoryPromptRepository(this.tags);
  readonly duplicates: import('../src/ports/duplicate-repository.js').DuplicateRepository = {
    prepare: async () => 0,
    pending: async () => [],
    put: async () => {},
    stats: async () => ({ total: 0, indexed: 0, pending: 0, unavailable: 0, paused: false, revision: 0 }),
    setPaused: async () => {},
    retryUnavailable: async () => {},
    reset: async () => {},
    ignore: async () => {},
    search: async () => ({ items: [], total: 0 }),
    group: async () => ({ items: [], total: 0, reference: null }),
    dispose: async () => {},
  };
  readonly trainingSets = new InMemoryTrainingSets({
    records: this.files.records,
    captionedIds: () => new Set(this.captions.captions.keys()),
  });
  readonly fileSets = new InMemoryFileSets(this.files.records);
  readonly generations = new InMemoryGenerationRepository(
    this.jobs,
    (fileId) => {
      const rec = this.files.records.get(fileId);
      return rec === undefined ? 'unknown' : rec.deletedAt === null ? 'live' : 'trashed';
    },
    (versionId) => this.prompts.promptOfVersion(versionId),
  );
  closed = false;

  constructor() {
    this.tags.files = this.files;
    this.tags.proposals = this.proposals;
    this.fileOrigins.records = this.files.records;
    this.fileOrigins.assetName = (id) => this.assets.rows.get(id)?.name ?? null;
    this.files.assetName = (assetId) => this.assets.rows.get(assetId)?.name ?? null;
    this.assetWorkflows.assetExists = (assetId) => this.assets.rows.has(assetId);
    this.assetSources.touch = (assetId, updatedAt) => {
      const row = this.assets.rows.get(assetId);
      if (row !== undefined) this.assets.rows.set(assetId, { ...row, updatedAt });
    };
    this.files.hasMove = (fileId) => this.fileMoves.rows.has(fileId);
    this.files.assetDeleted = (assetId) => this.assets.isTrashed(assetId);
    this.assets.hasMoveTo = (assetId) => [...this.fileMoves.rows.values()].some((m) => m.targetAssetId === assetId);
    this.assets.onPurge = (assetId) => {
      const rows = this.relations.rows;
      rows.splice(0, rows.length, ...rows.filter((r) => r.fromAssetId !== assetId && r.toAssetId !== assetId));
    };
    this.assets.onMerge = (sourceId, targetId) => {
      for (const job of this.jobs.rows) {
        if (job.type === FILE_DOWNLOAD_JOB && downloadTargetOf(job.payload) === sourceId) {
          const payload = job.payload as { target: { assetId: string } };
          job.payload = { ...payload, target: { ...payload.target, assetId: targetId } };
        }
      }
      for (const relation of this.relations.rows) {
        if (relation.fromAssetId === sourceId) relation.fromAssetId = targetId;
        if (relation.toAssetId === sourceId) relation.toAssetId = targetId;
      }
      const rows = this.relations.rows;
      rows.splice(0, rows.length, ...rows.filter((r) => r.fromAssetId !== r.toAssetId));
    };
    this.files.hasRunningGeneration = (fileId) =>
      this.jobs.rows.some((j) => j.fileId === fileId && j.type === IMAGE_GENERATE_JOB && j.status === 'running');
    // The purge transaction: tags, analysis, proposal, caption, caption proposal and jobs of the file go with it.
    this.files.onPurge = (fileId) => {
      const tags = this.tags.fileAssignments;
      tags.splice(0, tags.length, ...tags.filter((a) => a.fileId !== fileId));
      this.analyses.rows.delete(fileId);
      this.proposals.delete(fileId);
      this.captions.purge(fileId);
      const jobs = this.jobs.rows;
      jobs.splice(0, jobs.length, ...jobs.filter((j) => j.fileId !== fileId));
      // `asset.cover_file_id` is `set null` in SQLite.
      for (const [assetId, coverId] of this.covers) if (coverId === fileId) this.covers.delete(assetId);
    };
  }

  /** How often `ensureDerivedData` ran. */
  derivedDataCalls = 0;

  /** Recomputes every file's kind from its original name; the fake has no search index to rebuild. */
  async ensureDerivedData(): Promise<void> {
    this.derivedDataCalls++;
    for (const [id, rec] of this.files.records) {
      const kind = fileKind(rec.originalName);
      if (kind !== rec.kind) this.files.records.set(id, { ...rec, kind });
    }
  }

  /** What `changeCount` answers; tests raise it to stand for writes. */
  changes = 0;
  /** While set, `snapshot` throws it. */
  snapshotFailure: Error | null = null;
  /** How often `snapshot` ran. */
  snapshotCalls = 0;
  /** While set, every `snapshot` waits for it after it started; an aborted one then still resolves. */
  snapshotDelay: Promise<void> | null = null;
  /** Tests record events in order here (`snapshot settled`, `close`). */
  events: string[] = [];
  /** Answers the snapshots; shared with the fake host's backups so discards are counted there. */
  snapshotFake = new FakeWorkspaceBackups();

  changeCount(): number {
    return this.changes;
  }

  /** A snapshot of the workspace row with the current change count; needs the row. */
  async snapshot(options: { signal: AbortSignal }): Promise<DatabaseSnapshot> {
    this.snapshotCalls++;
    if (this.snapshotFailure !== null) throw this.snapshotFailure;
    const meta = this.meta.current;
    if (meta === null || options.signal.aborted) throw new BackupError('backup_failed');
    if (this.snapshotDelay !== null) await this.snapshotDelay;
    const facts = { workspaceId: meta.id, lineageId: meta.lineageId, formatVersion: meta.formatVersion };
    const snapshot = this.snapshotFake.snapshotOf(
      { ...facts, appliedMigrations: 0, newerThanApp: false },
      this.changes,
    );
    this.events.push('snapshot settled');
    const discard = snapshot.discard;
    snapshot.discard = async () => {
      this.events.push('snapshot discarded');
      await discard();
    };
    return snapshot;
  }

  async close(): Promise<void> {
    this.events.push('close');
    this.closed = true;
  }
}

export class InMemoryRegistry implements WorkspaceRegistry {
  private readonly entries = new Map<string, WorkspaceSummary>();

  async list(): Promise<WorkspaceSummary[]> {
    return [...this.entries.values()];
  }

  async get(id: string): Promise<WorkspaceSummary | null> {
    return this.entries.get(id) ?? null;
  }

  async upsert(entry: WorkspaceSummary): Promise<void> {
    this.entries.set(entry.id, entry);
  }

  async remove(id: string): Promise<void> {
    this.entries.delete(id);
  }
}

/** Maps absolute source paths to file contents. */
export class FakeSourceFiles extends Map<string, Buffer> implements SourceFiles {
  /** Paths that exist but cannot be read (e.g. directories). */
  readonly unreadable = new Set<string>();
  /** Every path `open` was called with. */
  readonly opened: string[] = [];
  /** Paths whose size `open` does not answer. */
  readonly unknownSize = new Set<string>();
  /** When set, a source streams in chunks of this many bytes instead of one chunk. */
  chunkSize: number | null = null;

  async open(absolutePath: string): Promise<{ name: string; stream: Readable; sizeBytes?: number }> {
    this.opened.push(absolutePath);
    const data = this.get(absolutePath);
    if (!data || this.unreadable.has(absolutePath)) throw new SourceNotReadableError();
    const name = absolutePath.split(/[\\/]/).pop() ?? absolutePath;
    const size = this.chunkSize;
    const chunks =
      size === null || data.length === 0
        ? [data]
        : Array.from({ length: Math.ceil(data.length / size) }, (_, i) => data.subarray(i * size, (i + 1) * size));
    const stream = Readable.from(chunks);
    return this.unknownSize.has(absolutePath) ? { name, stream } : { name, stream, sizeBytes: data.length };
  }
}

/** One entry of a fake archive; `declaredSize` defaults to the content's length. */
export interface FakeArchiveEntry {
  name: string;
  content?: Buffer | string;
  declaredSize?: number;
  isDirectory?: boolean;
  isSymlink?: boolean;
  isUnsupported?: boolean;
  /** `openEntry` rejects for this entry. */
  failOpen?: boolean;
  /** The entry's stream yields a part of the content, then errors. */
  failStream?: boolean;
}

/**
 * Maps absolute archive paths to `'not-zip'` or a list of entries; an unknown path is not
 * readable. Like the real reader, `open` rejects with `ArchiveTooLargeError` for more entries
 * than `maxEntries`, unless `ignoreMaxEntries` lets the caller's own count check show.
 */
export class FakeArchives extends Map<string, 'not-zip' | FakeArchiveEntry[]> implements ArchiveReader {
  /** Every `open` call. */
  readonly opened: { path: string; maxEntries: number }[] = [];
  /** When set, `open` does not enforce `maxEntries`. */
  ignoreMaxEntries = false;
  /** Every index `openEntry` was called with, across archives. */
  readonly openedEntries: number[] = [];
  closed = 0;

  async open(absolutePath: string, limits: { maxEntries: number }): Promise<OpenArchive> {
    this.opened.push({ path: absolutePath, maxEntries: limits.maxEntries });
    const archive = this.get(absolutePath);
    if (archive === undefined) throw new SourceNotReadableError();
    if (archive === 'not-zip') throw new ArchiveNotReadableError();
    if (!this.ignoreMaxEntries && archive.length > limits.maxEntries) throw new ArchiveTooLargeError();
    const bytes = (e: FakeArchiveEntry) => Buffer.from(e.content ?? '');
    return {
      entries: archive.map((e) => ({
        name: e.name,
        uncompressedSize: e.declaredSize ?? bytes(e).length,
        isDirectory: e.isDirectory ?? false,
        isSymlink: e.isSymlink ?? false,
        isUnsupported: e.isUnsupported ?? false,
      })),
      openEntry: async (index) => {
        this.openedEntries.push(index);
        const entry = archive[index]!;
        if (entry.failOpen) throw new Error(`EIO: i/o error, read '${absolutePath}'`);
        const data = bytes(entry);
        if (!entry.failStream) return Readable.from([data]);
        return Readable.from(
          (async function* () {
            yield data.subarray(0, 1);
            throw new Error(`invalid stored block lengths in ${entry.name}`);
          })(),
        );
      },
      close: async () => {
        this.closed += 1;
      },
    };
  }
}

/** Records its calls; `result` is returned, or `failure` is thrown when set. */
export class FakeImageProbe implements ImageProbe {
  readonly calls: string[] = [];
  result: { width: number; height: number } | null = { width: 640, height: 480 };
  failure: Error | null = null;

  async measure(absolutePath: string): Promise<{ width: number; height: number } | null> {
    this.calls.push(absolutePath);
    if (this.failure) throw this.failure;
    return this.result;
  }
}

/** Records its calls; `result` (null by default) is returned, or `failure` is thrown when set. */
export class FakeVideoProbe implements VideoProbe {
  readonly calls: { absolutePath: string; format: VideoFormat }[] = [];
  result: VideoInfo | null = null;
  failure: Error | null = null;
  /** While set, every measurement waits for it before answering. */
  gate: Promise<void> | null = null;

  async measure(absolutePath: string, format: VideoFormat): Promise<VideoInfo | null> {
    this.calls.push({ absolutePath, format });
    if (this.gate) await this.gate;
    if (this.failure) throw this.failure;
    return this.result;
  }
}

/** Answers `jpeg` from `script` (one entry per call, the last entry repeating); records every path. */
export class FakeModelImageSource implements ModelImageSource {
  readonly calls: string[] = [];
  /** Per call: bytes or null to return, an error to throw, or a function of the path. */
  script: (Uint8Array | null | Error | ((absolutePath: string) => Uint8Array | null))[] = [
    new Uint8Array([0xff, 0xd8, 0xff]),
  ];

  /** The signal of every call, in call order. */
  readonly signals: (AbortSignal | undefined)[] = [];

  async jpeg(absolutePath: string, signal?: AbortSignal): Promise<Uint8Array | null> {
    this.signals.push(signal);
    const call = this.calls.push(absolutePath) - 1;
    const step = this.script[Math.min(call, this.script.length - 1)]!;
    if (step instanceof Error) throw step;
    return typeof step === 'function' ? step(absolutePath) : step;
  }
}

type DescribeRequest = { image: Uint8Array; prompt: string; model: string; signal: AbortSignal };
type VisionRequest = { image: Uint8Array; prompt: string; schema: unknown; model: string; signal: AbortSignal };

/** Resolves with `answer`, or with what `respond` returns when set; records every request. */
export class FakeVisionProvider implements VisionProvider {
  readonly calls: Omit<VisionRequest, 'signal'>[] = [];
  answer: unknown = { tags: ['Red Car', 'metal', 'front view', 'photorealistic'] };
  respond: ((r: VisionRequest) => Promise<unknown>) | null = null;

  async analyzeImage(r: VisionRequest): Promise<unknown> {
    this.calls.push({ image: r.image, prompt: r.prompt, schema: r.schema, model: r.model });
    return this.respond === null ? this.answer : this.respond(r);
  }

  /** Every `describeImage` request. */
  readonly describeCalls: Omit<DescribeRequest, 'signal'>[] = [];
  description = '  A red sports car seen from the front.  ';
  describe: ((r: DescribeRequest) => Promise<string>) | null = null;

  async describeImage(r: DescribeRequest): Promise<string> {
    this.describeCalls.push({ image: r.image, prompt: r.prompt, model: r.model });
    return this.describe === null ? this.description : this.describe(r);
  }

  models: { name: string; vision: boolean | null }[] = [{ name: 'mock-vision', vision: true }];

  async listModels(_signal: AbortSignal): Promise<{ name: string; vision: boolean | null }[]> {
    return this.models.map((m) => ({ ...m }));
  }
}

/** Trashes files through `trashFiles` with a control that cancels nothing; throws the first item error. */
export async function trashForTest(s: WorkspaceSession, fileIds: readonly string[]): Promise<void> {
  const items = await trashFiles(
    s,
    {
      wake() {},
      async cancel() {},
      async cancelAll() {
        return 0;
      },
    },
    fileIds,
  );
  for (const item of items) if (item.error) throw item.error;
}

export function createFakeHost(): {
  host: WorkspaceHost;
  probe: FakeImageProbe;
  videoProbe: FakeVideoProbe;
  storages: Map<string, InMemoryStorage>;
  databases: Map<string, InMemoryDatabase>;
  sources: FakeSourceFiles;
  archives: FakeArchives;
  trash: { paths: string[]; failNext: boolean };
  backups: FakeWorkspaceBackups;
  /** Workspace ids whose local database `databaseExists` reports missing; empty by default. */
  missingDatabases: Set<string>;
} {
  const trash = { paths: [] as string[], failNext: false };
  const backups = new FakeWorkspaceBackups();
  const missingDatabases = new Set<string>();
  const storages = new Map<string, InMemoryStorage>();
  const databases = new Map<string, InMemoryDatabase>();
  const sources = new FakeSourceFiles();
  const archives = new FakeArchives();
  const probe = new FakeImageProbe();
  const videoProbe = new FakeVideoProbe();
  // An install makes the database exist; a revert puts a database that was missing before missing again.
  const missingBeforeInstall = new Set<string>();
  backups.onInstall = (workspaceId) => {
    if (missingDatabases.delete(workspaceId)) missingBeforeInstall.add(workspaceId);
  };
  backups.onRevert = (workspaceId) => {
    if (missingBeforeInstall.delete(workspaceId)) missingDatabases.add(workspaceId);
  };
  backups.onRecover = (workspaceId) => missingDatabases.delete(workspaceId);
  const host: WorkspaceHost = {
    registry: new InMemoryRegistry(),
    sources,
    archives,
    imageProbe: probe,
    videoProbe,
    createStorage(rootPath) {
      let storage = storages.get(rootPath);
      if (!storage) {
        storage = new InMemoryStorage();
        storages.set(rootPath, storage);
      }
      return storage;
    },
    async openDatabase(workspaceId) {
      let db = databases.get(workspaceId);
      if (!db) {
        db = new InMemoryDatabase();
        db.snapshotFake = backups;
        databases.set(workspaceId, db);
      }
      db.closed = false;
      missingDatabases.delete(workspaceId);
      return db;
    },
    async deleteDatabase(workspaceId) {
      databases.delete(workspaceId);
      missingDatabases.add(workspaceId);
    },
    async databaseExists(workspaceId) {
      return !missingDatabases.has(workspaceId);
    },
    backups,
    async moveToTrash(rootPath) {
      if (trash.failNext) {
        trash.failNext = false;
        throw new Error(`EBUSY: resource busy, rmdir '${rootPath}'`);
      }
      storages.delete(rootPath);
      trash.paths.push(rootPath);
    },
    newId: () => crypto.randomUUID(),
    now: () => new Date(),
  };
  return { host, probe, videoProbe, storages, databases, sources, archives, trash, backups, missingDatabases };
}

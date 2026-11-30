import {
  BACKUP_QUIT_DEADLINE_MS,
  type BackupAttempt,
  type BackupState,
  type FileList,
  type FileRecord,
  type FileTarget,
  type ImportProgress,
  type ImportResult,
  RESTORE_OPEN_MESSAGE,
  type WorkspaceManifest,
  type WorkspaceSummary,
} from '@assetforge/contracts';
import {
  closedDatabaseFacts,
  listWorkspaceBackups,
  liveLineageOf,
  resolveBackupTarget,
  type LocalDatabaseFacts,
} from './backup-listing.js';
import { backupFolderStatus, deleteOtherLineageBackup } from './backup-status.js';
import type { BackupFolderStatus, ListedBackup } from './backup-types.js';
import { DirectoryNotEmptyError, InvalidOperationError, NoWorkspaceOpenError, TrashFailedError } from './errors.js';
import { listFiles } from './file-list.js';
import { planMeasurement, probeMeasurement, storeMeasurement } from './measure-file.js';
import type { FileQuery } from './ports/file-repositories.js';
import type { BackupSource, StagedRestore } from './ports/workspace-backups.js';
import type { WorkspaceHost } from './ports/workspace-host.js';
import { SerialQueue } from './serial-queue.js';
import { WorkspaceBackupService } from './workspace-backup.js';
import type { WorkspaceSession } from './session.js';
import { importSources, newImportProgress, requireTargetAsset, type ImportSourcesOptions } from './workspace-import.js';
import type { Storage } from './ports/storage.js';
import { holdsWorkspace, isSameRoot, newManifest, readManifest, writeManifest } from './workspace-manifest.js';
import { commitQuietly, installStaged, revertQuietly, stageCheckedRestore } from './workspace-restore.js';
import { localDatabaseState } from './local-database.js';
import { openWorkspaceDatabase, rejectCopy, requireReachable, type OpenWorkspace } from './workspace-open.js';

/** What `listBackups` answers. */
export interface BackupListingOfWorkspace {
  /** The workspace the backups belong to. */
  workspaceId: string;
  /** Whether its local database file exists (after a restore a crash cut off was undone). */
  databaseExists: boolean;
  /** Its backups, newest first. */
  backups: ListedBackup[];
  /** Whether its backup place could not be listed. */
  unreachable: boolean;
}

/**
 * Lifecycle and mutating operations (`create`, `open`, `close`, `remove`, `importFiles`,
 * `exclusive`) run one at a time through a single queue, so a close never lands in the
 * middle of a write. Reads (`list`, `current`, `listFiles`, `read`) do not queue. Public
 * methods only enqueue; the work lives in private unqueued methods that call each other.
 */
export class WorkspaceManager {
  private open_: OpenWorkspace | null = null;
  private readonly queue = new SerialQueue();
  /** Pure reads may bypass mutations, but must release their session before its database closes. */
  private readonly activeReads = new Set<Promise<unknown>>();
  /** The regular and final backups. */
  private readonly backups: WorkspaceBackupService;
  /** The live progress of the running `importFiles`; set from the start of the work until it settles. */
  private importProgress_: ImportProgress | null = null;

  /**
   * @param host the host services the workspaces are built on
   */
  constructor(private readonly host: WorkspaceHost) {
    this.backups = new WorkspaceBackupService(host);
  }

  /**
   * The known workspaces. Does not queue.
   *
   * @returns the registry entries
   */
  list(): Promise<WorkspaceSummary[]> {
    return this.host.registry.list();
  }

  /**
   * The open workspace. Does not queue.
   *
   * @returns its registry entry; null when none is open
   */
  current(): WorkspaceSummary | null {
    return this.open_?.summary ?? null;
  }

  /**
   * Creates a workspace in an empty or missing folder and opens it.
   *
   * @param input the workspace name and the folder
   * @returns the opened workspace
   */
  create(input: { name: string; rootPath: string }): Promise<WorkspaceSummary> {
    return this.queue.run(() => this.doCreate(input));
  }

  /**
   * Opens the workspace in a folder; the open one is closed first.
   *
   * @param input the folder, and `startEmpty` to start with an empty database when the local one is missing
   * @returns the opened workspace
   */
  open(input: { rootPath: string; startEmpty?: boolean }): Promise<WorkspaceSummary> {
    return this.queue.run(() => this.doOpen(input));
  }

  /**
   * Closes the open workspace; no-op when none is open.
   *
   * @param options `backupDeadlineMs` bounds the final backup before the close
   * @returns resolves once it is closed
   */
  close(options?: { backupDeadlineMs?: number }): Promise<void> {
    const backupDeadlineMs = options?.backupDeadlineMs ?? BACKUP_QUIT_DEADLINE_MS;
    return this.queue.run(() => this.doClose({ backupDeadlineMs }));
  }

  /**
   * Forgets a workspace: its registry entry and its local database. With `trashFolder` the
   * workspace folder goes to the operating system's trash first, so a failure there leaves
   * everything untouched. A folder that no longer holds this workspace is never trashed.
   *
   * @param input the workspace id, whether its folder goes to the trash, and `skipFinalBackup` to remove it without
   *   the final backup
   * @returns whether the folder was trashed
   */
  remove(input: { id: string; trashFolder: boolean; skipFinalBackup?: boolean }): Promise<{ folderTrashed: boolean }> {
    return this.queue.run(() => this.doRemove(input));
  }

  /**
   * The backups a workspace can be restored from: the copies before pending migrations and the regular backups.
   *
   * The local database is looked at once earlier queued operations settled; the places are listed outside the queue.
   *
   * @param request the workspace by id or folder, and a further directory the user picked
   * @returns the id of the workspace, whether its local database exists, its backups, newest first, and whether the
   *   backup place could not be listed
   */
  listBackups(request: {
    workspace: { id: string } | { rootPath: string };
    extraDirectory: string | null;
  }): Promise<BackupListingOfWorkspace> {
    return this.listBackupsOf(request.workspace, request.extraDirectory);
  }

  /**
   * Replaces the local database of a closed workspace by a backup and opens it; another open workspace is closed
   * once the backup was copied and checked. A damaged, foreign or newer backup and an abort during the copy are
   * refused, leaving the database as it was and another open workspace open; an abort during that close still
   * refuses the install.
   *
   * @param request the workspace folder, the backup, and a signal that aborts the copy of the backup
   * @returns the opened workspace
   */
  restore(request: { rootPath: string; source: BackupSource; signal?: AbortSignal }): Promise<WorkspaceSummary> {
    return this.queue.run(() => this.doRestore(request));
  }

  /**
   * Makes a backup of the open workspace now.
   *
   * @returns the attempt
   */
  backupNow(): Promise<BackupAttempt> {
    return this.backups.backupNow();
  }

  /**
   * The backup state of the open workspace. Does not queue.
   *
   * @returns the state; `workspaceId` null when none is open
   */
  backupState(): BackupState {
    return this.backups.state();
  }

  /**
   * Tells the backups of the open workspace that its backup place changed, so whether the new place holds a backup
   * of its lineage is looked up again; no-op when none is open. Does not queue.
   */
  backupPlaceChanged(): void {
    this.backups.placeChanged();
  }

  /**
   * The state of the backup place of the open workspace. Does not queue.
   *
   * @returns the place, its backups and the last attempt
   */
  async backupStatus(): Promise<BackupFolderStatus> {
    const open = this.requireOpen();
    const liveLineage = await liveLineageOf(this.host, open.summary.id, open.database);
    return backupFolderStatus(this.host, open.summary, liveLineage, this.backups.state());
  }

  /**
   * Deletes one regular backup of another lineage from the backup place of the open workspace. Does not queue.
   *
   * @param source the backup
   * @returns resolves once it is gone
   * @throws InvalidOperationError when it is not a regular backup of another lineage in the place
   */
  async deleteBackup(source: BackupSource): Promise<void> {
    const open = this.requireOpen();
    const liveLineage = await liveLineageOf(this.host, open.summary.id, open.database);
    await deleteOtherLineageBackup(this.host, open.summary, liveLineage, source);
  }

  /**
   * Imports into the inbox, or with `target` into that asset (which must exist before anything is imported).
   * With `unpackArchives` every `.zip` source is unpacked into its entries instead of imported as a file.
   *
   * @param sourcePaths the absolute paths of the sources
   * @param target the asset and role to import into; null for the inbox
   * @param options whether archives are unpacked
   * @returns one result per source, or per archive entry for an unpacked archive
   */
  importFiles(
    sourcePaths: string[],
    target: FileTarget | null = null,
    options: ImportSourcesOptions = {},
  ): Promise<ImportResult[]> {
    return this.queue.run(() => this.doImportFiles(sourcePaths, target, options));
  }

  /**
   * The running import's progress. Does not queue.
   *
   * @returns a copy of it, or null when none runs
   */
  importProgress(): ImportProgress | null {
    return this.importProgress_ === null ? null : { ...this.importProgress_ };
  }

  /**
   * Marks the running import to stop after the item in progress; what is imported stays. Does not queue.
   *
   * @returns false when no import runs
   */
  cancelImport(): boolean {
    if (this.importProgress_ === null) return false;
    this.importProgress_.cancelling = true;
    return true;
  }

  /**
   * One page of files of the open workspace. Does not queue.
   *
   * @param query the filter and the page
   * @returns the page
   */
  listFiles(query: FileQuery): Promise<FileList> {
    return this.readStable((session) => listFiles(session, query));
  }

  /**
   * Measures a file like `measureFile`, but reads and probes outside the queue, so a slow probe never holds up
   * queued operations; only storing the result is queued. When the workspace that was read is no longer the open
   * one by then, nothing is written and the record as read is answered.
   *
   * @param fileId the file
   * @returns the file record, with the measured size when it was stored
   */
  async measureFile(fileId: string): Promise<FileRecord> {
    const session = this.session();
    const { file, target } = await planMeasurement(session, fileId);
    if (target === null) return file;
    const size = await probeMeasurement(session, target);
    if (size === null) return file;
    return this.queue.run(async () => {
      if (this.open_ === null || this.open_.database !== session.database) return file;
      return storeMeasurement(this.session(), target, size);
    });
  }

  /**
   * Runs `work` with the open workspace's session, without waiting for queued operations.
   *
   * @param work the use case
   * @returns what `work` resolves to
   */
  async read<T>(work: (session: WorkspaceSession) => Promise<T>): Promise<T> {
    return work(this.session());
  }

  /**
   * Reads without waiting for mutations and holds the captured database until the read settles.
   * The callback must only read; it must not enqueue exclusive work or a workspace lifecycle operation.
   * @param work pure reads of the captured session
   * @returns their result
   */
  async readStable<T>(work: (session: WorkspaceSession) => Promise<T>): Promise<T> {
    const session = this.session();
    const pending = Promise.resolve().then(() => work(session));
    this.activeReads.add(pending);
    try {
      return await pending;
    } finally {
      this.activeReads.delete(pending);
    }
  }

  /**
   * Runs `work` with the open workspace's session once every earlier queued operation has settled.
   *
   * @param work the use case
   * @returns what `work` resolves to
   */
  exclusive<T>(work: (session: WorkspaceSession) => Promise<T>): Promise<T> {
    return this.queue.run(() => work(this.session()));
  }

  /**
   * The session handed to use cases.
   *
   * @returns the session of the open workspace; throws `NoWorkspaceOpenError` when none is open
   */
  private session(): WorkspaceSession {
    const { summary, storage, storageId, database } = this.requireOpen();
    return {
      summary,
      storage,
      storageId,
      database,
      imageProbe: this.host.imageProbe,
      videoProbe: this.host.videoProbe,
      newId: () => this.host.newId(),
      now: () => this.host.now(),
      log: this.host.log,
    };
  }

  /**
   * Writes the layout and the manifest of a new workspace, then opens it.
   *
   * @param input the workspace name and the folder
   * @returns the opened workspace
   */
  private async doCreate(input: { name: string; rootPath: string }): Promise<WorkspaceSummary> {
    const storage = this.host.createStorage(input.rootPath);
    await requireReachable(storage);
    if (!(await storage.isEmptyOrMissing())) {
      throw new DirectoryNotEmptyError('Directory is not empty');
    }
    await storage.ensureLayout();
    await writeManifest(storage, newManifest(this.host, input.name));
    return this.doOpen({ rootPath: input.rootPath, startEmpty: true });
  }

  /**
   * Closes the open workspace, then opens the one in the folder.
   *
   * @param input the folder
   * @returns the opened workspace
   */
  private async doOpen(input: { rootPath: string; startEmpty?: boolean }): Promise<WorkspaceSummary> {
    await this.doClose({ backupDeadlineMs: BACKUP_QUIT_DEADLINE_MS });
    const storage = this.host.createStorage(input.rootPath);
    await requireReachable(storage);
    const manifest = await readManifest(storage);
    await rejectCopy(this.host, manifest.id, input.rootPath);
    return this.startOpen(storage, manifest, input.rootPath, { startEmpty: input.startEmpty === true });
  }

  /**
   * Opens the database of a checked workspace and starts its backups.
   *
   * @param storage the storage of the folder
   * @param manifest the checked manifest
   * @param rootPath the folder
   * @param options `startEmpty` for `openWorkspaceDatabase`; `hasSameLineageBackup` when it is known
   * @returns the opened workspace
   */
  private async startOpen(
    storage: Storage,
    manifest: WorkspaceManifest,
    rootPath: string,
    options: { startEmpty: boolean; hasSameLineageBackup?: boolean },
  ): Promise<WorkspaceSummary> {
    const open = await openWorkspaceDatabase(this.host, storage, manifest, rootPath, options);
    this.open_ = open;
    const { summary, database } = open;
    this.backups.startSession({ summary, database, hasSameLineageBackup: options.hasSameLineageBackup });
    return summary;
  }

  /**
   * Lists the backups of a workspace, open or not, without queueing.
   *
   * @param workspace the workspace by id or folder
   * @param extraDirectory a further directory the user picked
   * @returns the workspace id, its backups and whether its place could not be listed
   */
  private async listBackupsOf(
    workspace: { id: string } | { rootPath: string },
    extraDirectory: string | null,
  ): Promise<BackupListingOfWorkspace> {
    const target = await resolveBackupTarget(this.host, workspace);
    // The local database is read in the queue, so it never meets a restore swapping it; the places are listed after.
    const local = await this.queue.run(() => this.localDatabaseFacts(target.id));
    const listing = await listWorkspaceBackups(this.host, target, extraDirectory, local.liveLineage);
    return { workspaceId: target.id, databaseExists: local.databaseExists, ...listing };
  }

  /**
   * Whether the local database of a workspace exists, and its lineage; a restore a crash cut off is undone first.
   * Runs inside the queue.
   *
   * @param workspaceId the workspace
   * @returns the facts; a failed check counts as an existing database of unknown lineage
   */
  private async localDatabaseFacts(workspaceId: string): Promise<LocalDatabaseFacts> {
    const open = this.open_?.summary.id === workspaceId ? this.open_.database : null;
    if (open === null) return closedDatabaseFacts(this.host, workspaceId);
    return { databaseExists: true, liveLineage: await liveLineageOf(this.host, workspaceId, open) };
  }

  /**
   * Replaces the local database of a workspace that is not open by a checked backup, then opens it. When the open
   * fails, the install is undone and the error of the open is thrown.
   *
   * @param request the workspace folder, the backup and an optional abort signal
   * @returns the opened workspace
   */
  private async doRestore(request: {
    rootPath: string;
    source: BackupSource;
    signal?: AbortSignal;
  }): Promise<WorkspaceSummary> {
    const { rootPath, source } = request;
    const signal = request.signal ?? new AbortController().signal;
    const { storage, manifest } = await this.restoreTarget(rootPath);
    await localDatabaseState(this.host, manifest.id); // A restore a crash cut off is undone before this one.
    // Staged and checked while another workspace may still be open: a refused or aborted backup closes nothing.
    const staged = await stageCheckedRestore(this.host, manifest, source, signal);
    try {
      await this.doClose({ backupDeadlineMs: BACKUP_QUIT_DEADLINE_MS });
    } catch (error) {
      await staged.discard();
      throw error;
    }
    await installStaged(staged, signal);
    return this.openRestored(storage, manifest, rootPath, staged);
  }

  /**
   * The checked folder of a restore: reachable, holding a workspace that is not the open one and not a copy.
   *
   * @param rootPath the workspace folder
   * @returns its storage and manifest
   * @throws InvalidOperationError for the open workspace; what the reachability, manifest and copy checks threw
   */
  private async restoreTarget(rootPath: string): Promise<{ storage: Storage; manifest: WorkspaceManifest }> {
    this.refuseRestoreOfOpen(rootPath, null);
    const storage = this.host.createStorage(rootPath);
    await requireReachable(storage);
    const manifest = await readManifest(storage);
    this.refuseRestoreOfOpen(rootPath, manifest.id);
    await rejectCopy(this.host, manifest.id, rootPath);
    return { storage, manifest };
  }

  /**
   * Opens a workspace whose database a restore just installed. A failed open undoes the install; a successful one
   * commits it, which prunes older replaced databases.
   *
   * @param storage the storage of the folder
   * @param manifest the checked manifest
   * @param rootPath the folder
   * @param installed the installed copy
   * @returns the opened workspace
   * @throws what the open threw, after the revert
   */
  private async openRestored(
    storage: Storage,
    manifest: WorkspaceManifest,
    rootPath: string,
    installed: StagedRestore,
  ): Promise<WorkspaceSummary> {
    // A backup with a lineage came from a copy of that lineage, so it is not copied again until it changes; one from
    // before the lineage existed gets a new lineage on open, of which no backup exists yet.
    const hasSameLineageBackup = installed.facts !== null && installed.facts.lineageId !== null;
    let summary: WorkspaceSummary;
    try {
      summary = await this.startOpen(storage, manifest, rootPath, { startEmpty: false, hasSameLineageBackup });
    } catch (error) {
      await revertQuietly(this.host, manifest.id, installed);
      throw error;
    }
    await commitQuietly(installed);
    return summary;
  }

  /**
   * Refuses to restore the open workspace.
   *
   * @param rootPath the folder of the restore
   * @param workspaceId the workspace id of its manifest; null before it was read
   * @throws InvalidOperationError when it is the open workspace
   */
  private refuseRestoreOfOpen(rootPath: string, workspaceId: string | null): void {
    const open = this.open_?.summary;
    if (open === undefined) return;
    if (isSameRoot(open.rootPath, rootPath) || open.id === workspaceId) {
      throw new InvalidOperationError(RESTORE_OPEN_MESSAGE);
    }
  }

  /**
   * Closes the open workspace after its closing backup; no-op when none is open.
   *
   * @param options `backupDeadlineMs` bounds the closing backup, `skip` leaves it out
   * @returns resolves once its database is closed
   */
  private async doClose(options: { backupDeadlineMs?: number; skip?: boolean }): Promise<void> {
    const open = this.open_;
    if (!open) return;
    this.open_ = null;
    await Promise.allSettled([...this.activeReads]);
    try {
      await this.backups.endSession(options);
    } finally {
      await open.database.close();
    }
  }

  /**
   * Forgets a workspace, closing it first when it is the open one (without the closing backup) and then making the
   * final backup from its closed database file. A failed final backup refuses the remove and leaves everything as
   * it was.
   *
   * @param input the workspace id, whether its folder goes to the trash, and whether the final backup is left out
   * @returns whether the folder was trashed
   * @throws BackupError when the final backup failed
   */
  private async doRemove(input: {
    id: string;
    trashFolder: boolean;
    skipFinalBackup?: boolean;
  }): Promise<{ folderTrashed: boolean }> {
    const entry = await this.host.registry.get(input.id);
    if (entry === null) return { folderTrashed: false };
    if (this.open_?.summary.id === input.id) {
      await this.doClose({ skip: true, backupDeadlineMs: BACKUP_QUIT_DEADLINE_MS });
    }
    if (input.skipFinalBackup !== true && (await localDatabaseState(this.host, input.id)) === 'present') {
      await this.backups.finalBackup(entry, BACKUP_QUIT_DEADLINE_MS);
    }

    const folderTrashed = input.trashFolder && (await this.trashFolder(entry.rootPath, input.id));
    await this.host.deleteDatabase(input.id);
    await this.host.registry.remove(input.id);
    return { folderTrashed };
  }

  /**
   * Moves a workspace folder to the operating system's trash, but only while it still holds this workspace.
   *
   * @param rootPath the folder
   * @param id the workspace id
   * @returns true when the folder was trashed, false when it no longer holds the workspace
   * @throws `TrashFailedError` when the move fails
   */
  private async trashFolder(rootPath: string, id: string): Promise<boolean> {
    if (!(await holdsWorkspace(this.host, rootPath, id))) return false;
    try {
      await this.host.moveToTrash(rootPath);
    } catch (cause) {
      throw new TrashFailedError('The workspace folder could not be moved to the trash', { cause });
    }
    return true;
  }

  /**
   * Runs an import and keeps its live progress until it settles.
   *
   * @param sourcePaths the absolute paths of the sources
   * @param target the asset and role to import into; null for the inbox
   * @param options whether archives are unpacked
   * @returns the results of the import
   */
  private async doImportFiles(
    sourcePaths: string[],
    target: FileTarget | null,
    options: ImportSourcesOptions,
  ): Promise<ImportResult[]> {
    const session = this.session();
    await requireTargetAsset(session, target);
    const progress = newImportProgress(sourcePaths.length);
    this.importProgress_ = progress;
    try {
      return await importSources(this.host, session, sourcePaths, target, options, progress);
    } finally {
      this.importProgress_ = null;
    }
  }

  /**
   * The open workspace.
   *
   * @returns it; throws `NoWorkspaceOpenError` when none is open
   */
  private requireOpen(): OpenWorkspace {
    if (!this.open_) throw new NoWorkspaceOpenError('No workspace is open');
    return this.open_;
  }
}

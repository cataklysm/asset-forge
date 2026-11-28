import { errorLogLine, logLine, writeLine } from './log-line.js';
import type { WorkspaceHost } from './ports/workspace-host.js';

// The one question every path asks before it treats a workspace's local database as missing. A restore that a crash
// cut off between moving the database aside and putting the copy in place leaves no database at the live name; it is
// undone here first, so nothing decides "missing" (offers to start empty, skips the final backup) while the database
// still lies beside it. Only queued work of the workspace manager may ask, because the undo must never meet an
// install or revert running at the same time.

/**
 * Whether the local database of a workspace exists, after undoing a restore a crash cut off. A failed undo is logged
 * as one safe line and the database counts as it is on disk.
 *
 * @param host gives the backup port, the database check and the log
 * @param workspaceId the workspace
 * @returns true when the local database file exists
 */
export async function localDatabaseExists(host: WorkspaceHost, workspaceId: string): Promise<boolean> {
  try {
    if (await host.backups.recoverInterruptedRestore(workspaceId)) {
      writeLine(host.log, logLine('Interrupted restore undone', { workspace: workspaceId }));
    }
  } catch (error) {
    writeLine(host.log, errorLogLine('Interrupted restore could not be undone', { workspace: workspaceId }, error));
  }
  return host.databaseExists(workspaceId);
}

import { errorLogLine, logLine, writeLine } from './log-line.js';
import type { WorkspaceHost } from './ports/workspace-host.js';

// The one question every path asks before it treats a workspace's local database as missing. A restore that a crash
// cut off between moving the database aside and putting the copy in place leaves no database at the live name; it is
// undone here first, so nothing decides "missing" (offers to start empty, skips the final backup) while the database
// still lies beside it. Only queued work of the workspace manager may ask, because the undo must never meet an
// install or revert running at the same time.

/**
 * The state of a workspace's local database: `present` and `missing` as on disk; `unrecovered` when a replaced
 * database lies beside the live name but could not be moved back, which is never "missing".
 */
export type LocalDatabaseState = 'present' | 'missing' | 'unrecovered';

/**
 * The state of the local database of a workspace, after undoing a restore a crash cut off. A failed undo is logged as
 * one safe line and answers `unrecovered` when the live database is still missing.
 *
 * @param host gives the backup port, the database check and the log
 * @param workspaceId the workspace
 * @returns the state
 */
export async function localDatabaseState(host: WorkspaceHost, workspaceId: string): Promise<LocalDatabaseState> {
  let recovered = true;
  try {
    if (await host.backups.recoverInterruptedRestore(workspaceId)) {
      writeLine(host.log, logLine('Interrupted restore undone', { workspace: workspaceId }));
    }
  } catch (error) {
    recovered = false;
    writeLine(host.log, errorLogLine('Interrupted restore could not be undone', { workspace: workspaceId }, error));
  }
  if (await host.databaseExists(workspaceId)) return 'present';
  return recovered ? 'missing' : 'unrecovered';
}

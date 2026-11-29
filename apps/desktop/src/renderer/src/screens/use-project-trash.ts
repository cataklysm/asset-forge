import { useEffect, useRef, useState } from 'react';
import type { ProjectSummary } from '@assetforge/contracts';
import { call, describeError } from '../api';
import type { PagedList } from '../hooks/usePagedList';
import type { ProjectListState } from '../list-state';
import { useTrash } from '../trash-context';
import { isGoneError } from '../trash-request';

/** What `useProjectTrash` works on. */
interface Input {
  /** The selected project, or null. */
  project: ProjectSummary | null;
  /** The displayed list, reloaded after a delete. */
  paged: Pick<PagedList<ProjectSummary>, 'refresh'>;
  state: ProjectListState;
  onStateChange(next: ProjectListState): void;
  /** Reloads the count of all projects. */
  reloadAll(): void;
  /** Called when the project turned out to be gone already (trashed or deleted elsewhere). */
  onGone(): void;
}

/** What the details column needs for Delete. */
export interface ProjectTrash {
  /** Moves the selected project to the trash. */
  trash(): void;
  /** Whether the request runs. */
  busy: boolean;
  /** The message of the last failure, or null. */
  error: string | null;
}

/**
 * Moves the selected project to the trash, clears the selection and reloads the list, the count and the trash
 * summary. A project that is already gone is treated as deleted, without an error.
 *
 * @param input the project, the list, its state and the reloads
 * @returns the delete action with its busy flag and error
 */
export function useProjectTrash(input: Input): ProjectTrash {
  const trash = useTrash();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The list state is read when the request ends, not when it started: the user may have moved on meanwhile.
  const latest = useRef(input);
  useEffect(() => {
    latest.current = input;
  });

  /** Sends the request and runs the clean-up for a trashed or already gone project. */
  function run() {
    if (input.project === null || busy) return;
    setBusy(true);
    setError(null);
    const projectId = input.project.id;
    call('projects:trash', { projectId })
      .then(
        () => finish(projectId),
        (failure: unknown) => (isGoneError(failure) ? finishGone(projectId) : setError(describeError(failure))),
      )
      .finally(() => setBusy(false));
  }

  /**
   * Leaves a project that was gone before this delete, and says so.
   * @param projectId - The project that left the list.
   */
  function finishGone(projectId: string) {
    latest.current.onGone();
    finish(projectId);
  }

  /**
   * Clears the selection and reloads what shows the project.
   * @param projectId - The project that left the list.
   */
  function finish(projectId: string) {
    const current = latest.current;
    // Only a selection that still is the deleted project is cleared.
    if (current.state.selectedId === projectId) current.onStateChange({ ...current.state, selectedId: null });
    current.paged.refresh();
    current.reloadAll();
    trash.refresh();
  }

  return { trash: run, busy, error };
}

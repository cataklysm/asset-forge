import { useState } from 'react';
import type { ProjectSummary } from '@assetforge/contracts';
import { ApiError, call, describeError } from '../api';
import type { PagedList } from '../hooks/usePagedList';
import type { ProjectListState } from '../list-state';
import { useTrash } from '../trash-context';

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
 * Whether the answer says the project is gone from the list already (unknown or in the trash).
 *
 * @param error the failure of `projects:trash`
 * @returns true for `not_found` and `invalid_operation`
 */
function isAlreadyGone(error: unknown): boolean {
  return error instanceof ApiError && (error.code === 'not_found' || error.code === 'invalid_operation');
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

  /** Sends the request and runs the clean-up for a trashed or already gone project. */
  function run() {
    if (input.project === null || busy) return;
    setBusy(true);
    setError(null);
    call('projects:trash', { projectId: input.project.id })
      .then(
        () => finish(),
        (failure: unknown) => (isAlreadyGone(failure) ? finish() : setError(describeError(failure))),
      )
      .finally(() => setBusy(false));
  }

  /** Clears the selection and reloads what shows the project. */
  function finish() {
    input.onStateChange({ ...input.state, selectedId: null });
    input.paged.refresh();
    input.reloadAll();
    trash.refresh();
  }

  return { trash: run, busy, error };
}

import { useEffect, useState } from 'react';
import type { TrashedProject } from '@assetforge/contracts';
import { call } from '../api';
import { formatDateTime } from '../format';
import { useTrashedTable } from '../hooks/useTrashedTable';
import { useTrashBatch } from '../hooks/useTrashBatch';
import {
  label,
  PURGE_LABEL,
  PURGE_PROJECT_TITLE,
  purgeProjectTitle,
  RESTORE_LABEL,
  RESTORE_PROJECT_TITLE,
  TRASHED_PROJECT_ACTIONS_COLUMN,
  TRASHED_PROJECT_ASSETS_COLUMN,
  TRASHED_PROJECT_DELETED_COLUMN,
  TRASHED_PROJECT_NAME_COLUMN,
  TRASHED_PROJECT_STATUS_COLUMN,
  TRASHED_PROJECTS_LABEL,
  TRASH_PROJECTS_EMPTY_TEXT,
} from '../labels';
import { runTrashRequest } from '../trash-request';
import { ALERT, BUTTON_INLINE, MUTED } from '../ui';
import { ConfirmDialog } from './ConfirmDialog';
import { ListRetry } from './PageFailure';
import { Spinner } from './Spinner';
import { TrashBatchBar } from './TrashBatchBar';
import { ResultStrip } from './ResultStrip';

// The projects in the trash with Restore and Delete permanently.

/** The props of `TrashedProjects`. */
interface Props {
  /** Changes when the list has to be read again from outside (e.g. after Empty trash). */
  reloadToken: number;
  /** Called after a restore or a purge, so the counts can be read again. */
  onChanged(): void;
  /** Disables changes while another trash operation runs. */
  disabled?: boolean;
  /** Publishes whether this table is changing records. */
  onBusyChange?(busy: boolean): void;
}

/** Restores one selected project. @param project the selected project */
async function restoreTrashedProject(project: TrashedProject): Promise<void> {
  await call('projects:restore', { projectId: project.id });
}

/** Permanently removes one selected project. @param project the selected project */
async function purgeTrashedProject(project: TrashedProject): Promise<void> {
  await call('projects:purge', { projectId: project.id });
}

/** The actions of one trashed project: Restore, and Delete permanently which asks first. */
interface ActionsProps {
  disabled: boolean;
  onRestore(): void;
  onPurge(): void;
}

/**
 * The Restore and Delete permanently buttons of a row.
 *
 * @param props the disabled flag and the two callbacks
 * @returns the buttons
 */
function RowActions({ disabled, onRestore, onPurge }: ActionsProps) {
  return (
    <div className="flex gap-2">
      <button
        type="button"
        className={BUTTON_INLINE}
        title={RESTORE_PROJECT_TITLE}
        disabled={disabled}
        onClick={onRestore}
      >
        {RESTORE_LABEL}
      </button>
      <button type="button" className={BUTTON_INLINE} title={PURGE_PROJECT_TITLE} disabled={disabled} onClick={onPurge}>
        {PURGE_LABEL}
      </button>
    </div>
  );
}

/**
 * A table of the trashed projects, newest deletion first, loaded page by page while the table is scrolled.
 *
 * @param props the reload token and the change callback
 * @returns the table, or its empty or failed state
 */
export function TrashedProjects({ reloadToken, onChanged, disabled = false, onBusyChange }: Props) {
  const [purging, setPurging] = useState<TrashedProject | null>(null);
  const [busy, setBusy] = useState(false);
  const [purgeSelection, setPurgeSelection] = useState<TrashedProject[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const table = useTrashedTable<TrashedProject>('trashed-projects', reloadToken, (offset, limit) =>
    call('projects:listTrashed', { offset, limit }),
  );
  const { list, items, total, failed } = table;
  const batch = useTrashBatch(table, 'projects', onChanged);
  const blocked = disabled || busy || batch.busy;
  useEffect(() => {
    onBusyChange?.(busy || batch.busy);
    return () => onBusyChange?.(false);
  }, [onBusyChange, busy, batch.busy]);
  const askSelection = () => {
    if (!blocked && batch.selection.selected.size > 0) setPurgeSelection([...batch.selection.selected.values()]);
  };
  const restoreSelection = () => batch.run([...batch.selection.selected.values()], 'restored', restoreTrashedProject);
  const purgeSelected = () => {
    const targets = purgeSelection;
    setPurgeSelection(null);
    if (targets === null) return;
    void batch.run(targets, 'deleted', purgeTrashedProject);
  };

  // Runs one request; both buttons wait for it, and the list and the counts are read again after it.
  const run = (action: () => Promise<unknown>) =>
    runTrashRequest(action, {
      setBusy,
      setError,
      finish: () => {
        setPurging(null);
        list.refresh();
        onChanged();
      },
    });

  if (failed !== null) return <ListRetry failed={failed} onRetry={list.retry} />;
  const alert = error !== null && (
    <p role="alert" className={ALERT}>
      {error}
    </p>
  );
  // The message of a failed Restore or purge stays visible even when the last project is gone from the list.
  if (total === 0)
    return (
      <div className="flex flex-col gap-3">
        {alert}
        {batch.result !== null && <ResultStrip {...batch.result} onDismiss={batch.dismissResult} />}
        <p className={MUTED}>{TRASH_PROJECTS_EMPTY_TEXT}</p>
      </div>
    );
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3" onKeyDown={(event) => batch.onKeyDown(event, askSelection)}>
      {alert}
      {batch.result !== null && <ResultStrip {...batch.result} onDismiss={batch.dismissResult} />}
      <TrashBatchBar
        count={batch.selection.selected.size}
        noun="projects"
        busy={blocked}
        selecting={batch.selecting}
        progress={batch.progress}
        onSelectAll={() => void batch.selectAll()}
        onClear={batch.clear}
        onRestore={() => void restoreSelection()}
        onPurge={askSelection}
        onCancel={batch.cancel}
      />
      <div className="min-h-0 flex-1 overflow-auto" onScroll={table.onScroll}>
        <table aria-label={TRASHED_PROJECTS_LABEL} className="w-full text-left text-sm">
          <thead className={MUTED}>
            <tr>
              <th className="w-10 p-2 font-normal">
                <input
                  type="checkbox"
                  aria-label="Select all projects"
                  checked={total !== null && total > 0 && batch.selection.selected.size === total}
                  disabled={blocked || total === null}
                  onChange={(event) => (event.target.checked ? void batch.selectAll() : batch.clear())}
                  className="accent-accent"
                />
              </th>
              <th className="p-2 font-normal">{TRASHED_PROJECT_NAME_COLUMN}</th>
              <th className="p-2 font-normal">{TRASHED_PROJECT_STATUS_COLUMN}</th>
              <th className="p-2 font-normal">{TRASHED_PROJECT_ASSETS_COLUMN}</th>
              <th className="p-2 font-normal">{TRASHED_PROJECT_DELETED_COLUMN}</th>
              <th className="p-2 font-normal">
                <span className="flex items-center gap-2">
                  {TRASHED_PROJECT_ACTIONS_COLUMN}
                  <Spinner busy={table.busy} />
                </span>
              </th>
            </tr>
          </thead>
          <tbody>
            {items.map((project, index) => (
              <tr
                key={project.id}
                aria-selected={batch.selection.selected.has(project.id)}
                className={`border-t border-line ${batch.selection.selected.has(project.id) ? 'bg-accent-soft/60' : 'hover:bg-raised/50'}`}
              >
                <td className="p-2">
                  <input
                    type="checkbox"
                    aria-label={`Select ${project.name}`}
                    checked={batch.selection.selected.has(project.id)}
                    disabled={blocked}
                    onClick={(event) => batch.toggle(index, event.shiftKey)}
                    onChange={() => {}}
                    className="accent-accent"
                  />
                </td>
                <td className="p-2">{project.name}</td>
                <td className="p-2">{label(project.status)}</td>
                <td className="p-2 tabular-nums">{project.assetCount}</td>
                <td className="p-2">{formatDateTime(project.deletedAt)}</td>
                <td className="p-2">
                  <RowActions
                    disabled={blocked}
                    onRestore={() =>
                      void run(() => restoreTrashedProject(project).then(() => batch.drop([project.id])))
                    }
                    onPurge={() => setPurging(project)}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ConfirmDialog
        open={purging !== null}
        title={purging === null ? '' : purgeProjectTitle(purging.name)}
        confirmLabel={PURGE_LABEL}
        busy={busy}
        onConfirm={() =>
          purging !== null && void run(() => purgeTrashedProject(purging).then(() => batch.drop([purging.id])))
        }
        onCancel={() => setPurging(null)}
      />
      <ConfirmDialog
        open={purgeSelection !== null}
        title={`Delete ${purgeSelection?.length ?? 0} projects permanently?`}
        description="This removes the selected projects and their assignments. The assets stay in the library. This cannot be undone."
        confirmLabel="Delete permanently"
        busy={false}
        onConfirm={() => void purgeSelected()}
        onCancel={() => setPurgeSelection(null)}
      />
    </div>
  );
}

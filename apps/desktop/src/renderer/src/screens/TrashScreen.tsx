import { useEffect, useRef, useState } from 'react';
import type { FileRecord, TrashedAsset } from '@assetforge/contracts';
import { call, describeError } from '../api';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { CountProgressView } from '../components/CountProgressView';
import { FileBrowser } from '../components/FileBrowser';
import { FileDetailDialog } from '../components/FileDetailDialog';
import { Page } from '../components/Page';
import { Tabs } from '../components/Tabs';
import { TrashedAssets } from '../components/TrashedAssets';
import { TrashedAssetView } from '../components/TrashedAssetView';
import { TrashedProjects } from '../components/TrashedProjects';
import { batchResult, ResultStrip, type BatchResult } from '../components/ResultStrip';
import { SelectionBar } from '../components/SelectionBar';
import { runExclusive } from '../exclusive';
import { fileMenuItems } from '../file-actions';
import { useFileDialog } from '../hooks/useFileDialog';
import { useKeptScrollOffset } from '../hooks/useKeptScrollOffset';
import { useLoad } from '../hooks/useLoad';
import type { ViewPosition } from '../hooks/useVirtualRows';
import {
  CANCEL_EMPTY_TITLE,
  EMPTY_TRASH_LABEL,
  EMPTYING_TRASH_LABEL,
  EMPTY_TRASH_TITLE,
  emptyTrashTitle,
  PURGE_LABEL,
  PURGE_SELECTION_TITLE,
  purgeConfirmTitle,
  RESTORE_LABEL,
  RESTORE_SELECTION_TITLE,
  TRASH_EMPTY_TEXT,
  TRASH_ASSETS_TAB_LABEL,
  TRASH_PROJECTS_TAB_LABEL,
  TRASH_FILES_TAB_LABEL,
  TRASH_LABEL,
  TRASH_SECTIONS_LABEL,
} from '../labels';
import type { AssetView, FileFilters, TrashListState } from '../list-state';
import { dropSelected, NO_SELECTION, refreshSelected, type FileSelection } from '../selection';
import { renameInRecord, renameInSelection } from '../tag-rename';
import { useRenamed, useTags } from '../tags-context';
import { runFileBatch, runFileBatchInSteps, throwFirst, type FileBatchChannel } from '../trash-actions';
import { useToast } from '../toast-context';
import { useTrash } from '../trash-context';
import { useTrashEmptied, useTrashEmptying } from '../trash-empty-context';
import { ALERT, BUTTON } from '../ui';

export type { TrashListState } from '../list-state';

// The trash screen: deleted files with Restore, Delete permanently and Empty trash.

const TRASH = { kind: 'trash' } as const;

/** Hands the outcome of a confirmation back to the one that asked (the detail dialog). */
interface Settle {
  /** The confirmation ended without a failure, or was cancelled. */
  resolve(): void;
  /** The confirmed action failed. */
  reject(error: unknown): void;
}

/**
 * What the open confirmation will do. A purge with `settle` reports its failure there instead of
 * in the screen's strip or alert, which the full-window viewer covers.
 */
type Pending = { kind: 'purge'; files: FileRecord[]; settle?: Settle } | { kind: 'empty' };

/** The tabs of the screen. */
type TrashSection = 'files' | 'assets' | 'projects';

/**
 * The question of the open confirmation.
 *
 * @param pending what the confirmation will do
 * @param files the number of files in the trash
 * @param assets the number of assets in the trash
 * @param projects the number of projects in the trash
 * @returns the question
 */
function confirmTitle(pending: Pending, files: number, assets: number, projects: number): string {
  return pending.kind === 'purge' ? purgeConfirmTitle(pending.files.length) : emptyTrashTitle(files, assets, projects);
}

/**
 * Calls `ended` once a background empty of the trash ended.
 *
 * @param emptying whether an empty is queued or running
 * @param ended called after the end
 */
function useEmptyEnded(emptying: boolean, ended: () => void): void {
  const latest = useRef(ended);
  latest.current = ended;
  const was = useRef(emptying);
  useEffect(() => {
    if (was.current && !emptying) latest.current();
    was.current = emptying;
  }, [emptying]);
}

/** The props of the trash screen. */
interface Props {
  /** Filters and scroll offset; kept by the shell so that they survive navigation. */
  state: TrashListState;
  /** Hands changed filters or the kept scroll offset to the shell. */
  onStateChange(state: TrashListState): void;
}

/**
 * The trash: deleted files, newest deletion first, with their deletion date and origin. Restore
 * puts files back at once; Delete permanently and Empty trash ask first. One action at a time.
 * The selection is local and does not survive navigation.
 *
 * @param props the kept list state and its change
 * @returns the screen
 */
export function TrashScreen({ state, onStateChange }: Props) {
  const [view, setView] = useState<AssetView>('grid');
  const [selection, setSelection] = useState<FileSelection>(NO_SELECTION);
  const [reloadToken, setReloadToken] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<BatchResult | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);
  const [tableBusy, setTableBusy] = useState(false);
  const [fileProgress, setFileProgress] = useState<{ done: number; total: number; cancelling: boolean } | null>(null);
  const cancelFiles = useRef(false);
  const toast = useToast();
  useEffect(
    () => () => {
      cancelFiles.current = true;
    },
    [],
  );
  const [section, setSection] = useState<TrashSection>('files');
  // The trashed asset whose read-only view replaces the tabs.
  const [openAsset, setOpenAsset] = useState<TrashedAsset | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const positionRef = useRef<ViewPosition | null>(null);
  const detail = useFileDialog(containerRef);
  const trash = useTrash();
  const emptying = useTrashEmptying();
  // A running empty reads the lists again in place while it deletes; its end drops the selection.
  useTrashEmptied(() => setReloadToken((token) => token + 1));
  useEmptyEnded(emptying.progress !== null, () => setSelection(NO_SELECTION));
  // Synchronous guard: a second activation before the re-render must not send a second request.
  const acting = useRef(false);

  // A tag rename reloads the list; the selection and the shown file are copies it does not reach.
  const { renameToken } = useTags();
  useRenamed((change) => {
    setSelection((current) => renameInSelection(current, change));
    const shown = detail.file;
    if (shown !== null) detail.update(renameInRecord(shown, change));
  });

  // The title and Empty trash use the number of all files in the trash, independent of the filters.
  const all = useLoad(() => call('files:list', { limit: 1, offset: 0, scope: TRASH }), [reloadToken]);
  const total = all.data?.total ?? null;
  const assetTotal = trash.assetCount ?? 0;
  const projectTotal = trash.projectCount ?? 0;

  // An open Empty trash confirmation has nothing left to do once a count reload finds the trash empty.
  const nothingToEmpty = pending?.kind === 'empty' && total === 0 && assetTotal === 0 && projectTotal === 0 && !busy;
  useEffect(() => {
    if (nothingToEmpty) setPending(null);
  }, [nothingToEmpty]);

  // Leaving the screen keeps the filters (already in `state`) and the scroll offset.
  useKeptScrollOffset(positionRef, state, onStateChange);

  /** New filters start the list at the top. */
  function setFilters(filters: FileFilters) {
    onStateChange({ ...state, filters, scrollOffset: 0 });
  }

  /** Runs one action at a time; later activations while it runs are ignored. */
  const exclusive = (action: () => Promise<void>): Promise<void> =>
    runExclusive(acting, action, {
      onStart: () => {
        setBusy(true);
        setError(null);
      },
      onEnd: () => setBusy(false),
    });

  /** Files that left the trash: out of the selection; the list (the dialog moves on) and the count reload. */
  function left(ids: readonly string[]) {
    setSelection((current) => dropSelected(current, ids));
    setReloadToken((token) => token + 1);
    trash.refresh();
  }

  /** One file back (menu, dialog). A failure rejects for the caller to show. */
  const restoreOne = (file: FileRecord) =>
    exclusive(async () => {
      const { doneIds, firstError } = await runFileBatch('files:restoreMany', [file]);
      left(doneIds);
      throwFirst(firstError);
    });

  /** Runs a file selection without holding a modal open, and reports one outcome for the selection. */
  async function fileBatch(channel: FileBatchChannel, files: readonly FileRecord[], verb: 'restored' | 'deleted') {
    cancelFiles.current = false;
    setResult(null);
    setFileProgress({ done: 0, total: files.length, cancelling: false });
    try {
      const outcome = await runFileBatchInSteps(channel, files, {
        isCancelled: () => cancelFiles.current,
        onStep: (done, total, ids) => {
          setSelection((current) => dropSelected(current, ids));
          setFileProgress({ done, total, cancelling: cancelFiles.current });
        },
      });
      left(outcome.doneIds);
      setResult(batchResult(outcome.doneIds.length, verb, outcome.failures));
      setError(outcome.stopped);
      toast.show({
        title: outcome.cancelled
          ? 'Operation cancelled'
          : outcome.stopped !== null
            ? 'Operation stopped'
            : 'Selection processed',
        message: `${outcome.doneIds.length} files ${verb}${outcome.failures.length > 0 ? ` · ${outcome.failures.length} failed` : ''}`,
        failed: outcome.stopped !== null || outcome.failures.length > 0,
      });
    } finally {
      setFileProgress(null);
    }
  }
  const restoreSelected = () =>
    exclusive(() => fileBatch('files:restoreMany', [...selection.selected.values()], 'restored'));

  /** Asks before the files are deleted permanently; nothing while an action runs. */
  function askPurge(files: FileRecord[]) {
    if (files.length === 0 || acting.current) return;
    setPending({ kind: 'purge', files });
  }

  /** Delete permanently from the dialog: settles when the confirmation ends and rejects with a failure. */
  function askPurgeFromDialog(file: FileRecord): Promise<void> {
    if (acting.current) return Promise.resolve();
    return new Promise((resolve, reject) => setPending({ kind: 'purge', files: [file], settle: { resolve, reject } }));
  }

  /** Ends the confirmation without acting; a dialog that asked is told it settled. */
  function cancel() {
    if (pending?.kind === 'purge') pending.settle?.resolve();
    setPending(null);
  }

  /**
   * Carries out a confirmed action. A purge for the dialog rejects with the first failure, any other purge shows
   * its failures in the strip; Empty trash runs in the background and reports in a toast.
   */
  async function carryOut(action: Pending): Promise<void> {
    if (action.kind === 'empty') {
      setResult(null);
      emptying.start();
      return;
    }
    if (action.settle !== undefined) {
      const { doneIds, firstError } = await runFileBatch('files:purgeMany', action.files);
      left(doneIds);
      throwFirst(firstError);
      action.settle.resolve();
    } else {
      setPending(null);
      await fileBatch('files:purgeMany', action.files, 'deleted');
    }
  }

  /** The confirmation's OK: one action at a time; a failure goes to the dialog that asked, else to the alert. */
  const confirmed = (action: Pending) =>
    exclusive(async () => {
      try {
        await carryOut(action);
      } catch (caught) {
        if (action.kind === 'purge' && action.settle !== undefined) action.settle.reject(caught);
        else setError(describeError(caught));
      } finally {
        setPending(null);
      }
    });

  /** For the tile menu: failures show above the list. */
  const reported = (action: () => Promise<void>) => () => {
    setError(null);
    action().catch((caught: unknown) => setError(describeError(caught)));
  };

  const shown = detail.file;
  const selected = [...selection.selected.values()];

  return (
    <Page
      title={TRASH_LABEL}
      description={
        total === null || trash.assetCount === null || trash.projectCount === null
          ? 'Loading trash…'
          : `${total} ${total === 1 ? 'file' : 'files'} · ${assetTotal} ${assetTotal === 1 ? 'asset' : 'assets'} · ${projectTotal} ${projectTotal === 1 ? 'project' : 'projects'}`
      }
      actions={
        emptying.progress !== null ? (
          <CountProgressView
            done={emptying.progress.done}
            total={emptying.progress.total}
            cancelling={emptying.progress.cancelling}
            onCancel={emptying.cancel}
            label={EMPTYING_TRASH_LABEL}
            cancelTitle={CANCEL_EMPTY_TITLE}
          />
        ) : (
          <button
            type="button"
            className={BUTTON}
            disabled={
              total === null ||
              (total === 0 && assetTotal === 0 && projectTotal === 0) ||
              busy ||
              tableBusy ||
              openAsset !== null
            }
            title={EMPTY_TRASH_TITLE}
            onClick={() => setPending({ kind: 'empty' })}
          >
            {EMPTY_TRASH_LABEL}
          </button>
        )
      }
    >
      <div ref={containerRef} className="flex min-h-0 flex-1 flex-col gap-3">
        {[error, all.error].map(
          (message, index) =>
            message !== null && (
              <p key={index} role="alert" className={ALERT}>
                {message}
              </p>
            ),
        )}
        {result !== null && (
          <ResultStrip title={result.title} failures={result.failures} onDismiss={() => setResult(null)} />
        )}
        {openAsset !== null && (
          <TrashedAssetView
            asset={openAsset}
            onBack={() => {
              setOpenAsset(null);
              setReloadToken((token) => token + 1);
            }}
            onChanged={trash.refresh}
          />
        )}
        {openAsset === null && (
          <Tabs<TrashSection>
            label={TRASH_SECTIONS_LABEL}
            active={section}
            onChange={setSection}
            tabs={[
              { id: 'files', label: TRASH_FILES_TAB_LABEL, count: total },
              { id: 'assets', label: TRASH_ASSETS_TAB_LABEL, count: trash.assetCount },
              { id: 'projects', label: TRASH_PROJECTS_TAB_LABEL, count: trash.projectCount },
            ]}
          >
            {section === 'assets' && (
              <TrashedAssets
                reloadToken={reloadToken}
                onChanged={trash.refresh}
                onOpen={(asset) => setOpenAsset(asset)}
                disabled={busy || emptying.progress !== null}
                onBusyChange={setTableBusy}
              />
            )}
            {section === 'projects' && (
              <TrashedProjects
                reloadToken={reloadToken}
                onChanged={trash.refresh}
                disabled={busy || emptying.progress !== null}
                onBusyChange={setTableBusy}
              />
            )}
            {section === 'files' && (
              <div className="flex min-h-0 flex-1 flex-col gap-3 pt-3">
                {fileProgress !== null && (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-control border border-accent/25 bg-accent-soft/60 px-4 py-3">
                    <span className="text-sm font-medium">Processing selected files</span>
                    <CountProgressView
                      {...fileProgress}
                      onCancel={() => {
                        cancelFiles.current = true;
                        setFileProgress((current) => (current === null ? null : { ...current, cancelling: true }));
                      }}
                      label="Selection progress"
                      cancelTitle="Stops after the current batch; completed changes are kept"
                    />
                  </div>
                )}
                <SelectionBar
                  count={selection.selected.size}
                  onClear={() => setSelection(NO_SELECTION)}
                  disabled={busy}
                >
                  <button
                    type="button"
                    className={BUTTON}
                    disabled={busy}
                    title={RESTORE_SELECTION_TITLE}
                    onClick={() => void restoreSelected()}
                  >
                    {RESTORE_LABEL}
                  </button>
                  <button
                    type="button"
                    className={BUTTON}
                    disabled={busy}
                    title={PURGE_SELECTION_TITLE}
                    onClick={() => askPurge(selected)}
                  >
                    {PURGE_LABEL}
                  </button>
                </SelectionBar>
                <FileBrowser
                  scope={TRASH}
                  filters={state.filters}
                  onFiltersChange={setFilters}
                  showRoleFilter={false}
                  view={view}
                  onViewChange={setView}
                  restore={{ scrollOffset: state.scrollOffset, index: null, focus: false }}
                  positionRef={positionRef}
                  selection={selection}
                  onSelectionChange={setSelection}
                  reloadToken={reloadToken + renameToken}
                  onOpen={detail.open}
                  menuItems={(file) =>
                    fileMenuItems(file, {
                      cover: null,
                      onDetails: () => detail.open(file),
                      onRestore: reported(() => restoreOne(file)),
                      onPurge: () => askPurge([file]),
                      onError: setError,
                    })
                  }
                  onDeleteKey={() => askPurge(selected)}
                  emptyText={assetTotal > 0 || projectTotal > 0 ? 'No individually deleted files' : TRASH_EMPTY_TEXT}
                  emptyAction={
                    assetTotal > 0 || projectTotal > 0 ? (
                      <button
                        type="button"
                        className={BUTTON}
                        onClick={() => setSection(assetTotal > 0 ? 'assets' : 'projects')}
                      >
                        View deleted {assetTotal > 0 ? 'assets' : 'projects'}
                      </button>
                    ) : undefined
                  }
                  selectionDisabled={busy || emptying.progress !== null}
                  viewer={{
                    fileId: shown?.id ?? null,
                    onView: (file) => (file === null ? detail.close() : detail.show(file)),
                    render: (list) =>
                      shown !== null && (
                        <FileDetailDialog
                          file={shown}
                          asset={null}
                          actions={{
                            cover: null,
                            onRestore: () => restoreOne(shown),
                            onPurge: () => askPurgeFromDialog(shown),
                            onError: setError,
                          }}
                          roleControl={null}
                          onFileChange={(file) => {
                            detail.update(file);
                            setSelection((current) => refreshSelected(current, [file]));
                          }}
                          onMeasured={detail.setDimensions}
                          list={list}
                          onClose={detail.close}
                        />
                      ),
                  }}
                />
              </div>
            )}
          </Tabs>
        )}
        <ConfirmDialog
          // Closed in the same render that finds the trash empty, so the title never names zero files.
          open={pending !== null && !nothingToEmpty}
          // Empty trash names the count as it is now: a reload that answers while the dialog is open updates it.
          title={pending === null ? '' : confirmTitle(pending, total ?? 0, assetTotal, projectTotal)}
          description={
            pending?.kind === 'empty'
              ? 'Everything currently in the trash will be removed from disk. This cannot be undone. You can cancel the operation after the current step.'
              : 'The selected files will be removed from disk. This cannot be undone.'
          }
          confirmLabel={pending?.kind === 'empty' ? EMPTY_TRASH_LABEL : PURGE_LABEL}
          busy={busy}
          onConfirm={() => pending !== null && void confirmed(pending)}
          onCancel={cancel}
        />
      </div>
    </Page>
  );
}

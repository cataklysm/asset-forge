import { useLayoutEffect, useRef, useState } from 'react';
import type { AssetDetail, FileRecord, FileRole } from '@assetforge/contracts';
import { enqueueTitle } from '../analysis';
import { call, describeError } from '../api';
import { inChunks } from '../batch-chunks';
import { fileMenuItems } from '../file-actions';
import { useFileDelete, useFilesDeleted } from '../file-delete-context';
import { useStudio } from '../studio-session';
import { SEARCH_DEBOUNCE_MS, useDebouncedValue } from '../hooks/useDebouncedValue';
import { useExclusiveGuard } from '../hooks/useExclusiveGuard';
import { useFileDialog } from '../hooks/useFileDialog';
import { DELETE_LABEL, DELETE_SELECTION_TITLE, IMPORT_CLEAR_FILTERS_LABEL } from '../labels';
import { hasFilters, NO_FILE_FILTERS, renameInFilters, type AssetView, type FileFilters } from '../list-state';
import {
  dropSelected,
  eligibleFiles,
  NO_SELECTION,
  NONE_ELIGIBLE,
  refreshSelected,
  type FileSelection,
} from '../selection';
import { renameInRecord, renameInSelection } from '../tag-rename';
import { useRenamed, useTags } from '../tags-context';
import { runFileBatch, throwFirst } from '../trash-actions';
import { useTrash } from '../trash-context';
import { ALERT, BUTTON } from '../ui';
import { SelectionAnalysisButtons, useAnalysisDialogs } from './AnalysisDialogs';
import { AddTagsDialog, SetRoleDialog } from './AssetBatchDialogs';
import { FileBrowser } from './FileBrowser';
import { EmptyImportAction } from './EmptyImportAction';
import { FileDetailDialog } from './FileDetailDialog';
import { FileRoleSelect } from './FileRoleControls';
import { assignFailures, batchResult, ResultStrip, type BatchResult, type ResultFailure } from './ResultStrip';
import { AddToTrainingSetButton } from './AddToTrainingSetButton';
import { useAddToTrainingSet } from '../use-add-to-training-set';
import { SelectionBar } from './SelectionBar';
import { FileSetBar, FileSetDialogs, useAssetFileSets } from './AssetFileSets';

// The asset's Files tab: the file browser with the selection bar, its batch dialogs and the file detail dialog.

/** The props of the tab. */
interface Props {
  importDisabled?: boolean;
  importVersion?: number;
  onImport?(): void;
  /** The asset whose files are shown. */
  asset: AssetDetail;
  /** Bumped by the host (e.g. after an import) and by `onFilesChanged`; refetches the list. */
  reloadToken: number;
  /** After any change to the asset's files: the host bumps `reloadToken` and re-reads the asset. */
  onFilesChanged(): void;
  /** Receives the updated asset after a cover change. */
  onAssetChange(asset: AssetDetail): void;
  /** The unfiltered number of files, whenever the browser shows it. */
  onCountChange(total: number): void;
}

/**
 * Detaches files one call per file, in selection order; a failure does not stop the rest.
 *
 * @param files the files to detach
 * @returns the ids of the detached files and one failure per file that was not
 */
async function unassignEach(files: readonly FileRecord[]): Promise<{ detached: string[]; failures: ResultFailure[] }> {
  const failures: ResultFailure[] = [];
  const detached: string[] = [];
  for (const file of files) {
    try {
      await call('files:unassign', { fileId: file.id });
      detached.push(file.id);
    } catch (error) {
      failures.push({ key: file.id, name: file.originalName, message: describeError(error) });
    }
  }
  return { detached, failures };
}

/**
 * The name a batch failure shows: the file's name in the selection as it is now, else as it was sent.
 *
 * @param selection the current selection
 * @param sent the names of the files sent with the batch, by id
 * @param fileId the failed file
 * @returns its name; the id only when neither knows it
 */
function nameOf(selection: FileSelection, sent: ReadonlyMap<string, string>, fileId: string): string {
  return selection.selected.get(fileId)?.originalName ?? sent.get(fileId) ?? fileId;
}

/**
 * The asset's files: the file browser with its own filters, view and selection (none of them
 * persisted), the selection bar (Add tags, Analyse, Set role, Detach, Delete) and the file detail
 * dialog.
 *
 * @param props the asset, the reload token and the callbacks
 * @returns the tab
 */
export function AssetFilesTab({
  asset,
  reloadToken,
  onFilesChanged,
  onAssetChange,
  onCountChange,
  onImport,
  importDisabled = false,
  importVersion = 0,
}: Props) {
  const [filters, setFilters] = useState<FileFilters>(NO_FILE_FILTERS);
  const [clearedImportVersion, setClearedImportVersion] = useState(0);
  const [view, setView] = useState<AssetView>('grid');
  const [selection, setSelection] = useState<FileSelection>(NO_SELECTION);
  const [dialog, setDialog] = useState<'tags' | 'role' | null>(null);
  const [batchRole, setBatchRole] = useState<FileRole>('reference');
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [result, setResult] = useState<BatchResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const detailDialog = useFileDialog(containerRef);
  const detail = detailDialog.file;
  const studio = useStudio();
  const addToSet = useAddToTrainingSet();
  const fileSets = useAssetFileSets(asset.id, reloadToken, onFilesChanged, (ids) => {
    setSelection((current) => dropSelected(current, ids));
  });
  const analysis = useAnalysisDialogs({
    onStarted: (started) => setResult({ title: enqueueTitle(started), failures: [] }),
    onChanged: onFilesChanged,
    onLeave: () => detailDialog.close(),
  });
  // Synchronous guard: a second activation before the re-render must not send a second request. One guard for
  // the single actions and the batches, so that a single delete and the selection's delete never overlap; its busy
  // flag disables the batch buttons and the single-file actions while any of them runs.
  const acting = useExclusiveGuard();
  const actingBusy = acting.busy || fileSets.busy;
  const trash = useTrash();
  const fileDelete = useFileDelete();

  // The filter follows a rename in the render that raises `reloadToken`, so the browser never
  // loads the list with the old name and reloads it once, where it was.
  const { lastRename } = useTags();
  const [filtersRename, setFiltersRename] = useState(lastRename);
  if (filtersRename !== lastRename) {
    setFiltersRename(lastRename);
    if (lastRename !== null) setFilters((current) => renameInFilters(current, lastRename));
  }

  // The list reloads through `reloadToken`; the copies it does not reach follow the rename here.
  useRenamed((change) => {
    setSelection((current) => renameInSelection(current, change));
    const shown = detailDialog.file;
    if (shown !== null) detailDialog.update(renameInRecord(shown, change));
  });

  // The tab count is the unfiltered total; a filtered list (or one whose search is still pending) does not count.
  const debouncedQuery = useDebouncedValue(filters.query.trim(), SEARCH_DEBOUNCE_MS);
  const unfiltered = !hasFilters(filters) && debouncedQuery === '' && fileSets.selectedId === '';

  const eligible = eligibleFiles(selection);
  const eligibleIds = eligible.map((file) => file.id);

  const openDetail = detailDialog.open;
  const closeDetail = detailDialog.close;

  /** A changed record: the dialog and the selection show it, and the list reloads. */
  function fileChanged(file: FileRecord) {
    detailDialog.update(file);
    setSelection((current) => refreshSelected(current, [file]));
    onFilesChanged();
  }

  // One cover, detach or delete action at a time; later activations while it runs are ignored.
  const setCover = (fileId: string | null) =>
    acting.run(async () => {
      onAssetChange(await call('assets:setCover', { assetId: asset.id, fileId }));
      onFilesChanged();
    });

  const detach = (file: FileRecord) =>
    acting.run(async () => {
      await call('files:unassign', { fileId: file.id });
      setSelection((current) => dropSelected(current, [file.id]));
      // The reload moves the dialog on to the file that follows (FileBrowser `viewer`).
      onFilesChanged();
    });

  const remove = (file: FileRecord) =>
    acting.run(async () => {
      const { firstError } = await runFileBatch('files:trashMany', [file]);
      throwFirst(firstError);
      setSelection((current) => dropSelected(current, [file.id]));
      // As with Detach, the reload moves the dialog on.
      onFilesChanged();
      trash.refresh();
    });

  /** For the tile menu: failures show above the list. */
  const reported = (action: () => Promise<void>) => () => {
    setError(null);
    action().catch((caught: unknown) => setError(describeError(caught)));
  };

  async function changeTags(channel: 'files:addTagMany' | 'files:removeTagMany', name: string) {
    const items = await inChunks(eligibleIds, async (fileIds) => (await call(channel, { fileIds, name })).items);
    setSelection((current) => refreshSelected(current, items));
    onFilesChanged();
  }

  /** Runs one batch at a time; it clears both errors and disables the batch buttons while it runs. */
  const batch = (action: () => Promise<void>) =>
    acting.run(action, {
      onStart: () => {
        setError(null);
        setDialogError(null);
      },
    });

  // Batch answers arrive later; names come from the selection as it is then (as in the inbox), else from the files
  // that were sent.
  const latestSelection = useRef(selection);
  useLayoutEffect(() => {
    latestSelection.current = selection;
  }, [selection]);

  const applyRole = () =>
    batch(async () => {
      const sent = new Map(eligible.map((file) => [file.id, file.originalName]));
      let items;
      try {
        items = await inChunks(
          eligibleIds,
          async (fileIds) => (await call('files:assignMany', { fileIds, assetId: asset.id, role: batchRole })).items,
        );
      } catch (caught) {
        setDialogError(describeError(caught));
        return;
      }
      const failures = assignFailures(items, (fileId) => nameOf(latestSelection.current, sent, fileId));
      const changed = items.flatMap((item) => (item.file === null ? [] : [item.file]));
      setSelection((current) => refreshSelected(current, changed));
      setResult(batchResult(changed.length, 'updated', failures));
      setDialog(null);
      onFilesChanged();
    });

  const detachSelected = () =>
    batch(async () => {
      const { detached, failures } = await unassignEach(eligible);
      setSelection((current) => dropSelected(current, detached));
      setResult(batchResult(detached.length, 'detached', failures));
      onFilesChanged();
    });

  // All selected files, not only the eligible ones (a failed import can be deleted too), in the background; a toast
  // reports the outcome and leads back to this asset.
  const deleteSelected = () => {
    const files = [...selection.selected.values()];
    if (files.length === 0) return;
    setSelection((current) =>
      dropSelected(
        current,
        files.map((file) => file.id),
      ),
    );
    fileDelete.start(files, { view: { name: 'asset', id: asset.id }, place: asset.name });
  };
  useFilesDeleted(onFilesChanged);

  const fileActions = (file: FileRecord) => ({
    onAnalyse: () => analysis.analyseFiles([file]),
    onReviewTags: () => analysis.review(file),
    onImageToPrompt: () => analysis.prompt(file),
    onCaption: () => analysis.captionFiles([file]),
    onAddToTrainingSet: () => addToSet.start([file]),
    analysisBlocked: analysis.blocked,
    studio,
    actionBusy: actingBusy,
  });

  const coverOf = (file: FileRecord) => ({
    isEffective: file.id === asset.coverFileId,
    isChosen: asset.coverIsChosen && file.id === asset.coverFileId,
  });

  const noneEligible = eligible.length === 0;
  const openDialog = (kind: 'tags' | 'role') => {
    setDialogError(null);
    setDialog(kind);
  };

  return (
    <div ref={containerRef} className="flex min-h-0 flex-1 flex-col gap-3 pt-4">
      {importVersion > clearedImportVersion &&
        (hasFilters(filters) || filters.query.trim() !== '' || fileSets.selectedId !== '') && (
          <div>
            <button
              type="button"
              className={BUTTON}
              title="Clears file filters"
              onClick={() => {
                setFilters(NO_FILE_FILTERS);
                fileSets.choose('');
                setClearedImportVersion(importVersion);
              }}
            >
              {IMPORT_CLEAR_FILTERS_LABEL}
            </button>
          </div>
        )}
      {error !== null && (
        <p role="alert" className={ALERT}>
          {error}
        </p>
      )}
      {result !== null && (
        <ResultStrip title={result.title} failures={result.failures} onDismiss={() => setResult(null)} />
      )}
      <FileSetBar
        sets={fileSets}
        onChoose={(id) => {
          fileSets.choose(id);
          setSelection(NO_SELECTION);
          closeDetail();
        }}
      />
      <SelectionBar count={selection.selected.size} onClear={() => setSelection(NO_SELECTION)}>
        <button
          type="button"
          className={BUTTON}
          disabled={noneEligible || actingBusy}
          onClick={() => fileSets.startAdding(eligibleIds)}
        >
          Add to file set
        </button>
        {fileSets.selected !== null && (
          <button
            type="button"
            className={BUTTON}
            disabled={noneEligible || actingBusy}
            onClick={() => {
              void fileSets.removeFiles(eligibleIds);
            }}
          >
            Remove from this set
          </button>
        )}
        <button
          type="button"
          className={BUTTON}
          disabled={noneEligible || actingBusy}
          title={noneEligible ? NONE_ELIGIBLE : undefined}
          onClick={() => openDialog('tags')}
        >
          Add tags
        </button>
        <SelectionAnalysisButtons analysis={analysis} selection={selection} />
        <AddToTrainingSetButton action={addToSet} files={[...selection.selected.values()]} busy={actingBusy} />
        <button
          type="button"
          className={BUTTON}
          disabled={noneEligible || actingBusy}
          title={noneEligible ? NONE_ELIGIBLE : undefined}
          onClick={() => openDialog('role')}
        >
          Set role
        </button>
        <button
          type="button"
          className={BUTTON}
          disabled={noneEligible || actingBusy}
          title="The files are kept and move to the inbox"
          onClick={() => void detachSelected()}
        >
          Detach
        </button>
        <button type="button" className={BUTTON} title={DELETE_SELECTION_TITLE} onClick={deleteSelected}>
          {DELETE_LABEL}
        </button>
      </SelectionBar>
      <FileBrowser
        scope={{ kind: 'asset', assetId: asset.id }}
        fileSetId={fileSets.selectedId || undefined}
        filters={filters}
        onFiltersChange={setFilters}
        showRoleFilter
        view={view}
        onViewChange={setView}
        selection={selection}
        onSelectionChange={setSelection}
        reloadToken={reloadToken}
        coverFileId={asset.coverFileId}
        onOpen={openDetail}
        menuItems={(file) => [
          {
            label: 'Add to file set',
            disabled: actingBusy || file.status !== 'complete',
            onSelect: () => fileSets.startAdding([file.id]),
          },
          ...(fileSets.selected === null
            ? []
            : [
                {
                  label: 'Remove from this set',
                  disabled: actingBusy,
                  onSelect: () => {
                    void fileSets.removeFiles([file.id]);
                  },
                },
              ]),
          ...fileMenuItems(file, {
            cover: coverOf(file),
            onDetails: () => openDetail(file),
            onSetCover: (fileId) => reported(() => setCover(fileId))(),
            onDetach: reported(() => detach(file)),
            ...fileActions(file),
            onError: setError,
            onDelete: reported(() => remove(file)),
          }),
        ]}
        onDeleteKey={() => {
          deleteSelected();
        }}
        analysis={{
          onAnalyseAll: (filter) => analysis.start({ kind: 'fileFilter', filter }),
          onCaptionAll: (filter) => analysis.captionStart({ kind: 'fileFilter', filter }),
          blocked: analysis.blocked,
        }}
        emptyText={
          fileSets.selectedId === '' ? 'No files' : 'This set is empty. Go back to all files to add a selection.'
        }
        emptyAction={
          onImport === undefined || fileSets.selectedId !== '' ? undefined : (
            <EmptyImportAction onImport={onImport} disabled={importDisabled} />
          )
        }
        onTotal={(total) => {
          if (total !== null && unfiltered) onCountChange(total);
        }}
        viewer={{
          fileId: detail?.id ?? null,
          onView: (file) => (file === null ? closeDetail() : detailDialog.show(file)),
          render: (list) =>
            detail !== null && (
              <FileDetailDialog
                file={detail}
                setsToken={addToSet.addedToken}
                asset={{ id: asset.id, name: asset.name, tags: asset.tags }}
                actions={{
                  cover: coverOf(detail),
                  onSetCover: setCover,
                  onDetach: () => detach(detail),
                  ...fileActions(detail),
                  onError: setError,
                  onDelete: () => remove(detail),
                }}
                roleControl={
                  <div className="flex flex-col gap-2">
                    <FileRoleSelect file={detail} onChanged={fileChanged} fullWidth />
                    <button
                      type="button"
                      className={BUTTON}
                      disabled={actingBusy || detail.status !== 'complete'}
                      onClick={() => fileSets.startAdding([detail.id])}
                    >
                      Add to file set
                    </button>
                  </div>
                }
                onFileChange={fileChanged}
                onMeasured={detailDialog.setDimensions}
                list={list}
                onClose={closeDetail}
              />
            ),
        }}
      />
      {analysis.dialogs}
      {addToSet.dialog}
      <FileSetDialogs sets={fileSets} />

      <AddTagsDialog
        open={dialog === 'tags'}
        files={eligible}
        onChangeTag={changeTags}
        onClose={() => setDialog(null)}
      />

      <SetRoleDialog
        open={dialog === 'role'}
        role={batchRole}
        onRoleChange={setBatchRole}
        busy={actingBusy}
        error={dialogError}
        onApply={() => void applyRole()}
        onClose={() => setDialog(null)}
      />
    </div>
  );
}

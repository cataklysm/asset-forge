import { useEffect, useRef, useState, type MutableRefObject, type RefObject, type SetStateAction } from 'react';
import type { FileRecord, TagAssignment } from '@assetforge/contracts';
import { describeError } from '../api';
import { SelectionAnalysisButtons, type AnalysisDialogs } from '../components/AnalysisDialogs';
import { AddTagsDialog } from '../components/AssetBatchDialogs';
import { FileBrowser, type ViewerList } from '../components/FileBrowser';
import { FileDetailDialog } from '../components/FileDetailDialog';
import { FileRoleSelect } from '../components/FileRoleControls';
import { ResultStrip, type BatchResult } from '../components/ResultStrip';
import { AddToTrainingSetButton } from '../components/AddToTrainingSetButton';
import { SelectionBar } from '../components/SelectionBar';
import { useAddToTrainingSet, type AddToTrainingSet } from '../use-add-to-training-set';
import { fileMenuItems, type FileActionContext } from '../file-actions';
import { ALL_FILES, galleryAssetFilter, galleryFileFilters, type GalleryFilesState } from '../gallery-file-view';
import { useExclusiveGuard } from '../hooks/useExclusiveGuard';
import { useAssetTags } from '../hooks/useAssetTags';
import { useFileDialog } from '../hooks/useFileDialog';
import type { ViewPosition } from '../hooks/useVirtualRows';
import { DELETE_LABEL, DELETE_SELECTION_TITLE } from '../labels';
import type { AssetFilters } from '../list-state';
import { eligibleFiles, NO_SELECTION, NONE_ELIGIBLE, type FileSelection } from '../selection';
import { useStudio } from '../studio-session';
import { renameInRecord } from '../tag-rename';
import { useRenamed, useTags } from '../tags-context';
import { useTrash } from '../trash-context';
import { useFileDelete, useFilesDeleted } from '../file-delete-context';
import { ALERT, BUTTON } from '../ui';
import {
  changeSelectedTags,
  fileRecordChanged,
  trashOne,
  trashSelected,
  type GalleryFileActionDependencies,
} from './gallery-file-actions';

// The body of the gallery's file view: the matching files of all assets in the file browser, each with a link to its
// asset, with the selection bar and the file detail dialog. The filters and the analysis dialogs are the gallery's.

/** What the file view does when the gallery's analysis dialogs change something or leave for the settings. */
export interface FileViewAnalysisHandlers {
  /** A proposal was accepted or discarded: the files are read again. */
  onChanged(): void;
  /** The settings screen opens: the file detail dialog closes. */
  onLeave(): void;
}

/** The props of the file view. */
interface Props {
  /** The gallery filters; a file kind is chosen. */
  filters: AssetFilters;
  /** The search as debounced and trimmed. */
  query: string;
  /** View, position and selection; kept by the shell so that they survive navigation. */
  files: GalleryFilesState;
  /** Changes the kept state. */
  onFilesChange(change: SetStateAction<GalleryFilesState>): void;
  /** Opens an asset. */
  onOpen(assetId: string): void;
  /** Receives the number of matching files; null while unknown. */
  onTotal(total: number | null): void;
  /** Receives whether the file list loads in the background. */
  onBusy(busy: boolean): void;
  /** The gallery's analysis dialogs; the gallery renders them and reports a started run. */
  analysis: AnalysisDialogs;
  /** Where the file view hands its handlers for the gallery's analysis dialogs while it is mounted. */
  analysisHandlers: MutableRefObject<FileViewAnalysisHandlers | null>;
}

/** What the parts of the file view share. */
interface Model extends GalleryFileActionDependencies {
  props: Props;
  containerRef: RefObject<HTMLDivElement | null>;
  positionRef: MutableRefObject<ViewPosition | null>;
  /** Set once an asset was opened from here: leaving that way keeps the opened index. */
  opened: MutableRefObject<boolean>;
  detail: ReturnType<typeof useFileDialog>;
  analysis: AnalysisDialogs;
  addToSet: AddToTrainingSet;
  studio: ReturnType<typeof useStudio>;
  /** The own tags of the shown file's asset. */
  assetTags: readonly TagAssignment[];
  error: string | null;
  result: BatchResult | null;
  reloadToken: number;
}

/**
 * Leaving the file view another way than by opening an asset keeps the scroll offset and forgets the opened index.
 *
 * @param model the position, the opened flag and the kept state's change
 */
function useKeptPosition(model: Model): void {
  const latest = useRef(model);
  latest.current = model;
  useEffect(
    () => () => {
      const { opened, positionRef, props } = latest.current;
      const position = positionRef.current;
      if (opened.current || position === null) return;
      props.onFilesChange((current) => ({ ...current, scrollOffset: position.scrollOffset, openedIndex: null }));
    },
    [],
  );
}

/**
 * Hands the file view's handlers for the gallery's analysis dialogs to the gallery while the view is mounted.
 *
 * @param target where the gallery reads them
 * @param handlers the handlers of this render
 */
function useAnalysisHandlers(
  target: MutableRefObject<FileViewAnalysisHandlers | null>,
  handlers: FileViewAnalysisHandlers,
): void {
  useEffect(() => {
    target.current = handlers;
  });
  useEffect(
    () => () => {
      target.current = null;
    },
    [target],
  );
}

/**
 * The state of the file view and the ways to change it.
 *
 * @param props the screen's props
 * @returns the shared model
 */
function useGalleryFiles(props: Props): Model {
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<BatchResult | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const positionRef = useRef<ViewPosition | null>(null);
  const opened = useRef(false);
  const detail = useFileDialog(containerRef);
  const acting = useExclusiveGuard();
  const trash = useTrash();
  const reload = () => setReloadToken((token) => token + 1);
  useAnalysisHandlers(props.analysisHandlers, { onChanged: reload, onLeave: () => detail.close() });
  // The shell renames the kept selection; the shown file is a copy only this screen holds.
  useRenamed((change) => {
    if (detail.file !== null) detail.update(renameInRecord(detail.file, change));
  });
  const setSelection = (change: SetStateAction<FileSelection>) =>
    props.onFilesChange((current) => ({
      ...current,
      selection: typeof change === 'function' ? change(current.selection) : change,
    }));
  const model: Model = {
    ...{
      props,
      containerRef,
      positionRef,
      opened,
      detail,
      analysis: props.analysis,
      addToSet: useAddToTrainingSet(),
      studio: useStudio(),
    },
    assetTags: useAssetTags(detail.file?.assetId ?? null),
    ...{ error, result, reloadToken, acting, setSelection, reload, setResult, setError },
    refreshTrash: trash.refresh,
    fileDelete: useFileDelete(),
  };
  useFilesDeleted(reload);
  useKeptPosition(model);
  return model;
}

/**
 * Opens a file's asset; the shell keeps where the list was and which file the link belonged to.
 *
 * @param model the position, the opened flag and the props
 * @param index the file's index in the list
 * @param assetId the asset
 */
function openAsset(model: Model, index: number, assetId: string): void {
  const { props, positionRef } = model;
  model.opened.current = true;
  props.onFilesChange((current) => ({
    ...current,
    scrollOffset: positionRef.current?.scrollOffset ?? current.scrollOffset,
    openedIndex: index,
  }));
  props.onOpen(assetId);
}

/**
 * The analysis, studio and error entries of a file's menu and dialog.
 *
 * @param model the analysis dialogs, the studio and the error strip
 * @param file the file
 * @returns the entries
 */
function fileActionsOf(model: Model, file: FileRecord): FileActionContext {
  const { analysis } = model;
  return {
    cover: null,
    onAnalyse: () => analysis.analyseFiles([file]),
    onReviewTags: () => analysis.review(file),
    onImageToPrompt: () => analysis.prompt(file),
    onCaption: () => analysis.captionFiles([file]),
    onAddToTrainingSet: () => model.addToSet.start([file]),
    analysisBlocked: analysis.blocked,
    studio: model.studio,
    onError: model.setError,
    actionBusy: model.acting.busy,
  };
}

/**
 * The tile menu of a file.
 *
 * @param model the dialogs and the actions
 * @param file the file
 * @returns the menu's items
 */
function menuItemsOf(model: Model, file: FileRecord) {
  return fileMenuItems(file, {
    ...fileActionsOf(model, file),
    onDetails: () => model.detail.open(file),
    onDelete: () => {
      model.setError(null);
      trashOne(model, file).catch((caught: unknown) => model.setError(describeError(caught)));
    },
  });
}

/**
 * The file detail dialog over the file list, with the file's asset as a link.
 *
 * @param props the model, the shown file and the list it browses
 * @returns the dialog
 */
function GalleryFileDialog({ model, file, list }: { model: Model; file: FileRecord; list: ViewerList }) {
  const { detail } = model;
  const changed = (record: FileRecord) => {
    detail.update(record);
    fileRecordChanged(model, record);
  };
  return (
    <FileDetailDialog
      file={file}
      setsToken={model.addToSet.addedToken}
      asset={file.assetId === null ? null : { id: file.assetId, name: file.assetName ?? '', tags: model.assetTags }}
      onOpenAsset={(assetId) => openAsset(model, list.index, assetId)}
      actions={{ ...fileActionsOf(model, file), onDelete: () => trashOne(model, file) }}
      roleControl={<FileRoleSelect file={file} onChanged={changed} fullWidth />}
      onFileChange={changed}
      onMeasured={detail.setDimensions}
      list={list}
      onClose={detail.close}
    />
  );
}

/**
 * The selection bar with Add tags, the analysis entries and Delete.
 *
 * @param props the model
 * @returns the bar and the Add tags dialog
 */
function GallerySelectionBar({ model }: { model: Model }) {
  const [tagging, setTagging] = useState(false);
  const { selection } = model.props.files;
  const eligible = eligibleFiles(selection);
  const eligibleIds = eligible.map((file) => file.id);
  return (
    <>
      <SelectionBar count={selection.selected.size} onClear={() => model.setSelection(NO_SELECTION)}>
        <button
          type="button"
          className={BUTTON}
          disabled={eligible.length === 0}
          title={eligible.length === 0 ? NONE_ELIGIBLE : undefined}
          onClick={() => setTagging(true)}
        >
          Add tags
        </button>
        <SelectionAnalysisButtons analysis={model.analysis} selection={selection} />
        <AddToTrainingSetButton action={model.addToSet} files={[...selection.selected.values()]} />
        <button
          type="button"
          className={BUTTON}
          title={DELETE_SELECTION_TITLE}
          onClick={() => trashSelected(model, selection)}
        >
          {DELETE_LABEL}
        </button>
      </SelectionBar>
      {model.addToSet.dialog}
      <AddTagsDialog
        open={tagging}
        files={eligible}
        onChangeTag={(channel, name) => changeSelectedTags(model, eligibleIds, channel, name)}
        onClose={() => setTagging(false)}
      />
    </>
  );
}

/**
 * The file browser over the files of all assets.
 *
 * @param props the model
 * @returns the browser
 */
function GalleryFileBrowser({ model }: { model: Model }) {
  const { props, detail } = model;
  const { files, filters } = props;
  const { renameToken } = useTags();
  const shown = detail.file;
  return (
    <FileBrowser
      scope={ALL_FILES}
      filters={galleryFileFilters(filters)}
      onFiltersChange={() => {}}
      showRoleFilter
      view={files.view}
      onViewChange={(view) => props.onFilesChange((current) => ({ ...current, view }))}
      restore={{ scrollOffset: files.scrollOffset, index: files.openedIndex, focus: files.openedIndex !== null }}
      positionRef={model.positionRef}
      selection={files.selection}
      onSelectionChange={model.setSelection}
      reloadToken={model.reloadToken + renameToken}
      onOpen={detail.open}
      menuItems={(file) => menuItemsOf(model, file)}
      onDeleteKey={() => trashSelected(model, files.selection)}
      emptyText="No files"
      onTotal={props.onTotal}
      onBusy={props.onBusy}
      acrossAssets={{
        assetFilter: galleryAssetFilter(filters, props.query),
        onOpenAsset: (file, index) => {
          if (file.assetId !== null) openAsset(model, index, file.assetId);
        },
      }}
      viewer={{
        fileId: shown?.id ?? null,
        onView: (file) => (file === null ? detail.close() : detail.show(file)),
        render: (list) => shown !== null && <GalleryFileDialog model={model} file={shown} list={list} />,
      }}
    />
  );
}

/**
 * The gallery's file view.
 *
 * @param props the filters, the kept state and the shell's callbacks
 * @returns the strips, the selection bar, the file list and the file detail dialog
 */
export function GalleryFiles(props: Props) {
  const model = useGalleryFiles(props);
  return (
    <div ref={model.containerRef} className="flex min-h-0 flex-1 flex-col gap-3">
      {model.error !== null && (
        <p role="alert" className={ALERT}>
          {model.error}
        </p>
      )}
      {model.result !== null && (
        <ResultStrip
          title={model.result.title}
          failures={model.result.failures}
          onDismiss={() => model.setResult(null)}
        />
      )}
      <GallerySelectionBar model={model} />
      <GalleryFileBrowser model={model} />
    </div>
  );
}

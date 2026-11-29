import { useRef, useState, type Dispatch, type RefObject, type SetStateAction } from 'react';
import type { FileRecord } from '@assetforge/contracts';
import { call, describeError } from '../api';
import { chunksOf } from '../batch-chunks';
import { fileMenuItems } from '../file-actions';
import { useFileDialog } from '../hooks/useFileDialog';
import { NO_TRAINING_SET_FILES_TEXT, REMOVE_FROM_SET_LABEL, REMOVE_FROM_SET_TITLE } from '../labels/training-sets';
import { NO_FILE_FILTERS, type AssetView, type FileFilters } from '../list-state';
import { dropSelected, NO_SELECTION, refreshSelected, type FileSelection } from '../selection';
import { useTags } from '../tags-context';
import { BUTTON } from '../ui';
import { FileBrowser } from './FileBrowser';
import { FileDetailDialog } from './FileDetailDialog';
import { SelectionBar } from './SelectionBar';

// The members of one training set: the file browser, its detail dialog and Remove from set.

/** The props of `TrainingSetMembers`. */
interface MembersProps {
  setId: string;
  /** Raised after the members changed, so the counts are read again. */
  onChanged(): void;
  onError(message: string | null): void;
}

/** What removing the selected members needs. */
interface RemoveRequest {
  setId: string;
  selection: FileSelection;
  setSelection: Dispatch<SetStateAction<FileSelection>>;
  setReloadToken: Dispatch<SetStateAction<number>>;
  onChanged(): void;
  onError(message: string | null): void;
}

/**
 * Removes the selected files from the set and reloads the list.
 *
 * @param request the set, the selection and the callbacks
 * @returns nothing; resolves when the request is answered
 */
async function removeSelected(request: RemoveRequest): Promise<void> {
  const { setId, selection, setSelection, setReloadToken, onChanged, onError } = request;
  const fileIds = [...selection.selected.keys()];
  if (fileIds.length === 0) return;
  onError(null);
  try {
    for (const chunk of chunksOf(fileIds)) await call('trainingSets:removeFiles', { setId, fileIds: chunk });
    setSelection((current) => dropSelected(current, fileIds));
    setReloadToken((token) => token + 1);
    onChanged();
  } catch (failure) {
    onError(describeError(failure));
  }
}

/** The props of the detail dialog of a member. */
interface DetailProps {
  file: FileRecord;
  list: Parameters<typeof FileDetailDialog>[0]['list'];
  detail: ReturnType<typeof useFileDialog>;
  setSelection: Dispatch<SetStateAction<FileSelection>>;
  onError(message: string | null): void;
}

/**
 * The file detail dialog of the member that is open.
 *
 * @param props the file, the viewer list and the callbacks
 * @returns the dialog
 */
function MemberDetail({ file, list, detail, setSelection, onError }: DetailProps) {
  return (
    <FileDetailDialog
      file={file}
      asset={null}
      actions={{ cover: null, onError }}
      roleControl={null}
      onFileChange={(changed) => {
        detail.update(changed);
        setSelection((current) => refreshSelected(current, [changed]));
      }}
      onMeasured={detail.setDimensions}
      list={list}
      onClose={detail.close}
    />
  );
}

/** The props of the browser. */
interface BrowserProps extends MembersProps {
  selection: FileSelection;
  setSelection: Dispatch<SetStateAction<FileSelection>>;
  reloadToken: number;
  containerRef: RefObject<HTMLDivElement | null>;
}

/**
 * The file browser over the members with its viewer.
 *
 * @param props the set, the selection and the callbacks
 * @returns the browser
 */
function MemberBrowser({ setId, onError, selection, setSelection, reloadToken, containerRef }: BrowserProps) {
  const [view, setView] = useState<AssetView>('grid');
  const [filters, setFilters] = useState<FileFilters>(NO_FILE_FILTERS);
  const detail = useFileDialog(containerRef);
  const shown = detail.file;
  return (
    <FileBrowser
      scope={{ kind: 'trainingSet', setId }}
      filters={filters}
      onFiltersChange={setFilters}
      showRoleFilter={false}
      view={view}
      onViewChange={setView}
      selection={selection}
      onSelectionChange={setSelection}
      reloadToken={reloadToken}
      onOpen={detail.open}
      menuItems={(file: FileRecord) =>
        fileMenuItems(file, { cover: null, onDetails: () => detail.open(file), onError })
      }
      emptyText={NO_TRAINING_SET_FILES_TEXT}
      viewer={{
        fileId: shown?.id ?? null,
        onView: (file) => (file === null ? detail.close() : detail.show(file)),
        render: (list) =>
          shown !== null && (
            <MemberDetail file={shown} list={list} detail={detail} setSelection={setSelection} onError={onError} />
          ),
      }}
    />
  );
}

/**
 * The file browser over the members of the set with its detail dialog, and the selection bar with Remove from set.
 *
 * @param props the set and the callbacks
 * @returns the members
 */
export function TrainingSetMembers(props: MembersProps) {
  const [selection, setSelection] = useState<FileSelection>(NO_SELECTION);
  const [reloadToken, setReloadToken] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const { renameToken } = useTags();
  const remove = () => void removeSelected({ ...props, selection, setSelection, setReloadToken });
  return (
    <div ref={containerRef} className="flex min-h-0 flex-1 flex-col gap-3">
      <SelectionBar count={selection.selected.size} onClear={() => setSelection(NO_SELECTION)}>
        <button type="button" className={BUTTON} title={REMOVE_FROM_SET_TITLE} onClick={remove}>
          {REMOVE_FROM_SET_LABEL}
        </button>
      </SelectionBar>
      <MemberBrowser
        {...props}
        selection={selection}
        setSelection={setSelection}
        reloadToken={renameToken + reloadToken}
        containerRef={containerRef}
      />
    </div>
  );
}

import { useCallback, useState, type SetStateAction } from 'react';
import { NO_GALLERY_FILES, type GalleryFilesState } from '../gallery-file-view';
import {
  NO_FILE_FILTERS,
  NO_FILTERS,
  NO_PROJECT_FILTERS,
  renameInFilters,
  type AssetListState,
  type AssetTab,
  type InboxListState,
  type ProjectListState,
  type TrashListState,
} from '../list-state';
import { NO_SELECTION } from '../selection';
import { renameInSelection, type TagRename } from '../tag-rename';

/** The member page of the project screen shown last. */
export interface MemberPageState {
  /** The project, or null before one was shown. */
  projectId: string | null;
  /** The offset of the shown member page. */
  offset: number;
}

/** The list state of the workspace screens, kept while the user navigates. */
export interface ShellState {
  assetList: AssetListState;
  /** The gallery's file view: view, position and selection, kept beside the asset list. */
  galleryFiles: GalleryFilesState;
  projectList: ProjectListState;
  inboxList: InboxListState;
  trashList: TrashListState;
  assetTab: AssetTab;
  memberPage: MemberPageState;
}

/** The state of a newly opened workspace. */
const INITIAL_SHELL: ShellState = {
  assetList: { filters: NO_FILTERS, scrollOffset: 0, openedIndex: null, selectedId: null, selection: NO_SELECTION },
  galleryFiles: NO_GALLERY_FILES,
  projectList: { filters: NO_PROJECT_FILTERS, scrollOffset: 0, openedIndex: null, selectedId: null },
  inboxList: { filters: NO_FILE_FILTERS, scrollOffset: 0 },
  trashList: { filters: NO_FILE_FILTERS, scrollOffset: 0 },
  assetTab: 'files',
  memberPage: { projectId: null, offset: 0 },
};

/** What `useShellState` hands out: the state, one setter per part and the rename of filter tags. */
interface ShellStateHandle {
  shell: ShellState;
  setAssetList(assetList: AssetListState): void;
  /** Takes a new file view state or a function of the current one. Stable. */
  setGalleryFiles(change: SetStateAction<GalleryFilesState>): void;
  setProjectList(projectList: ProjectListState): void;
  setInboxList(inboxList: InboxListState): void;
  setTrashList(trashList: TrashListState): void;
  setAssetTab(assetTab: AssetTab): void;
  setMemberPage(memberPage: MemberPageState): void;
  /** A renamed tag in the filters of every list, mounted or not; the lists reload themselves. Stable. */
  renameInShell(change: TagRename): void;
}

/**
 * A renamed tag in the filters of one list.
 *
 * @param list the list state
 * @param change the finished rename
 * @returns a copy with renamed filters, or `list` itself when they are unchanged
 */
function renameInList<S extends { filters: { tagNames: string[] } }>(list: S, change: TagRename): S {
  const filters = renameInFilters(list.filters, change);
  return filters === list.filters ? list : { ...list, filters };
}

/**
 * A renamed tag in the kept selection of the gallery's file view, mounted or not.
 *
 * @param files the file view state
 * @param change the finished rename
 * @returns a copy with renamed records, or `files` itself when nothing changed
 */
function renameInGalleryFiles(files: GalleryFilesState, change: TagRename): GalleryFilesState {
  const selection = renameInSelection(files.selection, change);
  return selection === files.selection ? files : { ...files, selection };
}

/**
 * The list state of the workspace screens; it lives in the shell so it survives navigation and is dropped with the workspace.
 *
 * @returns the state, its setters and the rename of filter tags
 */
export function useShellState(): ShellStateHandle {
  const [shell, setShell] = useState<ShellState>(INITIAL_SHELL);
  const setAssetList = (assetList: AssetListState) => setShell((current) => ({ ...current, assetList }));
  const setGalleryFiles = useCallback(
    (change: SetStateAction<GalleryFilesState>) =>
      setShell((current) => ({
        ...current,
        galleryFiles: typeof change === 'function' ? change(current.galleryFiles) : change,
      })),
    [],
  );
  const setProjectList = (projectList: ProjectListState) => setShell((current) => ({ ...current, projectList }));
  const setInboxList = (inboxList: InboxListState) => setShell((current) => ({ ...current, inboxList }));
  const setTrashList = (trashList: TrashListState) => setShell((current) => ({ ...current, trashList }));
  const setAssetTab = (assetTab: AssetTab) => setShell((current) => ({ ...current, assetTab }));
  const setMemberPage = (memberPage: MemberPageState) => setShell((current) => ({ ...current, memberPage }));

  const renameInShell = useCallback((change: TagRename) => {
    setShell((current) => ({
      ...current,
      assetList: renameInList(current.assetList, change),
      galleryFiles: renameInGalleryFiles(current.galleryFiles, change),
      projectList: renameInList(current.projectList, change),
      inboxList: renameInList(current.inboxList, change),
      trashList: renameInList(current.trashList, change),
    }));
  }, []);

  return {
    shell,
    setAssetList,
    setGalleryFiles,
    setProjectList,
    setInboxList,
    setTrashList,
    setAssetTab,
    setMemberPage,
    renameInShell,
  };
}

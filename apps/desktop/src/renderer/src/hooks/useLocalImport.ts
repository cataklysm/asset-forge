import { useEffect, useRef, useState, type RefObject } from 'react';
import { LOCAL_IMPORT_SOURCES_MAX, type FileTarget, type ImportResult } from '@assetforge/contracts';
import { call, describeError } from '../api';
import { useZipChoice } from '../components/ZipChoiceDialog';
import { useImportProgress, useImportReload } from '../import-progress';
import {
  DROP_FILES_INVALID_MESSAGE,
  IMPORT_BUSY_MESSAGE,
  IMPORT_UNAVAILABLE_MESSAGE,
  tooManyImportFiles,
} from '../labels';
import { useStorageAvailable } from '../storage-context';

/** The local import state, independent of source picker or drop. */
type ImportStage = 'idle' | 'picking' | 'deciding' | 'importing' | 'settled';

/** The current screen's destination and outcome callbacks. */
interface Options {
  target: FileTarget | null;
  destinationName: string;
  onError(message: string | null): void;
  onResult(results: ImportResult[], cancelled: boolean): void;
  onRefresh(): void;
}

/** Hook-owned lifetime, guards and observers shared with module-level batch operations. */
interface LocalImportState {
  latest: RefObject<Options>;
  held: RefObject<boolean>;
  mounted: RefObject<boolean>;
  available: RefObject<boolean>;
  cancelRequested: RefObject<boolean>;
  choose: ReturnType<typeof useZipChoice>['choose'];
  setStage(stage: ImportStage): void;
  completed(): void;
}

/** One accepted batch, with an immutable destination and live lifetime/cancellation checks. */
interface ImportRun {
  options: Options;
  current(): boolean;
  stage(stage: ImportStage): void;
  choose: LocalImportState['choose'];
  cancelled(): boolean;
}

/**
 * Resolves only native disk paths, without copying file contents through the renderer.
 * @param files dropped disk files
 * @returns their paths
 * @throws a fixed error when any File is synthetic or cannot be resolved
 */
function droppedPaths(files: File[]): string[] {
  try {
    return window.assetForge.getDroppedPaths(files);
  } catch {
    throw new Error(DROP_FILES_INVALID_MESSAGE);
  }
}

/**
 * Resolves sources, asks once about archives and invokes the existing import contract.
 * @param run the captured batch
 * @param files dropped files; undefined opens the native picker
 * @returns resolves when the import or choice settles
 */
async function importLocalFiles(run: ImportRun, files?: File[]): Promise<void> {
  const sourcePaths = files === undefined ? await call('dialog:pickFiles', {}) : droppedPaths(files);
  if (!run.current() || sourcePaths.length === 0) return;
  if (sourcePaths.length > LOCAL_IMPORT_SOURCES_MAX) throw new Error(tooManyImportFiles(LOCAL_IMPORT_SOURCES_MAX));
  run.stage('deciding');
  const unpackArchives = await run.choose(sourcePaths, {
    name: run.options.destinationName,
    role: run.options.target?.role,
  });
  if (unpackArchives === null || !run.current()) return;
  run.stage('importing');
  const results = await call('files:import', {
    sourcePaths,
    ...(run.options.target === null ? {} : { target: run.options.target }),
    unpackArchives,
  });
  if (!run.current()) return;
  run.options.onResult(results, run.cancelled());
  run.options.onRefresh();
}

/**
 * Captures destination and callbacks before the picker or ZIP question can yield.
 * @param state live guard and progress owners
 * @returns the batch snapshot
 */
function captureRun(state: LocalImportState): ImportRun {
  const options = {
    ...state.latest.current,
    target: state.latest.current.target === null ? null : { ...state.latest.current.target },
  };
  return {
    options: {
      ...options,
      onResult: (results, cancelled) => {
        if (results.some((result) => result.file?.status === 'complete')) state.completed();
        options.onResult(results, cancelled);
      },
    },
    current: () =>
      state.mounted.current &&
      state.available.current &&
      state.latest.current.target?.assetId === options.target?.assetId,
    stage: (next) => {
      if (next === 'importing') state.cancelRequested.current = false;
      state.setStage(next);
    },
    choose: state.choose,
    cancelled: () => state.cancelRequested.current,
  };
}

/**
 * Validates activation without accepting a second batch or silently truncating one.
 * @param state guards and screen callbacks
 * @param files dropped files, or undefined for the picker
 * @returns whether a batch can start
 */
function canStart(state: LocalImportState, files?: File[]): boolean {
  let error: string | null = null;
  if (!state.available.current) error = IMPORT_UNAVAILABLE_MESSAGE;
  else if (state.held.current) error = IMPORT_BUSY_MESSAGE;
  else if (files !== undefined && files.length > LOCAL_IMPORT_SOURCES_MAX)
    error = tooManyImportFiles(LOCAL_IMPORT_SOURCES_MAX);
  if (error !== null) state.latest.current.onError(error);
  return error === null;
}

/**
 * Runs one accepted batch and releases its guard after every outcome, including cancellation.
 * @param state hook-owned lifetime, guards and callbacks
 * @param files dropped files; undefined opens the picker
 * @returns settles after the existing import or choice
 */
async function startLocalImport(state: LocalImportState, files?: File[]): Promise<void> {
  if (!canStart(state, files)) return;
  state.held.current = true;
  state.cancelRequested.current = false;
  const run = captureRun(state);
  run.options.onError(null);
  run.stage(files === undefined ? 'picking' : 'deciding');
  try {
    await importLocalFiles(run, files);
  } catch (error) {
    if (run.current())
      run.options.onError(
        error instanceof Error &&
          [DROP_FILES_INVALID_MESSAGE, tooManyImportFiles(LOCAL_IMPORT_SOURCES_MAX)].includes(error.message)
          ? error.message
          : describeError(error),
      );
  } finally {
    state.held.current = false;
    if (state.mounted.current) state.setStage('settled');
  }
}

/**
 * One local batch at a time, shared by asset and inbox and by picker and drop.
 * @param options the current screen's target and outcome callbacks
 * @returns source actions, progress, busy state and ZIP dialog
 */
export function useLocalImport(options: Options) {
  const available = useStorageAvailable();
  const availability = useRef(available);
  availability.current = available;
  const [completed, setCompleted] = useState(0);
  const [stage, setStage] = useState<ImportStage>('idle');
  const held = useRef(false);
  const mounted = useRef(true);
  const latest = useRef(options);
  latest.current = options;
  const zip = useZipChoice();
  const progress = useImportProgress(stage === 'importing');
  const cancelRequested = useRef(false);
  cancelRequested.current = progress.cancelRequested;
  useImportReload(stage === 'importing', progress.progress, options.onRefresh);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const state: LocalImportState = {
    latest,
    held,
    mounted,
    available: availability,
    cancelRequested,
    choose: zip.choose,
    setStage,
    completed: () => setCompleted((count) => count + 1),
  };
  return {
    busy: stage !== 'idle' && stage !== 'settled',
    completed,
    stage,
    progress,
    dialog: zip.dialog,
    pick: () => startLocalImport(state),
    drop: (files: File[]) => startLocalImport(state, files),
  };
}

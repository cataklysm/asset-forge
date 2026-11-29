import { useEffect, useRef, useState } from 'react';
import { LOCAL_IMPORT_SOURCES_MAX, type FileTarget, type ImportResult } from '@assetforge/contracts';
import { call, describeError } from '../api';
import { useZipChoice } from '../components/ZipChoiceDialog';
import { useImportProgress, useImportReload } from '../import-progress';
import { DROP_FILES_INVALID_MESSAGE, IMPORT_BUSY_MESSAGE, IMPORT_UNAVAILABLE_MESSAGE, tooManyImportFiles } from '../labels';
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

/** One accepted batch, with an immutable destination and live lifetime/cancellation checks. */
interface ImportRun {
  options: Options;
  current(): boolean;
  stage(stage: ImportStage): void;
  choose: ReturnType<typeof useZipChoice>['choose'];
  cancelled(): boolean;
}

/**
 * Resolves the sources, asks once about archives and invokes the existing import contract.
 * @param run the captured batch
 * @param files dropped files; undefined opens the native picker
 * @returns resolves when the import or choice settles
 */
async function importLocalFiles(run: ImportRun, files?: File[]): Promise<void> {
  let sourcePaths: string[];
  if (files === undefined) sourcePaths = await call('dialog:pickFiles', {});
  else {
    try {
      sourcePaths = window.assetForge.getDroppedPaths(files);
    } catch {
      throw new Error(DROP_FILES_INVALID_MESSAGE);
    }
  }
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

  async function start(files?: File[]): Promise<void> {
    if (!available) { options.onError(IMPORT_UNAVAILABLE_MESSAGE); return; }
    if (held.current) {
      options.onError(IMPORT_BUSY_MESSAGE);
      return;
    }
    if (files !== undefined && files.length > LOCAL_IMPORT_SOURCES_MAX) {
      options.onError(tooManyImportFiles(LOCAL_IMPORT_SOURCES_MAX));
      return;
    }
    held.current = true;
    cancelRequested.current = false;
    const captured = { ...options, target: options.target === null ? null : { ...options.target } };
    const current = () => mounted.current && availability.current && latest.current.target?.assetId === captured.target?.assetId;
    options.onError(null);
    setStage(files === undefined ? 'picking' : 'deciding');
    try {
      await importLocalFiles(
        {
          options: { ...captured, onResult: (results, cancelled) => { if (results.some((result) => result.file?.status === 'complete')) setCompleted((count) => count + 1); captured.onResult(results, cancelled); } },
          current,
          stage: (next) => {
            if (next === 'importing') cancelRequested.current = false;
            setStage(next);
          },
          choose: zip.choose,
          cancelled: () => cancelRequested.current,
        },
        files,
      );
    } catch (error) {
      if (current())
        options.onError(
          error instanceof Error &&
            [DROP_FILES_INVALID_MESSAGE, tooManyImportFiles(LOCAL_IMPORT_SOURCES_MAX)].includes(error.message)
            ? error.message
            : describeError(error),
        );
    } finally {
      held.current = false;
      if (mounted.current) setStage('settled');
    }
  }

  return {
    busy: stage !== 'idle' && stage !== 'settled',
    completed,
    stage,
    progress,
    dialog: zip.dialog,
    pick: () => start(),
    drop: (files: File[]) => start(files),
  };
}

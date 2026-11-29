import { DROP_FILES_HINT } from '../labels';
import { useStorageAvailable } from '../storage-context';
import { BUTTON } from '../ui';

/**
 * Opens the shared source chooser from an empty file list with the same availability as its header button.
 * @param props the chooser callback and local import busy flag
 * @returns the drop hint and import action
 */
export function EmptyImportAction({ onImport, disabled = false }: { onImport(): void; disabled?: boolean }) {
  const available = useStorageAvailable();
  return (
    <div className="flex flex-col items-start gap-3">
      <p className="text-sm text-muted">{DROP_FILES_HINT}</p>
      <button type="button" className={BUTTON} disabled={disabled || !available} onClick={onImport}>
        Import…
      </button>
    </div>
  );
}

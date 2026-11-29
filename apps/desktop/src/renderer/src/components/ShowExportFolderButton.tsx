import { FolderOpen } from 'lucide-react';
import { call, describeError } from '../api';
import { OPEN_EXPORT_FOLDER_TITLE, SHOW_IN_FOLDER_LABEL } from '../labels/training-sets';
import { ICON_BUTTON } from '../ui';

/** The props of `ShowExportFolderButton`. */
interface Props {
  /** The succeeded export job. */
  jobId: string;
  /** The tab index inside a grid row with one tabbable row. */
  tabIndex: number;
  /** Receives the message when the folder cannot be opened. */
  onFailure(message: string): void;
}

/**
 * Opens the folder of a finished export. Only the job id is sent; the main process knows the folder.
 *
 * @param props the job, the tab index and the failure callback
 * @returns the icon button
 */
export function ShowExportFolderButton({ jobId, tabIndex, onFailure }: Props) {
  return (
    <button
      type="button"
      className={ICON_BUTTON}
      tabIndex={tabIndex}
      title={OPEN_EXPORT_FOLDER_TITLE}
      aria-label={SHOW_IN_FOLDER_LABEL}
      onClick={() => {
        call('jobs:showExportFolder', { jobId }).catch((error: unknown) => onFailure(describeError(error)));
      }}
    >
      <FolderOpen size={16} aria-hidden />
    </button>
  );
}

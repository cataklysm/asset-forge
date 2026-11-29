import { useState } from 'react';
import type { Asset } from '@assetforge/contracts';
import { call, describeError } from '../api';
import { useAssetOperation } from '../hooks/useAssetOperation';
import {
  CANCEL_LABEL,
  mergeCancelledLine,
  mergeDialogTitle,
  mergeFailedLine,
  mergeFilesLine,
  MERGE_LABEL,
  MERGE_PROGRESS_LABEL,
  MERGE_TITLE,
} from '../labels';
import { useTrash } from '../trash-context';
import { ALERT, BUTTON, MUTED } from '../ui';
import { AssetPicker } from './AssetPicker';
import { CountProgressView } from './CountProgressView';
import { Dialog } from './Dialog';

// The dialog that moves the files of one asset into another and trashes the first.

/** The props of `MergeAssetDialog`. */
interface Props {
  /** The asset that is merged away. */
  sourceId: string;
  /** Its name. */
  sourceName: string;
  /** Its number of files. */
  fileCount: number;
  /** Closes the dialog without merging. */
  onClose(): void;
  /** Called with the target once the merge finished completely. */
  onMerged(targetId: string): void;
}

/**
 * Picks the target asset, names what moves and merges. A partial result stays in the dialog with its count.
 *
 * @param props the source, its file count and the two callbacks
 * @returns the dialog
 */
export function MergeAssetDialog({ sourceId, sourceName, fileCount, onClose, onMerged }: Props) {
  const trash = useTrash();
  const [target, setTarget] = useState<Asset | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const operation = useAssetOperation(busy);

  /** Merges into the picked target. */
  async function merge() {
    if (target === null || busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await call('assets:merge', { sourceId, targetId: target.id });
      trash.refresh();
      if (result.merged) onMerged(target.id);
      else if (result.cancelled) setNotice(mergeCancelledLine(result.moved));
      else setError(mergeFailedLine(result.failed));
    } catch (caught) {
      setError(describeError(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open title={mergeDialogTitle(sourceName)} onClose={() => !busy && onClose()}>
      <div className="space-y-3">
        {error !== null && (
          <p role="alert" className={ALERT}>
            {error}
          </p>
        )}
        {notice !== null && (
          <p role="status" className={`text-sm ${MUTED}`}>
            {notice}
          </p>
        )}
        <AssetPicker excludeIds={[sourceId]} onPick={setTarget} fullWidth />
        {target !== null && <p className="text-sm text-text">{mergeFilesLine(fileCount, target.name)}</p>}
        {busy && (
          <CountProgressView
            done={operation.progress?.done ?? 0}
            total={operation.progress?.total ?? 0}
            cancelling={operation.cancelRequested || operation.progress?.cancelling === true}
            onCancel={operation.cancel}
            label={MERGE_PROGRESS_LABEL}
          />
        )}
        <div className="flex justify-end gap-2">
          {!busy && (
            <button type="button" className={BUTTON} onClick={onClose}>
              {CANCEL_LABEL}
            </button>
          )}
          <button
            type="button"
            className={BUTTON}
            title={MERGE_TITLE}
            disabled={target === null || busy}
            onClick={() => void merge()}
          >
            {MERGE_LABEL}
          </button>
        </div>
      </div>
    </Dialog>
  );
}

import { useState } from 'react';
import type { TrashedAsset } from '@assetforge/contracts';
import { call, describeError } from '../api';
import { useAssetOperation } from '../hooks/useAssetOperation';
import { CANCELLED_LINE, PURGE_LABEL, PURGE_PROGRESS_LABEL, purgeAssetFailedLine, purgeAssetTitle } from '../labels';
import { ConfirmDialog } from './ConfirmDialog';
import { CountProgressView } from './CountProgressView';

// The confirmation of deleting one trashed asset for good, with the progress of the purge while it runs.

/** The props of `PurgeAssetDialog`. */
interface Props {
  /** The asset to delete; null keeps the dialog closed. The dialog stays open until `onFinished`. */
  asset: TrashedAsset | null;
  /** The purge ended (or failed); `line` is what to show on the list, or null when the asset is gone. */
  onFinished(line: string | null): void;
  /** Cancel or Esc while nothing runs. */
  onCancel(): void;
}

/**
 * The result line of an `assets:purge` answer.
 *
 * @param result what the channel answered
 * @param result.purged whether the asset is gone
 * @param result.failed how many files could not be deleted
 * @param result.cancelled whether a cancel stopped the run
 * @returns the line, or null for a finished purge
 */
function purgeLine(result: { purged: boolean; failed: number; cancelled: boolean }): string | null {
  if (result.cancelled) return CANCELLED_LINE;
  return result.purged ? null : purgeAssetFailedLine(result.failed);
}

/**
 * Runs the purge of one asset and reports its line.
 *
 * @param assetId the asset
 * @returns the line to show, or null when the asset is gone
 */
async function runPurge(assetId: string): Promise<string | null> {
  try {
    return purgeLine(await call('assets:purge', { assetId }));
  } catch (caught) {
    return describeError(caught);
  }
}

/**
 * Starts the purge and reports its outcome once.
 *
 * @param target the asset
 * @param setBusy marks the dialog busy while the purge runs
 * @param onFinished receives the outcome line
 */
async function confirmPurge(
  target: TrashedAsset,
  setBusy: (busy: boolean) => void,
  onFinished: (line: string | null) => void,
): Promise<void> {
  setBusy(true);
  const line = await runPurge(target.id);
  setBusy(false);
  onFinished(line);
}

/**
 * Asks before the asset is deleted permanently; while the purge runs the question stays open and shows its
 * progress with Cancel.
 *
 * @param props the asset and the two callbacks
 * @returns the dialog
 */
export function PurgeAssetDialog({ asset, onFinished, onCancel }: Props) {
  const [busy, setBusy] = useState(false);
  const operation = useAssetOperation(busy);

  return (
    <ConfirmDialog
      open={asset !== null}
      title={asset === null ? '' : purgeAssetTitle(asset.name)}
      description="The asset and its files will be removed from disk. This cannot be undone."
      confirmLabel={PURGE_LABEL}
      busy={busy}
      onConfirm={() => asset !== null && void confirmPurge(asset, setBusy, onFinished)}
      onCancel={onCancel}
    >
      {operation.progress !== null && (
        <CountProgressView
          done={operation.progress.done}
          total={operation.progress.total}
          cancelling={operation.progress.cancelling || operation.cancelRequested}
          onCancel={operation.cancel}
          label={PURGE_PROGRESS_LABEL}
        />
      )}
    </ConfirmDialog>
  );
}

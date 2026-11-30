import { useRef, useState } from 'react';
import { call, describeError } from '../api';
import {
  ANALYSE_ASSET_TITLE,
  CAPTION_ASSET_TITLE,
  DELETE_ASSET_TITLE,
  DELETE_LABEL,
  MERGE_INTO_LABEL,
  MERGE_INTO_TITLE,
} from '../labels';
import { useTrash } from '../trash-context';
import { ALERT, BUTTON } from '../ui';
import { MergeAssetDialog } from './MergeAssetDialog';
import { Menu } from './Menu';

// Delete and Merge into… for one asset, shared by the asset header and the gallery's Selection column. Both place
// it in a wrapping flex row, where the failure line takes a row of its own below the buttons.

/** The props of `AssetActions`. */
interface Props {
  /** In the asset header, secondary actions share one labelled menu. */
  compact?: boolean;
  onFindDuplicates?(): void;
  analysis?: { blocked: string | null; onAnalyse(): void; onCaption(): void };
  /** The asset. */
  assetId: string;
  /** Its name, for the merge dialog. */
  assetName: string;
  /** Its number of files, for the merge dialog. */
  fileCount: number;
  /** Both actions are off, e.g. during an import. */
  disabled: boolean;
  /** Called once the asset is in the trash. */
  onGone(): void;
  /** Called with the target once the files are merged. */
  onMerged(targetId: string): void;
}

/**
 * Moves one asset to the trash without asking, or opens the merge dialog. One delete at a time.
 *
 * @param props the asset, its name and file count, the disabled flag and the two outcomes
 * @returns the two buttons, a failure line and the merge dialog while it is open
 */
export function AssetActions({
  assetId,
  assetName,
  fileCount,
  disabled,
  onGone,
  onMerged,
  compact = false,
  onFindDuplicates,
  analysis,
}: Props) {
  const trash = useTrash();
  const [merging, setMerging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const running = useRef(false);

  /** Trashes the asset; a second activation while one runs does nothing. */
  async function trashAsset() {
    if (running.current) return;
    running.current = true;
    setError(null);
    try {
      await call('assets:trash', { assetId });
      trash.refresh();
      onGone();
    } catch (caught) {
      setError(describeError(caught));
    } finally {
      running.current = false;
    }
  }

  return (
    <>
      {compact ? (
        <Menu
          label="Asset actions"
          trigger="labelled"
          items={[
            ...(analysis === undefined
              ? []
              : [
                  {
                    label: 'Analyse asset',
                    onSelect: analysis.onAnalyse,
                    disabled: disabled || analysis.blocked !== null,
                    title: analysis.blocked ?? ANALYSE_ASSET_TITLE,
                  },
                  {
                    label: 'Caption asset',
                    onSelect: analysis.onCaption,
                    disabled: disabled || analysis.blocked !== null,
                    title: analysis.blocked ?? CAPTION_ASSET_TITLE,
                  },
                ]),
            ...(onFindDuplicates === undefined
              ? []
              : [{ label: 'Find duplicates', onSelect: onFindDuplicates, disabled }]),
            { label: MERGE_INTO_LABEL, onSelect: () => setMerging(true), title: MERGE_INTO_TITLE, disabled },
            { label: DELETE_LABEL, onSelect: () => void trashAsset(), title: DELETE_ASSET_TITLE, disabled },
          ]}
        />
      ) : (
        <>
          <button
            type="button"
            className={BUTTON}
            disabled={disabled}
            title={MERGE_INTO_TITLE}
            onClick={() => setMerging(true)}
          >
            {MERGE_INTO_LABEL}
          </button>
          <button
            type="button"
            className={BUTTON}
            disabled={disabled}
            title={DELETE_ASSET_TITLE}
            onClick={() => void trashAsset()}
          >
            {DELETE_LABEL}
          </button>
        </>
      )}
      {error !== null && (
        <p role="alert" className={`basis-full ${ALERT}`}>
          {error}
        </p>
      )}
      {merging && (
        <MergeAssetDialog
          sourceId={assetId}
          sourceName={assetName}
          fileCount={fileCount}
          onClose={() => setMerging(false)}
          onMerged={(targetId) => {
            setMerging(false);
            onMerged(targetId);
          }}
        />
      )}
    </>
  );
}

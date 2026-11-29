import type { AssetSummary } from '@assetforge/contracts';
import { ASSET_SELECTION_LABEL, DELETE_ASSETS_TITLE } from '../labels/asset-selection';
import { DELETE_LABEL } from '../labels';
import { BUTTON } from '../ui';
import { Trash2 } from 'lucide-react';
import { SelectionBar } from './SelectionBar';

// The bar above the gallery while assets are selected.

/** The props of the bar. */
interface Props {
  /** The selected assets. */
  assets: readonly AssetSummary[];
  /** True while a batch runs. */
  busy: boolean;
  /** Moves the assets to the trash. */
  onDelete(assets: readonly AssetSummary[]): void;
  /** Clears the selection. */
  onClear(): void;
  /** Selects all matching assets, including further pages. */
  onSelectAll?(): void;
  /** Whether all matching pages are loading for selection. */
  selecting?: boolean;
}

/**
 * "n selected", Delete and "Clear selection"; nothing while no asset is selected.
 *
 * @param props the selected assets, the busy flag and the actions
 * @returns the bar, or nothing
 */
export function AssetBatchBar({ assets, busy, onDelete, onClear, onSelectAll, selecting }: Props) {
  if (assets.length === 0 && onSelectAll === undefined) return null;
  return (
    <div
      role={assets.length > 0 ? 'group' : undefined}
      aria-label={assets.length > 0 ? ASSET_SELECTION_LABEL : undefined}
    >
      <SelectionBar
        count={assets.length}
        onClear={onClear}
        onSelectAll={onSelectAll}
        disabled={busy}
        selecting={selecting}
      >
        <button
          type="button"
          className={BUTTON}
          disabled={busy}
          title={DELETE_ASSETS_TITLE}
          onClick={() => onDelete(assets)}
        >
          <Trash2 size={15} aria-hidden />
          {DELETE_LABEL}
        </button>
      </SelectionBar>
    </div>
  );
}

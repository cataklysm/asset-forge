import type { AssetSummary } from '@assetforge/contracts';
import { ASSET_SELECTION_LABEL, DELETE_ASSETS_TITLE } from '../labels/asset-selection';
import { DELETE_LABEL } from '../labels';
import { BUTTON } from '../ui';
import { SelectionBar } from './SelectionBar';

// The bar above the gallery while several assets are selected.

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
}

/**
 * "n selected", Delete and "Clear selection"; nothing for fewer than two assets, where the Selection column shows.
 *
 * @param props the selected assets, the busy flag and the actions
 * @returns the bar, or nothing
 */
export function AssetBatchBar({ assets, busy, onDelete, onClear }: Props) {
  if (assets.length < 2) return null;
  return (
    <div role="group" aria-label={ASSET_SELECTION_LABEL}>
      <SelectionBar count={assets.length} onClear={onClear}>
        <button
          type="button"
          className={BUTTON}
          disabled={busy}
          title={DELETE_ASSETS_TITLE}
          onClick={() => onDelete(assets)}
        >
          {DELETE_LABEL}
        </button>
      </SelectionBar>
    </div>
  );
}

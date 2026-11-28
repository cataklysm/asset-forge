import type { FileRecord } from '@assetforge/contracts';
import { OPEN_ASSET_TITLE } from '../labels';
import { ITEM_CONTROL } from './FileTile';
import { Link } from './Link';

// The asset name on a tile or row of the gallery's file view, as a link to the asset.

/** The props of the asset link. */
interface Props {
  /** The listed file. */
  file: FileRecord;
  /** The file's list index. */
  index: number;
  /** Opens the file's asset. */
  onOpenAsset(file: FileRecord, index: number): void;
}

/**
 * The name of the file's asset as a link. It is a control of the item, so following it neither selects the file
 * nor opens the viewer; like the checkbox it is not a tab stop of its own (the detail dialog links the asset too).
 *
 * @param props the file, its index and the open action
 * @returns the link; nothing for a file without an asset
 */
export function FileAssetLink({ file, index, onOpenAsset }: Props) {
  if (file.assetId === null || file.assetName === null) return null;
  return (
    <span {...ITEM_CONTROL} className="min-w-0 truncate">
      <Link tabIndex={-1} title={OPEN_ASSET_TITLE} onFollow={() => onOpenAsset(file, index)}>
        {file.assetName}
      </Link>
    </span>
  );
}

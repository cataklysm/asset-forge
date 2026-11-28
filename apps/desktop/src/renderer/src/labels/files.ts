import type { FileKind } from '@assetforge/contracts';

/** The headings above the role control of an asset file and the assign control of an inbox file (detail dialog). */
export const ROLE_HEADING = 'Role';
export const ASSIGN_TO_ASSET_HEADING = 'Assign to asset';

/** The entries of the file type filters, in this order. */
export const FILE_KIND_OPTIONS: readonly { kind: FileKind; title: string }[] = [
  { kind: 'image', title: 'Image' },
  { kind: 'video', title: 'Video' },
  { kind: 'model', title: '3D model' },
  { kind: 'document', title: 'Document' },
  { kind: 'other', title: 'Other' },
];

/** The accessible name of the film icon on video tiles and film strip entries. */
export const VIDEO_LABEL = 'Video';
/** The video stage of the file detail dialog. */
export const VIDEO_UNPLAYABLE_TEXT = 'This video cannot be played here';
export const OPEN_EXTERNALLY_LABEL = 'Open externally';
export const DURATION_LABEL = 'Duration';
/** The empty text of a file list whose filters match nothing. */
export const NO_MATCHING_FILES_TEXT = 'No matching files';
/** The asset column of the gallery's file table. */
export const ASSET_COLUMN_LABEL = 'Asset';
/** The tooltip of the asset link on the tiles and rows of the gallery's file view. */
export const OPEN_ASSET_TITLE = 'Open the asset';
/** The tooltip of the tag filter in the gallery's file view. */
export const FILE_VIEW_TAGS_TITLE = 'Files that carry all these tags, on the file or on its asset';
/** The tooltip of the role filter in the gallery's file view. */
export const FILE_VIEW_ROLE_TITLE = 'Files in this role';
/** The tooltip of the file type filter in the gallery's file view. */
export const FILE_VIEW_KIND_TITLE = 'Files of this type';

/** The accessible name of the caption marker of a file with a caption proposal waiting. */
export const CAPTION_MARKER_LABEL = 'Caption proposal';
/** The tooltip of the caption marker. */
export const CAPTION_MARKER_TITLE = 'Caption proposal waiting for review';

/** The values of the Caption filter of a file list; '' is any. */
export type CaptionFilterValue = '' | 'missing' | 'present' | 'proposal';

/** The accessible name of the Caption filter of a file list. */
export const CAPTION_FILTER_LABEL = 'Caption';
/** The entries of the Caption filter. */
export const CAPTION_FILTER_OPTIONS: readonly { value: CaptionFilterValue; label: string; title: string }[] = [
  { value: '', label: 'Any', title: 'Files with or without a caption' },
  { value: 'missing', label: 'Missing', title: 'Images without a caption' },
  { value: 'present', label: 'Present', title: 'Files with a caption' },
  { value: 'proposal', label: 'Proposal', title: 'Files with a caption proposal' },
];

/** The entry that starts a caption run, beside Analyse. */
export const CAPTION_LABEL = 'Caption';
/** Its tooltip for one image. */
export const CAPTION_TITLE = 'Write a caption for this image with the vision model';
/** Its tooltip for a selection. */
export const CAPTION_SELECTION_TITLE = 'Write captions for the selected images with the vision model';
/** Its tooltip in the asset header. */
export const CAPTION_ASSET_TITLE = 'Write captions for the images of this asset';
/** The run over a whole list, beside Analyse all. */
export const CAPTION_ALL_LABEL = 'Caption all';
/** Its tooltip over a file list. */
export const CAPTION_ALL_TITLE = 'Write captions for the images of this list';
/** Its tooltip over the asset gallery. */
export const CAPTION_ASSETS_TITLE = 'Write captions for the images of the assets in this list';
/** Why Caption all is disabled while a proposal filter is on. */
export const PROPOSALS_BLOCK_CAPTION_ALL = 'Turn off the proposal filter to caption all';
/** The skip reason of a caption start, as the result strip names it. */
export const ALREADY_CAPTIONED_SKIP = 'already captioned';

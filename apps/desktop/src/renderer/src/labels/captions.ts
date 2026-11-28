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

/** The heading and the accessible name of the caption section and its text field. */
export const CAPTION_HEADING = 'Caption';
/** The tooltip of Save in the caption section. */
export const CAPTION_SAVE_TITLE = 'Save the caption; an empty text removes it';
/** The tooltip of the copy button in the caption section. */
export const CAPTION_COPY_TITLE = 'Copy the caption';
/** The origin mark of a caption a vision provider wrote. */
export const CAPTION_AI_LABEL = 'AI';
/** The origin mark of a caption saved by hand. */
export const CAPTION_MANUAL_LABEL = 'Manual';
/** The tooltip of the Manual mark. */
export const CAPTION_MANUAL_TITLE = 'Written or edited by hand';
/** The label of the button that starts a caption run for the shown image. */
export const CAPTION_GENERATE_LABEL = 'Generate';
/** The label of the button and dialog that compare a caption proposal with the caption. */
export const REVIEW_CAPTION_LABEL = 'Review caption';
/** Its tooltip. */
export const REVIEW_CAPTION_TITLE = 'Compare the caption proposal with the caption';
/** The question before unsaved caption text is dropped. */
export const DISCARD_CAPTION_QUESTION = 'Discard the unsaved changes?';

/**
 * The tooltip of the AI mark: who wrote the caption.
 *
 * @param record the provider name, model and prompt name; each may be missing
 * @returns e.g. "Written by Local with qwen, prompt Default"
 */
export function captionAiTitle(record: {
  providerName: string | null;
  model: string | null;
  promptName: string | null;
}): string {
  const parts = [
    record.providerName === null ? null : `by ${record.providerName}`,
    record.model === null ? null : `with ${record.model}`,
  ].filter((part) => part !== null);
  const written = parts.length > 0 ? `Written ${parts.join(' ')}` : 'Written by a vision model';
  return record.promptName === null ? written : `${written}, prompt ${record.promptName}`;
}

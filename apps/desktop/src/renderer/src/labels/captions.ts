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

/** The title of the caption start dialog. */
export const CAPTION_START_TITLE = 'Caption';
/** The checkbox of the start dialog that sends `force`. */
export const CAPTION_FORCE_LABEL = 'Replace existing captions';
/** Its tooltip. */
export const CAPTION_FORCE_TITLE = 'Also replace AI captions; hand-written captions get a proposal instead';
/** Why Start is disabled while a start would queue nothing. */
export const CAPTION_NOTHING_TO_DO = 'Nothing to caption';
/** The count lines of the caption start dialog, in their order. */
export const CAPTION_COUNTS: readonly {
  key: 'toCaption' | 'toReplace' | 'toPropose' | 'alreadyCaptioned' | 'alreadyQueued' | 'notAnalysable';
  label: string;
  title: string;
}[] = [
  { key: 'toCaption', label: 'To caption', title: 'Images without a caption that get one' },
  { key: 'toReplace', label: 'To replace', title: 'Images whose AI caption is replaced' },
  { key: 'toPropose', label: 'To propose', title: 'Images with a hand-written caption that get a proposal' },
  { key: 'alreadyCaptioned', label: 'Already captioned', title: 'Images with a caption; skipped unless replaced' },
  { key: 'alreadyQueued', label: 'Already queued', title: 'Images with a caption job that is queued or running' },
  { key: 'notAnalysable', label: 'Not analysable', title: 'Files that are not complete images of a supported type' },
];

/** The heading of the stored caption in the review dialog. */
export const REVIEW_CURRENT_HEADING = 'Current caption';
/** The heading of the proposal in the review dialog. */
export const REVIEW_PROPOSAL_HEADING = 'Proposal';
/** Shown in place of the current caption when the file has none. */
export const REVIEW_NO_CAPTION = 'No caption';
/** The tooltip of Accept in the review dialog. */
export const REVIEW_ACCEPT_TITLE = 'Replace the caption with the proposal';
/** The tooltip of Discard in the review dialog. */
export const REVIEW_DISCARD_TITLE = 'Drop the proposal and keep the caption';

/** The button of Image to prompt that stores the shown text as the image's caption. */
export const SAVE_AS_CAPTION_LABEL = 'Save as caption';
/** Its tooltip. */
export const SAVE_AS_CAPTION_TITLE = 'Store this text as the caption of the image; asks first over an existing caption';
/** Its tooltip once the shown text was stored. */
export const SAVED_AS_CAPTION_TITLE = 'This text is the caption of the image';
/** The question before Save as caption replaces an existing caption. */
export const REPLACE_CAPTION_QUESTION = 'Replace the caption of this image?';
/** The confirm button of that question. */
export const REPLACE_CAPTION_LABEL = 'Replace';

/**
 * The record line of a proposal in the review dialog.
 *
 * @param proposal the model and prompt name of the proposal
 * @returns e.g. "qwen-vl, prompt Default"
 */
export function proposalRecord(proposal: { model: string; promptName: string }): string {
  return `${proposal.model}, prompt ${proposal.promptName}`;
}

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

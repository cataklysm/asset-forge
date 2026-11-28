import { ANALYSIS_TAG_LIMIT_MAX, ANALYSIS_TAG_LIMIT_MIN, type AnalysisPromptPurpose } from '@assetforge/contracts';

/** The Prompts section of the settings (PromptSettings). */
export const PROMPTS_TITLE = 'Analysis prompts';
/** The heading of each prompt list. */
export const PROMPT_PURPOSE_LABELS: Record<AnalysisPromptPurpose, string> = {
  tagging: 'Tagging',
  image_prompt: 'Image to prompt',
  caption: 'Caption',
};
/** The tooltip of each prompt list heading. */
export const PROMPT_PURPOSE_TITLES: Record<AnalysisPromptPurpose, string> = {
  tagging: 'Prompts the tag analysis can send with an image',
  image_prompt: 'Prompts Image to prompt can send with an image',
  caption: 'Prompts the caption jobs send with an image',
};
/** Shown when the analysis prompts cannot be read. */
export const PROMPTS_LOAD_FAILED = 'The analysis prompts could not be read';
/** The retry beside the prompt select of the analysis dialogs after a failed load. */
export const RELOAD_PROMPTS_LABEL = 'Read the analysis prompts again';
/** The button that adds a prompt to a list. */
export const ANALYSIS_NEW_PROMPT_LABEL = 'New';
/** Its tooltip. */
export const NEW_PROMPT_TITLE = 'Adds a prompt with the built-in text';
/** The name of a new prompt: 'New prompt', then 'New prompt 2', … */
export const NEW_PROMPT_NAME = 'New prompt';
/** The name field of the prompt editor. */
export const PROMPT_NAME_LABEL = 'Name';
/** Its tooltip. */
export const PROMPT_NAME_TITLE = 'Shown in the analysis dialogs; unique within its list';
/** The tag limit field of a tagging prompt. */
export const PROMPT_TAG_LIMIT_LABEL = 'Tag limit';
/** Its tooltip. */
export const PROMPT_TAG_LIMIT_TITLE = `At most this many tags are kept from one answer (${ANALYSIS_TAG_LIMIT_MIN}–${ANALYSIS_TAG_LIMIT_MAX})`;
/** The text field of the prompt editor. */
export const ANALYSIS_PROMPT_TEXT_LABEL = 'Text';
/** Its tooltip. */
export const ANALYSIS_PROMPT_TEXT_TITLE = 'Sent to the vision model together with the image';
/** The button that resets a prompt to the built-in text. */
export const RESET_LABEL = 'Reset';
/** Its tooltip. */
export const RESET_PROMPT_TITLE = 'Replaces the text with the built-in one; the name stays; asks first';
/** The tooltip of Delete in the prompt editor. */
export const ANALYSIS_DELETE_PROMPT_TITLE = 'Deletes the prompt; asks first';
/** Why Delete is disabled for the last prompt of a purpose. */
export const LAST_PROMPT_TITLE = 'The last prompt cannot be deleted';
/** The tooltip of Save while the editor holds changes. */
export const UNSAVED_CHANGES = 'Unsaved changes';
/** Why Save is disabled without changes. */
export const NO_CHANGES = 'No unsaved changes';
/** Why Save is disabled without a name. */
export const ENTER_NAME = 'Enter a name';
/** Why Save is disabled without a text. */
export const ENTER_TEXT = 'Enter a text';
/** Why Save is disabled with a tag limit out of range. */
export const TAG_LIMIT_INVALID = `The tag limit must be a whole number from ${ANALYSIS_TAG_LIMIT_MIN} to ${ANALYSIS_TAG_LIMIT_MAX}`;

/**
 * 'Delete the prompt Detailed?'.
 *
 * @param name the analysis prompt's name
 * @returns the title of the delete confirmation
 */
export function deletePromptTitle(name: string): string {
  return `Delete the prompt ${name}?`;
}

/**
 * 'Reset the prompt Detailed?'.
 *
 * @param name the analysis prompt's name
 * @returns the title of the reset confirmation
 */
export function resetPromptTitle(name: string): string {
  return `Reset the prompt ${name}?`;
}

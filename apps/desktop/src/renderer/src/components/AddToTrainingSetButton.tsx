import { MAX_TRAINING_SET_ADD, type FileRecord } from '@assetforge/contracts';
import { BATCH_LIMIT_TITLE } from '../batch-chunks';
import { ADD_TO_TRAINING_SET_LABEL, ADD_TO_TRAINING_SET_TITLE } from '../labels/training-sets';
import { NONE_ELIGIBLE } from '../selection';
import { BUTTON } from '../ui';
import { addableFiles, type AddToTrainingSet } from '../use-add-to-training-set';

/** The props of `AddToTrainingSetButton`. */
interface Props {
  /** The screen's add action. */
  action: AddToTrainingSet;
  /** The selected files. */
  files: readonly FileRecord[];
  /** Disables the button while another action of the bar runs. */
  busy?: boolean;
}

/**
 * The selection bar button that adds the selected files to a training set; disabled when none can be added.
 *
 * @param props the screen's add action, the selected files and the busy flag
 * @returns the button
 */
export function AddToTrainingSetButton({ action, files, busy = false }: Props) {
  const addable = addableFiles(files).length;
  const refusal = addable === 0 ? NONE_ELIGIBLE : addable > MAX_TRAINING_SET_ADD ? BATCH_LIMIT_TITLE : null;
  return (
    <button
      type="button"
      className={BUTTON}
      disabled={refusal !== null || busy}
      title={refusal ?? ADD_TO_TRAINING_SET_TITLE}
      onClick={() => action.start(files)}
    >
      {ADD_TO_TRAINING_SET_LABEL}
    </button>
  );
}

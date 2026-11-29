import type { RefObject } from 'react';
import { DELETE_LABEL, DELETE_SELECTION_TITLE } from '../labels';
import { eligibleFiles, NONE_ELIGIBLE, type FileSelection } from '../selection';
import type { AddToTrainingSet } from '../use-add-to-training-set';
import { BUTTON } from '../ui';
import { AddToTrainingSetButton } from './AddToTrainingSetButton';
import { SelectionAnalysisButtons, type AnalysisDialogs } from './AnalysisDialogs';
import { SelectionBar } from './SelectionBar';

// The bar of the inbox over its selection: shared tags, analysis, training sets and Delete.

/** The props of `InboxSelectionBar`. */
interface Props {
  selection: FileSelection;
  analysis: AnalysisDialogs;
  addToSet: AddToTrainingSet;
  /** The tag field of the inbox that Add tags focuses. */
  tagInputRef: RefObject<HTMLInputElement | null>;
  /** True while a batch action runs. */
  busy: boolean;
  onClear(): void;
  onDelete(): void;
}

/**
 * The selection bar of the inbox.
 *
 * @param props the selection, the dialogs, the tag field and the callbacks
 * @returns the bar
 */
export function InboxSelectionBar({ selection, analysis, addToSet, tagInputRef, busy, onClear, onDelete }: Props) {
  const noneEligible = eligibleFiles(selection).length === 0;
  return (
    <SelectionBar count={selection.selected.size} onClear={onClear}>
      <button
        type="button"
        className={BUTTON}
        disabled={noneEligible}
        title={noneEligible ? NONE_ELIGIBLE : undefined}
        onClick={() => tagInputRef.current?.focus()}
      >
        Add tags
      </button>
      <SelectionAnalysisButtons analysis={analysis} selection={selection} />
      <AddToTrainingSetButton action={addToSet} files={[...selection.selected.values()]} />
      <button type="button" className={BUTTON} disabled={busy} title={DELETE_SELECTION_TITLE} onClick={onDelete}>
        {DELETE_LABEL}
      </button>
    </SelectionBar>
  );
}

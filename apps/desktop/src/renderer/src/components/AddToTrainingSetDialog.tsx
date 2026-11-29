import { useState } from 'react';
import type { AddTrainingSetFilesResult, TrainingSetSummary } from '@assetforge/contracts';
import { ApiError, call, describeError } from '../api';
import {
  addResultTitle,
  addToTrainingSetTitle,
  NEW_TRAINING_SET_LABEL,
  NEW_TRAINING_SET_NAME_LABEL,
  NEW_TRAINING_SET_TITLE,
  NO_TRAINING_SET_RESULTS,
  SEARCH_TRAINING_SETS_LABEL,
  TRAINING_SET_RESULTS_LABEL,
} from '../labels/training-sets';
import { CANCEL_LABEL } from '../labels';
import { ALERT, BUTTON, INPUT } from '../ui';
import { ResultStrip, type BatchResult, type ResultFailure } from './ResultStrip';
import { Dialog } from './Dialog';
import { SearchPicker } from './SearchPicker';

// The dialog that adds files to a training set: pick a set, or create one with the typed name.

/** The props of `AddToTrainingSetDialog`. */
interface Props {
  /** The files to add. */
  fileIds: readonly string[];
  /** The shown name of a file in the list of refused ones; the id when absent. */
  nameOf?(fileId: string): string;
  /** Closes the dialog. */
  onClose(): void;
  /** Called with every answer of the add request, also a partly refused one. */
  onAdded?(result: AddTrainingSetFilesResult): void;
}

/**
 * The first page of training sets matching a search text.
 *
 * @param term the rested search text, '' for none
 * @param limit the page size
 * @returns the page
 */
function searchSets(term: string, limit: number) {
  return call('trainingSets:list', { limit, offset: 0, ...(term !== '' && { query: term }) });
}

/**
 * One failure per refused file of an add answer.
 *
 * @param result the answer
 * @param nameOf the shown name of a file
 * @returns the failures in request order
 */
function refusedFiles(result: AddTrainingSetFilesResult, nameOf: (fileId: string) => string): ResultFailure[] {
  return result.items.flatMap((item) =>
    item.error === null
      ? []
      : [
          {
            key: item.fileId,
            name: nameOf(item.fileId),
            message: describeError(new ApiError(item.error.code, item.error.message)),
          },
        ],
  );
}

/** What the dialog keeps: the busy flag, the error, the strip of refused files and the set created last. */
interface AddState {
  busy: boolean;
  error: string | null;
  result: BatchResult | null;
  /** A set this dialog created; a retry after a failed add uses it instead of creating a second one. */
  created: { id: string; name: string } | null;
}

/**
 * The add request and its state.
 *
 * @param props the files and the callbacks
 * @returns the state and the two ways to add
 */
function useAddRequest({ fileIds, nameOf, onClose, onAdded }: Props) {
  const [state, setState] = useState<AddState>({ busy: false, error: null, result: null, created: null });

  /** Adds the files to a set; the dialog closes unless some were refused. */
  async function addTo(setId: string, created: AddState['created']) {
    const result = await call('trainingSets:addFiles', { setId, fileIds: [...fileIds] });
    onAdded?.(result);
    const failures = refusedFiles(result, nameOf ?? ((fileId) => fileId));
    if (failures.length === 0) return onClose();
    setState({
      busy: false,
      error: null,
      created,
      result: { title: addResultTitle(result.added, failures.length), failures },
    });
  }

  /** Runs one add, with its failure shown in the dialog. */
  async function run(action: (created: AddState['created']) => Promise<void>) {
    if (state.busy) return;
    setState({ ...state, busy: true, error: null, result: null });
    try {
      await action(state.created);
    } catch (caught) {
      setState((current) => ({ ...current, busy: false, error: describeError(caught) }));
    }
  }

  /** Creates the set, or reuses the one this dialog created, and adds the files. */
  async function addToNew(name: string) {
    await run(async (created) => {
      if (created !== null && created.name === name) return addTo(created.id, created);
      const set = await call('trainingSets:create', { name, description: '' });
      return addTo(set.id, { id: set.id, name });
    });
  }

  const addToSet = (set: TrainingSetSummary) => run(() => addTo(set.id, state.created));
  return { state, setState, addToSet, addToNew };
}

/**
 * Picks a training set, or names a new one, and adds the files to it. A refusal stays in the dialog.
 *
 * @param props the files, their names and the callbacks
 * @returns the dialog
 */
export function AddToTrainingSetDialog(props: Props) {
  const { state, setState, addToSet, addToNew } = useAddRequest(props);
  const [name, setName] = useState('');
  const trimmed = name.trim();
  return (
    <Dialog open title={addToTrainingSetTitle(props.fileIds.length)} onClose={() => !state.busy && props.onClose()}>
      <div className="space-y-3">
        {state.error !== null && (
          <p role="alert" className={ALERT}>
            {state.error}
          </p>
        )}
        {state.result !== null && (
          <ResultStrip
            title={state.result.title}
            failures={state.result.failures}
            onDismiss={() => setState((current) => ({ ...current, result: null }))}
          />
        )}
        <SearchPicker
          label={SEARCH_TRAINING_SETS_LABEL}
          listLabel={TRAINING_SET_RESULTS_LABEL}
          emptyText={NO_TRAINING_SET_RESULTS}
          search={searchSets}
          onPick={addToSet}
          fullWidth
        />
        <form
          className="flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (trimmed !== '') void addToNew(trimmed);
          }}
        >
          <input
            className={`${INPUT} min-w-0 flex-1`}
            aria-label={NEW_TRAINING_SET_NAME_LABEL}
            placeholder={NEW_TRAINING_SET_NAME_LABEL}
            title={NEW_TRAINING_SET_TITLE}
            value={name}
            disabled={state.busy}
            onChange={(event) => setName(event.target.value)}
          />
          <button
            type="submit"
            className={BUTTON}
            title={NEW_TRAINING_SET_TITLE}
            disabled={trimmed === '' || state.busy}
          >
            {NEW_TRAINING_SET_LABEL}
          </button>
        </form>
        <div className="flex justify-end">
          <button type="button" className={BUTTON} disabled={state.busy} onClick={props.onClose}>
            {CANCEL_LABEL}
          </button>
        </div>
      </div>
    </Dialog>
  );
}

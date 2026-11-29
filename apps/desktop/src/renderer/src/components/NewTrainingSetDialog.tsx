import { useRef, useState, type FormEvent } from 'react';
import { call, describeError } from '../api';
import { CANCEL_LABEL } from '../labels';
import {
  CREATE_TRAINING_SET_LABEL,
  NEW_TRAINING_SET_LABEL,
  TRAINING_SET_DESCRIPTION_LABEL,
  TRAINING_SET_NAME_LABEL,
} from '../labels/training-sets';
import { ALERT, BUTTON, INPUT } from '../ui';
import { Dialog } from './Dialog';

/** The props of `NewTrainingSetDialog`. */
interface Props {
  open: boolean;
  /** Closes the dialog; the form is cleared first. */
  onClose(): void;
  /** Called with the id of the created set. */
  onCreated(id: string): void;
}

/**
 * Creates a training set from a name and an optional description.
 *
 * @param props whether it is open, the close and the create callback
 * @returns the dialog
 */
export function NewTrainingSetDialog({ open, onClose, onCreated }: Props) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const trimmed = name.trim();

  function clear() {
    setName('');
    setDescription('');
    setError(null);
  }

  function close() {
    clear();
    onClose();
  }

  async function create(event: FormEvent) {
    event.preventDefault();
    if (creating || trimmed === '') return;
    setCreating(true);
    setError(null);
    try {
      const created = await call('trainingSets:create', { name: trimmed, description: description.trim() });
      clear();
      onCreated(created.id);
    } catch (failure) {
      setError(describeError(failure));
    } finally {
      setCreating(false);
    }
  }

  return (
    <Dialog open={open} title={NEW_TRAINING_SET_LABEL} initialFocusRef={nameRef} onClose={close}>
      <form className="space-y-3" onSubmit={(event) => void create(event)}>
        {error !== null && (
          <p role="alert" className={ALERT}>
            {error}
          </p>
        )}
        <input
          ref={nameRef}
          aria-label={TRAINING_SET_NAME_LABEL}
          placeholder={TRAINING_SET_NAME_LABEL}
          maxLength={500}
          className={`w-full ${INPUT}`}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        <textarea
          aria-label={TRAINING_SET_DESCRIPTION_LABEL}
          placeholder={TRAINING_SET_DESCRIPTION_LABEL}
          maxLength={5000}
          rows={3}
          className={`h-auto w-full py-1.5 ${INPUT}`}
          value={description}
          onChange={(event) => setDescription(event.target.value)}
        />
        <div className="flex justify-end gap-2">
          <button type="button" className={BUTTON} onClick={close}>
            {CANCEL_LABEL}
          </button>
          <button type="submit" className={BUTTON} disabled={creating || trimmed === ''}>
            {CREATE_TRAINING_SET_LABEL}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

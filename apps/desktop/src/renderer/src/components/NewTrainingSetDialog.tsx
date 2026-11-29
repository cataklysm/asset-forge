import { useRef, useState, type Dispatch, type RefObject, type SetStateAction } from 'react';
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

/** What the form holds. */
interface FormState {
  name: string;
  description: string;
  error: string | null;
  creating: boolean;
}

const EMPTY_FORM: FormState = { name: '', description: '', error: null, creating: false };

/** What creating a set needs. */
interface Submission {
  form: FormState;
  setForm: Dispatch<SetStateAction<FormState>>;
  onCreated(id: string): void;
}

/**
 * Creates the set from the form; a refusal stays in the form.
 *
 * @param submission the form, its setter and the created callback
 * @returns nothing; resolves when the request is answered
 */
async function submitNewSet({ form, setForm, onCreated }: Submission): Promise<void> {
  setForm((current) => ({ ...current, creating: true, error: null }));
  try {
    const created = await call('trainingSets:create', {
      name: form.name.trim(),
      description: form.description.trim(),
    });
    setForm(EMPTY_FORM);
    onCreated(created.id);
  } catch (failure) {
    setForm((current) => ({ ...current, creating: false, error: describeError(failure) }));
  }
}

/** The props of the fields. */
interface FieldsProps {
  form: FormState;
  nameRef: RefObject<HTMLInputElement | null>;
  setForm: Dispatch<SetStateAction<FormState>>;
}

/**
 * The error line, the name and the description.
 *
 * @param props the form and its setter
 * @returns the fields
 */
function NewSetFields({ form, nameRef, setForm }: FieldsProps) {
  return (
    <>
      {form.error !== null && (
        <p role="alert" className={ALERT}>
          {form.error}
        </p>
      )}
      <input
        ref={nameRef}
        aria-label={TRAINING_SET_NAME_LABEL}
        placeholder={TRAINING_SET_NAME_LABEL}
        maxLength={500}
        className={`w-full ${INPUT}`}
        value={form.name}
        onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))}
      />
      <textarea
        aria-label={TRAINING_SET_DESCRIPTION_LABEL}
        placeholder={TRAINING_SET_DESCRIPTION_LABEL}
        maxLength={5000}
        rows={3}
        className={`h-auto w-full py-1.5 ${INPUT}`}
        value={form.description}
        onChange={(event) => setForm((current) => ({ ...current, description: event.target.value }))}
      />
    </>
  );
}

/**
 * Creates a training set from a name and an optional description.
 *
 * @param props whether it is open, the close and the create callback
 * @returns the dialog
 */
export function NewTrainingSetDialog({ open, onClose, onCreated }: Props) {
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const nameRef = useRef<HTMLInputElement>(null);
  const blocked = form.creating || form.name.trim() === '';
  const close = () => {
    setForm(EMPTY_FORM);
    onClose();
  };
  return (
    <Dialog open={open} title={NEW_TRAINING_SET_LABEL} initialFocusRef={nameRef} onClose={close}>
      <form
        className="space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (!blocked) void submitNewSet({ form, setForm, onCreated });
        }}
      >
        <NewSetFields form={form} nameRef={nameRef} setForm={setForm} />
        <div className="flex justify-end gap-2">
          <button type="button" className={BUTTON} onClick={close}>
            {CANCEL_LABEL}
          </button>
          <button type="submit" className={BUTTON} disabled={blocked}>
            {CREATE_TRAINING_SET_LABEL}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

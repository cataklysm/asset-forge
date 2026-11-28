import { useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import type { ProviderChoice } from '../provider-choice';
import type { StudioSession } from '../studio-session';
import { fieldsOf, freshFields, type PendingModel, type StudioFields } from '../studio-fields';
import { readSafeMode, type StudioForm } from '../studio-state';

/** The form fields of the studio and its two side dialogs. */
export interface StudioFieldsState {
  fields: StudioFields;
  setFields: Dispatch<SetStateAction<StudioFields>>;
  /** The prompt picker is open. */
  picking: boolean;
  setPicking(picking: boolean): void;
  /** The save-to-library dialog is open. */
  saving: boolean;
  setSaving(saving: boolean): void;
  /** An entry and model still to be chosen; null for none. */
  pendingModel: PendingModel | null;
  setPendingModel(pending: PendingModel | null): void;
  /**
   * Shows the form the session keeps for another source `fileId`, or a fresh one (safe mode stays as
   * remembered); the side dialogs close. Called while rendering, when the studio moves to that source.
   */
  showSource(fileId: string): void;
}

/**
 * The entry and model a kept form still has to choose.
 *
 * @param kept the kept form; undefined for none
 * @returns the pending choice; null when nothing was kept or it named no entry
 */
function pendingOf(kept: StudioForm | undefined): PendingModel | null {
  return kept?.providerId != null ? { providerId: kept.providerId, model: kept.model } : null;
}

/**
 * The form fields of the studio. A studio showing a source the session keeps a form for shows that
 * form (its entry and model chosen once the entry is selected); a source shown for the first time in
 * the workspace starts empty.
 *
 * @param fileId the source file
 * @param session the studio session
 * @param choice the image provider choice
 * @returns the fields and their setters
 */
export function useStudioFields(fileId: string, session: StudioSession, choice: ProviderChoice): StudioFieldsState {
  const { providerId, model } = choice;
  const [restored] = useState(() => session.draft(fileId));
  const [fields, setFields] = useState<StudioFields>(() =>
    restored !== undefined ? fieldsOf(restored) : freshFields(readSafeMode()),
  );
  const [picking, setPicking] = useState(false);
  const [saving, setSaving] = useState(false);
  // "Use settings" on another entry: its model is chosen once the entry is selected. A restored form
  // chooses its entry and model the same way.
  const [pendingModel, setPendingModel] = useState<PendingModel | null>(() => pendingOf(restored));
  useEffect(() => {
    if (restored?.providerId != null && restored.providerId !== providerId) choice.setProvider(restored.providerId);
    // Only the first render's entry decides whether the restored one must be selected.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (pendingModel !== null && providerId === pendingModel.providerId) {
    setPendingModel(null);
    if (model !== pendingModel.model) choice.setModel(pendingModel.model);
  }
  const showSource = (next: string) => {
    const kept = session.draft(next);
    setFields((current) => (kept !== undefined ? fieldsOf(kept) : freshFields(current.safeMode)));
    setPicking(false);
    setSaving(false);
    const pending = pendingOf(kept);
    setPendingModel(pending);
    if (pending !== null) choice.setProvider(pending.providerId);
  };
  return { fields, setFields, picking, setPicking, saving, setSaving, pendingModel, setPendingModel, showSource };
}

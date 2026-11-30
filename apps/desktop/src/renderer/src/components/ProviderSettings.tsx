import { useEffect, useRef, useState, type RefObject } from 'react';
import { MAX_PROVIDERS, type ProviderList, type ProviderView, type SaveProvider } from '@assetforge/contracts';
import { messageOf } from '../api';
import {
  DELETE_LABEL,
  DISCARD_LABEL,
  FROM_ENVIRONMENT,
  FROM_ENVIRONMENT_TITLE,
  NEW_PROVIDER_LABEL,
  NEW_PROVIDER_TITLE,
  PROVIDER_LIMIT_TITLE,
  PROVIDERS_LIST_LABEL,
  PROVIDERS_RELOAD_FAILED,
  PROVIDERS_TITLE,
  SETTINGS_LOAD_FAILED,
  UNSAVED_PROVIDER_TITLE,
  deleteProviderTitle,
} from '../labels';
import { useProviders } from '../provider-context';
import { useExclusiveRun } from '../hooks/useExclusiveRun';
import { ALERT, BUTTON_PRIMARY, BUTTON_INLINE, MUTED, SECTION_TITLE } from '../ui';
import { ConfirmDialog } from './ConfirmDialog';
import { ProviderEditor } from './ProviderEditor';
import { SettingsLoadState } from './SettingsLoadState';

/** The selection of the editor for an entry that is not saved yet; never a provider id. */
const NEW = 'new';

/** The entry the editor shows. */
interface Selection {
  /** The selected saved entry; null for none or a new one. */
  selected: ProviderView | null;
  /** The editor shows an entry that is not saved yet. */
  editingNew: boolean;
}

/**
 * The entry the editor shows: the chosen one, else the first; a new one when chosen or when there is none.
 *
 * @param list the provider list
 * @param selectedId the chosen entry, `NEW` or null
 * @returns the selection
 */
function selectionOf(list: ProviderList, selectedId: string | null): Selection {
  const providers = list.providers;
  const selected =
    selectedId === NEW ? null : (providers.find((entry) => entry.id === selectedId) ?? providers[0] ?? null);
  const editingNew = selected === null && (selectedId === NEW || (providers.length === 0 && !list.fromEnvironment));
  return { selected, editingNew };
}

/**
 * Saves an entry, hands the answer to the editor and selects a new entry.
 *
 * @param save the save of the provider context
 * @param input the request
 * @param done takes the saved entry
 * @param select selects an entry
 * @returns resolves once saved; rejects with the refusal
 */
async function saveEntry(
  save: (input: SaveProvider) => Promise<ProviderView>,
  input: SaveProvider,
  done: (view: ProviderView) => void,
  select: (id: string) => void,
): Promise<void> {
  const view = await save(input);
  done(view);
  if (input.id === undefined) select(view.id);
}

/**
 * Deletes an entry; the confirmation closes either way and the selection falls back to the first.
 *
 * @param remove the delete of the provider context
 * @param id the entry
 * @param closeConfirm closes the confirmation
 * @param clearSelection drops the selection
 * @returns resolves once deleted; rejects with the refusal
 */
async function deleteEntry(
  remove: (id: string) => Promise<void>,
  id: string,
  closeConfirm: () => void,
  clearSelection: () => void,
): Promise<void> {
  try {
    await remove(id);
  } finally {
    closeConfirm();
  }
  clearSelection();
}

/**
 * After a delete the Delete button that opened the confirmation is gone with its editor, so the
 * focus would fall back to the page. Once the section is no longer busy, it moves to the selected
 * entry of the list, else to New.
 *
 * @param pending whether a delete has ended and the focus is still to be placed
 * @param busy whether an action runs (the entries are disabled meanwhile)
 * @param column the entry column holding the list and New
 * @param setPending the state setter of `pending`; stable, so the effect runs only on a change of `pending` or `busy`
 */
function useFocusAfterDelete(
  pending: boolean,
  busy: boolean,
  column: RefObject<HTMLDivElement | null>,
  setPending: (pending: boolean) => void,
): void {
  useEffect(() => {
    if (!pending || busy) return;
    setPending(false);
    const element = column.current;
    if (element === null) return;
    const target =
      element.querySelector<HTMLButtonElement>('button[aria-pressed="true"]:not(:disabled)') ??
      element.querySelector<HTMLButtonElement>('button:not([aria-pressed]):not(:disabled)');
    target?.focus();
  }, [pending, busy, column, setPending]);
}

/**
 * The key of the editor for a selection: `NEW` or the shown entry's id.
 *
 * @param selection the selection
 * @returns the key; null when no editor is shown
 */
function shownKeyOf(selection: Selection | null): string | null {
  if (selection === null) return null;
  return selection.editingNew ? NEW : (selection.selected?.id ?? null);
}

/** The props of `EntryColumn`. */
interface EntryColumnProps {
  list: ProviderList;
  selection: Selection;
  busy: boolean;
  select(id: string): void;
  /** The column element; the focus goes back into it after a delete. */
  columnRef: RefObject<HTMLDivElement | null>;
}

/**
 * The entries in store order and the action that starts a new one.
 *
 * @param props the list, the selection and the select handler
 */
function EntryColumn({ list, selection, busy, select, columnRef }: EntryColumnProps) {
  const locked = list.fromEnvironment;
  const atLimit = list.providers.length >= MAX_PROVIDERS;
  return (
    <div
      ref={columnRef}
      className={`flex shrink-0 gap-3 ${list.providers.length === 0 ? 'w-full flex-row items-center justify-between' : 'w-full flex-col min-[1150px]:w-48'}`}
    >
      <p className="text-xs font-medium text-muted">
        {list.providers.length === 0 ? 'No providers configured yet' : `${list.providers.length} configured providers`}
      </p>
      <ul className="flex flex-wrap gap-2 min-[1150px]:flex-col" aria-label={PROVIDERS_LIST_LABEL}>
        {list.providers.map((entry) => (
          <li key={entry.id} className="flex flex-col">
            <button
              type="button"
              className={BUTTON_INLINE}
              aria-pressed={!selection.editingNew && entry.id === selection.selected?.id}
              disabled={locked || busy}
              onClick={() => select(entry.id)}
            >
              <span className="min-w-0 flex-1 truncate text-left">{entry.name}</span>
            </button>
          </li>
        ))}
      </ul>
      <div>
        <button
          type="button"
          className={BUTTON_PRIMARY}
          title={atLimit ? PROVIDER_LIMIT_TITLE : NEW_PROVIDER_TITLE}
          disabled={busy || locked || atLimit}
          onClick={() => select(NEW)}
        >
          {NEW_PROVIDER_LABEL}
        </button>
      </div>
    </div>
  );
}

/**
 * The provider section of the settings: the entries in store order and an in-place editor of the
 * selected one. Read-only when the environment sets the entry.
 */
export function ProviderSettings() {
  const { list, loading, failed, reloadFailed, reload, save, remove } = useProviders();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const { busy, error, setError, run } = useExclusiveRun(messageOf);
  const columnRef = useRef<HTMLDivElement>(null);
  const [focusPending, setFocusPending] = useState(false);
  useFocusAfterDelete(focusPending, busy, columnRef, setFocusPending);
  // Whether the editor holds unsaved changes, and the entry a switch waits to show until they are discarded.
  const [dirty, setDirty] = useState(false);
  const [discardingFor, setDiscardingFor] = useState<string | null>(null);
  const selection = list === null ? null : selectionOf(list, selectedId);

  /**
   * Shows the entry `id` (or `NEW`) in the editor and drops the last refusal.
   *
   * @param id the entry or `NEW`
   */
  const show = (id: string) => {
    setError(null);
    setSelectedId(id);
  };

  /**
   * Shows the entry `id` (or `NEW`); asks first when that drops unsaved changes of the shown one.
   *
   * @param id the entry or `NEW`
   */
  const select = (id: string) => {
    if (dirty && id !== shownKeyOf(selection)) setDiscardingFor(id);
    else show(id);
  };

  /** Drops the unsaved changes and shows the entry the switch waited for. */
  const confirmDiscard = () => {
    if (discardingFor !== null) show(discardingFor);
    setDiscardingFor(null);
  };

  /**
   * Deletes the selected entry after the confirmation.
   *
   * @param selected the entry the confirmation was shown for
   */
  const confirmDelete = (selected: ProviderView | null) => {
    if (selected === null) return;
    const target = selected;
    void run(() =>
      deleteEntry(
        remove,
        target.id,
        () => setConfirming(false),
        () => {
          setSelectedId(null);
          setFocusPending(true);
        },
      ),
    );
  };

  return (
    <section className="flex max-w-5xl flex-col gap-4">
      <div className="flex items-center gap-3">
        <h3 className={SECTION_TITLE}>{PROVIDERS_TITLE}</h3>
        {list?.fromEnvironment === true && (
          <span className={`text-sm ${MUTED}`} title={FROM_ENVIRONMENT_TITLE}>
            {FROM_ENVIRONMENT}
          </span>
        )}
      </div>
      <p className="text-sm text-muted">
        Providers are shared across workspaces. Connect a server, save it, then choose your default models.
      </p>
      {list === null || selection === null ? (
        <SettingsLoadState
          failed={failed && !loading}
          failedMessage={SETTINGS_LOAD_FAILED}
          onRetry={() => void reload().catch(() => {})}
        />
      ) : (
        <div className="flex flex-col gap-4">
          {reloadFailed && !loading && (
            <SettingsLoadState
              failed
              failedMessage={PROVIDERS_RELOAD_FAILED}
              onRetry={() => void reload().catch(() => {})}
            />
          )}
          {error !== null && (
            <p role="alert" className={ALERT}>
              {error}
            </p>
          )}
          <div
            className={`flex items-stretch gap-5 ${list.providers.length === 0 ? 'flex-col' : 'flex-col min-[1150px]:flex-row'}`}
          >
            <EntryColumn list={list} selection={selection} busy={busy} select={select} columnRef={columnRef} />
            {(selection.selected !== null || selection.editingNew) && (
              <ProviderEditor
                key={selection.editingNew ? NEW : selection.selected!.id}
                entry={selection.editingNew ? null : selection.selected}
                list={list}
                busy={busy}
                onSave={(input, done) => run(() => saveEntry(save, input, done, setSelectedId))}
                onDelete={() => setConfirming(true)}
                onDirtyChange={setDirty}
              />
            )}
          </div>
          <ConfirmDialog
            open={confirming && selection.selected !== null && !selection.editingNew}
            title={selection.selected === null ? '' : deleteProviderTitle(selection.selected.name)}
            confirmLabel={DELETE_LABEL}
            busy={busy}
            onCancel={() => setConfirming(false)}
            onConfirm={() => confirmDelete(selection.selected)}
          />
          <ConfirmDialog
            open={discardingFor !== null}
            title={UNSAVED_PROVIDER_TITLE}
            confirmLabel={DISCARD_LABEL}
            busy={busy}
            onCancel={() => setDiscardingFor(null)}
            onConfirm={confirmDiscard}
          />
        </div>
      )}
    </section>
  );
}

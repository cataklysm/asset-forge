import { useRef, useState } from 'react';
import { FolderPlus, Layers } from 'lucide-react';
import type { AssetFileSet } from '@assetforge/contracts';
import { call, describeError } from '../api';
import { chunksOf } from '../batch-chunks';
import { useExclusiveRun } from '../hooks/useExclusiveRun';
import { useLoad } from '../hooks/useLoad';
import { ALERT, BORDER, BUTTON, BUTTON_PRIMARY, INPUT, LABEL, SELECT } from '../ui';
import { ConfirmDialog } from './ConfirmDialog';
import { Dialog } from './Dialog';
import { Menu } from './Menu';

/** The controller is shared by the collection bar, file actions and modal dialogs.
 * @param assetId owner
 * @param reloadToken changes to the asset's files
 * @param onChanged refreshes the browser and asset header
 * @param onRemoved drops removed files from the host's selection
 * @returns set browsing and editing state
 */
export function useAssetFileSets(
  assetId: string,
  reloadToken: number,
  onChanged: () => void,
  onRemoved?: (ids: readonly string[]) => void,
) {
  const loaded = useLoad(
    async () => ({ assetId, items: await call('fileSets:list', { assetId }) }),
    [assetId, reloadToken],
  );
  const [selectedId, choose] = useState('');
  const [dialog, setDialog] = useState<'create' | 'rename' | 'add' | 'delete' | null>(null);
  const [name, setName] = useState('');
  const [destination, setDestination] = useState('');
  const [created, setCreated] = useState<AssetFileSet | null>(null);
  const [fileIds, setFileIds] = useState<readonly string[]>([]);
  const [notice, setNotice] = useState<{ text: string; setId: string } | null>(null);
  const work = useExclusiveRun(describeError);
  const listed = loaded.data?.assetId === assetId ? loaded.data.items : [];
  const items = created !== null && !listed.some((set) => set.id === created.id) ? [...listed, created] : listed;
  const selected = items.find((set) => set.id === selectedId) ?? null;
  const changed = () => {
    loaded.reload();
    onChanged();
  };
  const open = (kind: typeof dialog) => {
    work.setError(null);
    setNotice(null);
    setDialog(kind);
  };
  const startCreate = () => {
    setName('');
    open('create');
  };
  const startRename = () => {
    setName(selected?.name ?? '');
    open('rename');
  };
  const startAdding = (ids: readonly string[]) => {
    if (ids.length === 0) return;
    setFileIds([...ids]);
    setName('');
    setCreated(null);
    setDestination(selectedId || listed[0]?.id || ':new');
    open('add');
  };
  const saveName = () =>
    work.run(async () => {
      if (dialog === 'create') {
        const set = await call('fileSets:create', { assetId, name });
        setCreated(set);
        choose(set.id);
      } else if (selected !== null) {
        await call('fileSets:rename', { setId: selected.id, name });
        setCreated(null);
      }
      changed();
      setDialog(null);
    });
  const addFiles = () =>
    work.run(async () => {
      let setId = destination;
      let setName = items.find((set) => set.id === setId)?.name ?? name.trim();
      if (setId === ':new') {
        const set = await call('fileSets:create', { assetId, name });
        setCreated(set);
        setDestination(set.id);
        setId = set.id;
        setName = set.name;
        loaded.reload();
      }
      try {
        for (const ids of chunksOf(fileIds)) await call('fileSets:addFiles', { setId, fileIds: ids });
        setNotice({ text: `${fileIds.length} files are in “${setName}”.`, setId });
        setDialog(null);
      } finally {
        changed();
      }
    });
  const removeFiles = (ids: readonly string[]) =>
    work.run(async () => {
      if (selected === null || ids.length === 0) return;
      try {
        for (const chunk of chunksOf(ids)) {
          await call('fileSets:removeFiles', { setId: selected.id, fileIds: chunk });
          onRemoved?.(chunk);
        }
      } finally {
        changed();
      }
    });
  const deleteSet = () =>
    work.run(async () => {
      if (selected === null) return;
      await call('fileSets:delete', { setId: selected.id });
      choose('');
      setCreated(null);
      setDialog(null);
      changed();
    });
  return {
    items,
    selectedId,
    selected,
    choose,
    loading: loaded.loading,
    loadError: loaded.error,
    reload: loaded.reload,
    dialog,
    name,
    setName,
    destination,
    setDestination,
    fileIds,
    ...work,
    notice,
    startCreate,
    startRename,
    startAdding,
    startDelete: () => open('delete'),
    saveName,
    addFiles,
    removeFiles,
    deleteSet,
    close: () => {
      if (!work.busy) setDialog(null);
    },
  };
}

/** State shared by the set toolbar and its dialogs. */
type Controller = ReturnType<typeof useAssetFileSets>;

/** Visible collection browsing stays independent of search and role filters.
 * @param props controller and host's selection-aware navigation
 * @returns collection controls
 */
export function FileSetBar({ sets, onChoose }: { sets: Controller; onChoose(id: string): void }) {
  return (
    <div className={`flex shrink-0 flex-wrap items-center gap-3 rounded-control border bg-surface px-3 py-2 ${BORDER}`}>
      <Layers size={16} className="text-muted" aria-hidden />
      <label className="flex min-w-0 items-center gap-2 text-sm font-medium">
        Sets &amp; series
        <select
          aria-label="File set"
          className={`${SELECT} max-w-72`}
          value={sets.selectedId}
          disabled={sets.busy}
          onChange={(event) => onChoose(event.target.value)}
        >
          <option value="">All files</option>
          {sets.items.map((set) => (
            <option key={set.id} value={set.id}>
              {set.name} ({set.fileCount})
            </option>
          ))}
        </select>
      </label>
      <button type="button" className={BUTTON} disabled={sets.busy} onClick={sets.startCreate}>
        <FolderPlus size={15} aria-hidden />
        New set
      </button>
      {sets.selected !== null && (
        <Menu
          label="Set actions"
          items={[
            { label: 'Rename set', onSelect: sets.startRename, disabled: sets.busy },
            { label: 'Delete set', onSelect: sets.startDelete, disabled: sets.busy },
          ]}
        />
      )}
      {sets.selected !== null && (
        <button type="button" className={`${BUTTON} ml-auto`} disabled={sets.busy} onClick={() => onChoose('')}>
          Back to all files
        </button>
      )}
      {sets.loadError !== null && (
        <div className="flex items-center gap-2">
          <p role="alert" className={ALERT}>
            {sets.loadError}
          </p>
          <button type="button" className={BUTTON} onClick={sets.reload}>
            Retry sets
          </button>
        </div>
      )}
      {sets.error !== null && sets.dialog === null && (
        <p role="alert" className={ALERT}>
          {sets.error}
        </p>
      )}
      {sets.notice !== null && (
        <div className="flex items-center gap-2 text-sm" role="status">
          <span className="text-success">{sets.notice.text}</span>
          {sets.notice.setId !== sets.selectedId && (
            <button type="button" className={BUTTON} onClick={() => onChoose(sets.notice!.setId)}>
              View set
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** The add dialog supports both existing sets and creating a series from the current selection.
 * @param props controller
 * @returns modal collection editors
 */
export function FileSetDialogs({ sets }: { sets: Controller }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const editingName = sets.dialog === 'create' || sets.dialog === 'rename';
  const adding = sets.dialog === 'add';
  const needsName = editingName || sets.destination === ':new';
  let title = 'New file set';
  if (adding) title = 'Add files to set';
  else if (sets.dialog === 'rename') title = 'Rename set';
  return (
    <>
      <Dialog
        open={editingName || adding}
        title={title}
        onClose={sets.close}
        initialFocusRef={needsName ? inputRef : undefined}
      >
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            void (adding ? sets.addFiles() : sets.saveName());
          }}
        >
          <p className="text-sm text-muted">
            {adding
              ? `${sets.fileIds.length} selected files. A file can belong to several sets.`
              : 'Organise related files in this asset, such as a shoot or generation series.'}
          </p>
          {adding && (
            <label className="flex flex-col gap-1">
              <span className={LABEL}>Destination set</span>
              <select
                className={SELECT}
                value={sets.destination}
                disabled={sets.busy}
                onChange={(event) => sets.setDestination(event.target.value)}
              >
                {sets.items.map((set) => (
                  <option key={set.id} value={set.id}>
                    {set.name}
                  </option>
                ))}
                <option value=":new">Create a new set…</option>
              </select>
            </label>
          )}
          {needsName && (
            <label className="flex flex-col gap-1">
              <span className={LABEL}>Set name</span>
              <input
                ref={inputRef}
                className={INPUT}
                value={sets.name}
                maxLength={120}
                disabled={sets.busy}
                placeholder="e.g. Studio shoot · May"
                onChange={(event) => sets.setName(event.target.value)}
              />
            </label>
          )}
          {sets.error !== null && (
            <p role="alert" className={ALERT}>
              {sets.error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <button type="button" className={BUTTON} disabled={sets.busy} onClick={sets.close}>
              Cancel
            </button>
            <button
              type="submit"
              className={BUTTON_PRIMARY}
              disabled={sets.busy || (needsName && sets.name.trim() === '')}
            >
              {adding ? 'Add to set' : 'Save'}
            </button>
          </div>
        </form>
      </Dialog>
      <ConfirmDialog
        open={sets.dialog === 'delete'}
        title={`Delete set “${sets.selected?.name ?? ''}”?`}
        description="Only the grouping is deleted. The files stay in this asset and in their other sets."
        confirmLabel="Delete set"
        busy={sets.busy}
        onCancel={sets.close}
        onConfirm={() => void sets.deleteSet()}
      >
        {sets.error !== null && (
          <p role="alert" className={ALERT}>
            {sets.error}
          </p>
        )}
      </ConfirmDialog>
    </>
  );
}

import { Copy, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import type { DuplicateQuery } from '@assetforge/contracts';
import { call, describeError } from '../api';
import { useDuplicates } from '../hooks/useDuplicates';
import { useTrash } from '../trash-context';
import { ALERT, BUTTON, FOCUS, SELECT } from '../ui';
import { AssetPicker } from '../components/AssetPicker';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { DuplicateFileCard, DuplicatePicture } from '../components/DuplicateFileCard';
import { DuplicateViewer } from '../components/DuplicateViewer';
import { Page } from '../components/Page';
import { Spinner } from '../components/Spinner';
import { DuplicatePager, DuplicateIndexStatus } from '../components/DuplicateControls';
import { ResetDuplicateScanDialog } from '../components/ResetDuplicateScanDialog';
import { useToast } from '../toast-context';

/** The viewer retains the context it was opened with while the catalog changes behind it. */
interface ViewerContext {
  query: DuplicateQuery;
  groupId: string;
  initialIndex: number;
  total: number;
}

/** Runs an explicit review action, reporting a failure without discarding the user's context. */
async function performAction(
  work: () => Promise<unknown>,
  setBusy: (value: boolean) => void,
  setError: (value: string | null) => void,
  refresh: () => void,
): Promise<void> {
  setBusy(true);
  setError(null);
  try {
    await work();
    refresh();
  } catch (cause) {
    setError(describeError(cause));
  } finally {
    setBusy(false);
  }
}

/** Trashes just the explicitly selected files and reports partial failures. */
async function trashSelected(selected: string[], clear: () => void, refresh: () => void): Promise<void> {
  const result = await call('files:trashMany', { fileIds: selected });
  const failures = result.items.filter((item) => item.error);
  clear();
  refresh();
  if (failures.length) throw new Error(`${failures.length} files could not be moved to the trash.`);
}

/**
 * Resets derived scan data before clearing the open comparison; a failed request leaves the view intact.
 *
 * @param clearDismissed whether dismissed pairs are restored too
 * @param onSuccess closes stale review state after the reset is stored
 */
async function resetScan(clearDismissed: boolean, onSuccess: () => void): Promise<void> {
  await call('duplicates:reset', { clearDismissed });
  onSuccess();
}

/** Workspace-wide duplicate groups with independent, bounded scrolling panes and explicit review actions. */
export function DuplicatesScreen({
  onOpenAsset,
  initialAsset,
}: {
  onOpenAsset(id: string): void;
  initialAsset?: { id: string; name: string };
}) {
  const [mode, setMode] = useState<DuplicateQuery['mode']>('all');
  const [sensitivity, setSensitivity] = useState<DuplicateQuery['sensitivity']>('strict');
  const [asset, setAsset] = useState(initialAsset ?? null);
  const [includeIgnored, setIncludeIgnored] = useState(false);
  const [offset, setOffset] = useState(0);
  const [groupId, setGroupId] = useState<string | null>(null);
  const [detailOffset, setDetailOffset] = useState(0);
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<string[] | null>(null);
  const [viewer, setViewer] = useState<ViewerContext | null>(null);
  const [resetting, setResetting] = useState(false);
  const toast = useToast();
  const query: DuplicateQuery = { mode, sensitivity, assetId: asset?.id ?? null, includeIgnored, offset, limit: 25 };
  const data = useDuplicates(query, groupId, detailOffset);
  const visibleSelected = selected.filter((id) => data.detail?.items.some((member) => member.file.id === id));
  const trash = useTrash();
  function reset() {
    setOffset(0);
    setGroupId(null);
    setSelected([]);
    setDetailOffset(0);
  }
  function choose(id: string) {
    setGroupId(id);
    setDetailOffset(0);
    setSelected([]);
  }
  const action = (work: () => Promise<unknown>) => performAction(work, setBusy, setError, data.refresh);
  const remove = () =>
    trashSelected(
      confirm ?? [],
      () => {
        setSelected([]);
        setConfirm(null);
      },
      trash.refresh,
    );
  return (
    <Page
      title="Duplicates"
      count={data.groups.total}
      actions={
        <>
          <label className="flex items-center gap-2 text-sm text-muted" title="Show dismissed matches to restore them">
            <input
              type="checkbox"
              aria-label="Show dismissed matches"
              checked={includeIgnored}
              onChange={(event) => {
                setIncludeIgnored(event.target.checked);
                reset();
              }}
            />
            Dismissed
          </label>
        </>
      }
    >
      <div className="flex min-h-0 flex-1 flex-col gap-4">
        <DuplicateIndexStatus
          status={data.status}
          busy={busy}
          onToggle={() => void action(() => call('duplicates:setPaused', { paused: !data.status?.paused }))}
          onRetry={() => void action(() => call('duplicates:retry', {}))}
          onReset={() => setResetting(true)}
        />
        <div className="flex shrink-0 flex-wrap items-center gap-3">
          <div className="flex rounded-control border border-line p-1" role="group" aria-label="Match type">
            {(['all', 'exact', 'visual'] as const).map((value) => (
              <button
                key={value}
                type="button"
                className={`${BUTTON} border-transparent`}
                aria-pressed={mode === value}
                onClick={() => {
                  setMode(value);
                  reset();
                }}
              >
                {value === 'all' ? 'All matches' : value === 'exact' ? 'Identical files' : 'Visual variants'}
              </button>
            ))}
          </div>
          <label className="flex items-center gap-2 text-sm text-muted">
            Similarity
            <select
              className={SELECT}
              value={sensitivity}
              disabled={mode === 'exact'}
              onChange={(event) => {
                setSensitivity(event.target.value as DuplicateQuery['sensitivity']);
                reset();
              }}
            >
              <option value="strict">Strict</option>
              <option value="balanced">Balanced</option>
              <option value="broad">Broad</option>
            </select>
          </label>
          <div className="min-w-48">
            {asset ? (
              <button
                type="button"
                className={BUTTON}
                onClick={() => {
                  setAsset(null);
                  reset();
                }}
              >
                {asset.name}
                <X size={14} />
              </button>
            ) : (
              <AssetPicker
                onPick={(value) => {
                  setAsset({ id: value.id, name: value.name });
                  reset();
                }}
              />
            )}
          </div>
        </div>
        {(error || data.error) && (
          <p role="alert" className={ALERT}>
            {error || data.error}
          </p>
        )}
        <div className="flex min-h-0 flex-1 overflow-hidden rounded-lg border border-line">
          <aside
            aria-label="Duplicate groups"
            className="flex w-72 shrink-0 flex-col border-r border-line bg-surface min-[1500px]:w-80"
          >
            <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3 text-xs font-medium uppercase tracking-wider text-muted">
              <span>
                {data.groups.total} {data.groups.total === 1 ? 'group' : 'groups'} to review
              </span>
              <Spinner busy={data.loading} />
            </div>
            <ul className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3">
              {data.groups.items.map((group) => (
                <li key={group.id}>
                  <button
                    type="button"
                    aria-label={`Review ${group.reference.originalName}`}
                    aria-pressed={groupId === group.id}
                    className={`w-full rounded-lg border p-3 text-left ${FOCUS} ${groupId === group.id ? 'border-accent bg-nav-active' : 'border-line hover:bg-raised'}`}
                    onClick={() => choose(group.id)}
                  >
                    <div className="mb-3 flex gap-1.5">
                      <DuplicatePicture file={group.reference} className="h-20 min-w-0 flex-1 rounded" />
                      {group.preview.slice(0, 2).map((file) => (
                        <DuplicatePicture key={file.id} file={file} className="h-20 min-w-0 flex-1 rounded" />
                      ))}
                    </div>
                    <p className="truncate text-sm font-medium" title={group.reference.originalName}>
                      {group.reference.originalName}
                    </p>
                    <div className="mt-2 flex items-center justify-between text-xs text-muted">
                      <span className={group.kind === 'visual' ? 'text-accent' : ''}>
                        {group.kind === 'exact' ? 'Identical files' : 'Visual variants'}
                      </span>
                      <span>{group.count} files</span>
                    </div>
                  </button>
                </li>
              ))}
              {!data.loading && !data.groups.total && (
                <li className="p-6 text-center text-sm leading-6 text-muted">
                  No matches found.{!!data.status?.pending && ' More results may appear as indexing finishes.'}
                </li>
              )}
            </ul>
            <DuplicatePager
              offset={offset}
              total={data.groups.total}
              size={25}
              onChange={(value) => {
                setOffset(value);
                setGroupId(null);
                setSelected([]);
              }}
            />
          </aside>
          <section aria-label="Duplicate comparison" className="flex min-h-0 min-w-0 flex-1 flex-col">
            {!groupId ? (
              <div className="m-auto max-w-sm p-8 text-center">
                <Copy size={38} className="mx-auto mb-5 text-muted" />
                <h3 className="mb-2 text-lg font-medium">Compare before you keep</h3>
                <p className="text-sm leading-6 text-muted">
                  Choose a group to compare its files, resolutions and locations. Nothing is selected for deletion
                  automatically.
                </p>
              </div>
            ) : (
              <>
                <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-4">
                  <div>
                    <h3 className="font-medium">{data.detail?.total ?? '…'} files in this group</h3>
                    <p className="mt-1 hidden text-xs text-muted min-[1280px]:block">
                      Every visual match is compared directly to the reference.
                    </p>
                  </div>
                  <button
                    type="button"
                    aria-label="Move selected to trash"
                    className={BUTTON}
                    disabled={!visibleSelected.length || busy || !data.detail}
                    onClick={() => setConfirm(visibleSelected)}
                  >
                    <Trash2 size={16} />
                    Move selected to trash{visibleSelected.length ? ` (${visibleSelected.length})` : ''}
                  </button>
                </header>
                <div className="min-h-0 flex-1 overflow-y-auto p-5">
                  {!data.detail ? (
                    <div className="flex justify-center p-8">
                      <Spinner size="large" label="Loading comparison" />
                    </div>
                  ) : !data.detail.total ? (
                    <p className="text-sm text-muted">This group has been resolved. Choose another group.</p>
                  ) : (
                    <div className="grid grid-cols-1 gap-4 min-[1280px]:grid-cols-2 min-[1750px]:grid-cols-3">
                      {data.detail.items.map((member, index) => (
                        <DuplicateFileCard
                          key={member.file.id}
                          member={member}
                          reference={data.detail!.reference!}
                          selected={selected.includes(member.file.id)}
                          busy={busy}
                          onSelect={() =>
                            setSelected((value) =>
                              value.includes(member.file.id)
                                ? value.filter((id) => id !== member.file.id)
                                : [...value, member.file.id],
                            )
                          }
                          onOpen={() =>
                            setViewer({
                              query,
                              groupId: groupId!,
                              initialIndex: detailOffset + index,
                              total: data.detail!.total,
                            })
                          }
                          onOpenAsset={onOpenAsset}
                          onDismiss={() =>
                            void action(() =>
                              call('duplicates:dismiss', {
                                referenceId: member.ignoredReferenceId ?? data.detail!.reference!.id,
                                fileId: member.file.id,
                                ignored: !member.ignored,
                              }),
                            )
                          }
                        />
                      ))}
                    </div>
                  )}
                </div>
                <DuplicatePager
                  offset={detailOffset}
                  total={data.detail?.total ?? 0}
                  size={50}
                  onChange={(value) => {
                    setDetailOffset(value);
                    setSelected([]);
                  }}
                />
              </>
            )}
          </section>
        </div>
      </div>
      <ConfirmDialog
        open={confirm !== null}
        title={`Move ${confirm?.length ?? 0} selected files to trash?`}
        description="Only the selected files will be moved. You can restore them from Trash."
        confirmLabel="Move to trash"
        busy={busy}
        onCancel={() => setConfirm(null)}
        onConfirm={() => void action(remove)}
      />
      {viewer !== null && <DuplicateViewer {...viewer} onClose={() => setViewer(null)} />}
      {resetting && (
        <ResetDuplicateScanDialog
          onClose={() => setResetting(false)}
          onReset={(clearDismissed) =>
            resetScan(clearDismissed, () => {
              reset();
              setViewer(null);
              setError(null);
              setResetting(false);
              data.refresh();
              toast.show({
                title: 'Duplicate scan reset',
                message: 'The image index is being rebuilt in the background.',
              });
            })
          }
        />
      )}
    </Page>
  );
}

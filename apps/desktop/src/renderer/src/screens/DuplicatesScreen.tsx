import { Copy, Pause, Play, RefreshCw, ScanSearch, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import type { DuplicateQuery, DuplicateStatus } from '@assetforge/contracts';
import { call, describeError } from '../api';
import { useDuplicates } from '../hooks/useDuplicates';
import { useTrash } from '../trash-context';
import { ALERT, BUTTON, FOCUS, SELECT } from '../ui';
import { AssetPicker } from '../components/AssetPicker';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { DuplicateFileCard, DuplicatePicture } from '../components/DuplicateFileCard';
import { DuplicateViewer } from '../components/DuplicateViewer';
import { Page } from '../components/Page';

/** Consistent, explicitly paginated controls for the master list and comparison. */
function Pager({
  offset,
  total,
  size,
  onChange,
}: {
  offset: number;
  total: number;
  size: number;
  onChange(offset: number): void;
}) {
  return (
    <div className="flex shrink-0 items-center justify-between gap-3 border-t border-line p-3 text-xs text-muted">
      <button
        type="button"
        className={BUTTON}
        disabled={offset === 0}
        onClick={() => onChange(Math.max(0, offset - size))}
      >
        Previous
      </button>
      <span>{total ? `${offset + 1}–${Math.min(offset + size, total)} of ${total}` : '0 results'}</span>
      <button
        type="button"
        className={BUTTON}
        disabled={offset + size >= total}
        onClick={() => onChange(offset + size)}
      >
        Next
      </button>
    </div>
  );
}

function IndexStatus({
  status,
  busy,
  onToggle,
  onRetry,
}: {
  status: DuplicateStatus | null;
  busy: boolean;
  onToggle(): void;
  onRetry(): void;
}) {
  const processed = (status?.indexed ?? 0) + (status?.unavailable ?? 0);
  return (
    <div className="flex shrink-0 flex-wrap items-center justify-between gap-4 rounded-lg border border-line bg-surface px-4 py-3">
      <div className="flex min-w-64 flex-1 items-center gap-4">
        <span className="rounded-lg bg-raised p-2 text-accent">
          <ScanSearch size={20} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="mb-1.5 flex items-center justify-between gap-5 text-sm">
            <span>
              {!status
                ? 'Loading index…'
                : status.paused
                  ? 'Image indexing paused'
                  : status.pending
                    ? 'Indexing images in the background'
                    : 'Image index up to date'}
            </span>
            {status && (
              <span className="text-xs text-muted">
                {processed.toLocaleString()} / {status.total.toLocaleString()} unique images
              </span>
            )}
          </div>
          <progress
            aria-label="Image indexing progress"
            className="block h-1 w-full accent-accent"
            value={processed}
            max={Math.max(1, status?.total ?? 1)}
          />
          {!!status?.unavailable && (
            <p className="mt-1.5 text-xs text-muted">
              {status.unavailable} images unavailable or unsupported. Exact copies can still be found.
            </p>
          )}
        </div>
      </div>
      <div className="flex gap-2">
        {!!status?.unavailable && (
          <button type="button" className={BUTTON} disabled={busy} onClick={onRetry}>
            <RefreshCw size={15} />
            Retry unavailable
          </button>
        )}
        <button type="button" className={BUTTON} disabled={!status || busy} onClick={onToggle}>
          {status?.paused ? <Play size={15} /> : <Pause size={15} />}{' '}
          {status?.paused ? 'Resume indexing' : 'Pause indexing'}
        </button>
      </div>
    </div>
  );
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
  const [token, setToken] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [viewer, setViewer] = useState<number | null>(null);
  const query: DuplicateQuery = { mode, sensitivity, assetId: asset?.id ?? null, includeIgnored, offset, limit: 25 };
  const data = useDuplicates(query, groupId, detailOffset, token);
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
  async function action(work: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await work();
      setToken((value) => value + 1);
    } catch (cause) {
      setError(describeError(cause));
    } finally {
      setBusy(false);
    }
  }
  async function remove() {
    const result = await call('files:trashMany', { fileIds: selected });
    const failures = result.items.filter((item) => item.error);
    setSelected([]);
    setConfirm(false);
    trash.refresh();
    if (failures.length) throw new Error(`${failures.length} files could not be moved to the trash.`);
  }
  return (
    <Page
      title="Duplicates"
      count={data.groups.total}
      actions={
        <button
          type="button"
          className={BUTTON}
          disabled={busy || data.loading}
          onClick={() => setToken((value) => value + 1)}
        >
          <RefreshCw size={16} />
          Refresh
        </button>
      }
    >
      <div className="flex min-h-0 flex-1 flex-col gap-4">
        <IndexStatus
          status={data.status}
          busy={busy}
          onToggle={() => void action(() => call('duplicates:setPaused', { paused: !data.status?.paused }))}
          onRetry={() => void action(() => call('duplicates:retry', {}))}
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
          <label className="ml-auto flex items-center gap-2 text-sm text-muted">
            <input
              type="checkbox"
              checked={includeIgnored}
              onChange={(event) => {
                setIncludeIgnored(event.target.checked);
                reset();
              }}
            />
            Show dismissed matches
          </label>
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
            <div className="border-b border-line px-4 py-3 text-xs font-medium uppercase tracking-wider text-muted">
              {data.groups.total} groups to review
            </div>
            <ul className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3" aria-busy={data.loading}>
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
            <Pager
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
                    <p className="mt-1 text-xs text-muted">
                      Reference: largest image. Every visual match is compared to it.
                    </p>
                  </div>
                  <button
                    type="button"
                    aria-label="Move selected to trash"
                    className={BUTTON}
                    disabled={!selected.length || busy || !data.detail}
                    onClick={() => setConfirm(true)}
                  >
                    <Trash2 size={16} />
                    Move selected to trash{selected.length ? ` (${selected.length})` : ''}
                  </button>
                </header>
                <div className="min-h-0 flex-1 overflow-y-auto p-5">
                  {!data.detail ? (
                    <p role="status" className="text-sm text-muted">
                      Loading comparison…
                    </p>
                  ) : !data.detail.total ? (
                    <p className="text-sm text-muted">This group has been resolved. Choose another group.</p>
                  ) : (
                    <div className="grid grid-cols-1 gap-4 min-[1000px]:grid-cols-2 min-[1750px]:grid-cols-3">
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
                          onOpen={() => setViewer(detailOffset + index)}
                          onOpenAsset={onOpenAsset}
                          onDismiss={() =>
                            void action(() =>
                              call('duplicates:dismiss', {
                                referenceId: data.detail!.reference!.id,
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
                <Pager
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
        open={confirm}
        title={`Move ${selected.length} selected files to trash?`}
        description="Only the selected files will be moved. You can restore them from Trash."
        confirmLabel="Move to trash"
        busy={busy}
        onCancel={() => setConfirm(false)}
        onConfirm={() => void action(remove)}
      />
      {viewer !== null && groupId && data.detail && (
        <DuplicateViewer
          query={query}
          groupId={groupId}
          initialIndex={viewer}
          total={data.detail.total}
          onClose={() => setViewer(null)}
        />
      )}
    </Page>
  );
}

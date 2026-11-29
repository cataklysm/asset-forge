import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { JobStatusSchema, type JobOperation, type JobStatus } from '@assetforge/contracts';
import { call, describeError } from '../api';
import { useLoad } from '../hooks/useLoad';
import { useChanges, useJobs } from '../jobs-context';
import { useProviders } from '../provider-context';
import { Page } from '../components/Page';
import { MoveJobsDialog } from '../components/MoveJobsDialog';
import { Spinner } from '../components/Spinner';
import { JobsActions } from './JobsScreen';
import { formatDateTime } from '../format';
import { JOB_TYPE_LABELS, JOB_STATUS_LABELS } from '../labels';
import { ALERT, BORDER, BUTTON, FOCUS, MUTED, SELECT } from '../ui';

const PAGE_SIZE = 20;

/** Paged operation summaries; counts are computed over complete operations in SQLite. */
export function JobOperationsScreen({ renderJobs }: { renderJobs(id: string): ReactNode }) {
  const jobs = useJobs();
  const providers = useProviders();
  const [page, setPage] = useState(0);
  const [status, setStatus] = useState<JobStatus | ''>('');
  const [provider, setProvider] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [moving, setMoving] = useState(false);
  const [busy, setBusy] = useState(false);
  const acting = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const key = JSON.stringify([page, status, provider]);
  const loaded = useLoad(
    async () => ({
      key,
      ...(await call('jobs:operations', {
        limit: PAGE_SIZE,
        offset: page * PAGE_SIZE,
        ...(status === '' ? {} : { status }),
        ...(provider === ''
          ? {}
          : provider === ':removed'
            ? { providerRemoved: true as const }
            : { providerId: provider }),
      })),
    }),
    [key],
  );
  useChanges((changes) => {
    if (changes.reset || changes.jobs || changes.jobIds.length > 0) loaded.reload();
  });
  const current = loaded.data?.key === key ? loaded.data : null;
  useEffect(() => {
    if (current !== null && page > Math.max(0, Math.ceil(current.total / PAGE_SIZE) - 1)) {
      setPage(Math.max(0, Math.ceil(current.total / PAGE_SIZE) - 1));
      setOpen(null);
    }
  }, [current, page]);
  const summary = jobs.summary;
  const finished = summary === null ? 0 : summary.succeeded + summary.failed + summary.cancelled;
  const refresh = () => {
    jobs.refresh();
    loaded.reload();
  };
  const run = async (action: () => Promise<unknown>) => {
    if (acting.current) return;
    acting.current = true;
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (caught) {
      setError(describeError(caught));
    } finally {
      acting.current = false;
      setBusy(false);
      refresh();
    }
  };
  const changeFilters = () => {
    setPage(0);
    setOpen(null);
  };
  return (
    <Page
      title="Jobs"
      count={current?.total ?? null}
      countTitle="Operations in this workspace"
      actions={
        <JobsActions
          busy={busy}
          cancellable={jobs.active > 0}
          retryable={(summary?.failed ?? 0) + (summary?.cancelled ?? 0)}
          finished={finished}
          onMove={() => setMoving(true)}
          run={run}
        />
      }
      toolbar={
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-sm font-medium">Operations</span>
          <label className="flex items-center gap-2 text-sm">
            Status
            <select
              className={SELECT}
              value={status}
              onChange={(event) => {
                setStatus(event.target.value as JobStatus | '');
                changeFilters();
              }}
            >
              <option value="">All</option>
              {JobStatusSchema.options.map((value) => (
                <option key={value} value={value}>
                  {JOB_STATUS_LABELS[value]}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-2 text-sm">
            Provider
            <select
              className={SELECT}
              value={provider}
              onChange={(event) => {
                setProvider(event.target.value);
                changeFilters();
              }}
            >
              <option value="">All providers</option>
              {providers.list?.providers.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.name}
                </option>
              ))}
              <option value=":removed">Removed providers</option>
            </select>
          </label>
          <div className="ml-auto flex items-center gap-2">
            {loaded.loading && <Spinner />}
            <button type="button" className={BUTTON} onClick={refresh}>
              Refresh
            </button>
          </div>
        </div>
      }
    >
      {(error ?? loaded.error) !== null && (
        <div className="mb-3 flex items-center gap-3">
          <p role="alert" className={ALERT}>
            {error ?? loaded.error}
          </p>
          <button type="button" className={BUTTON} onClick={() => loaded.reload()}>
            Retry
          </button>
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-auto">
        {current?.items.map((operation) => (
          <OperationRow
            key={operation.id}
            operation={operation}
            open={open === operation.id}
            onToggle={() => setOpen(open === operation.id ? null : operation.id)}
          >
            {open === operation.id ? renderJobs(operation.id) : null}
          </OperationRow>
        ))}
        {current?.total === 0 && <p className={MUTED}>No jobs</p>}
        {current === null && loaded.loading && <Spinner size="large" />}
      </div>
      {current !== null && (
        <div className="flex shrink-0 items-center justify-end gap-3 pt-3 text-sm">
          <button
            type="button"
            className={BUTTON}
            disabled={page === 0 || loaded.loading}
            onClick={() => {
              setPage(page - 1);
              setOpen(null);
            }}
          >
            Previous
          </button>
          <span>
            {page + 1} / {Math.max(1, Math.ceil(current.total / PAGE_SIZE))}
          </span>
          <button
            type="button"
            className={BUTTON}
            disabled={(page + 1) * PAGE_SIZE >= current.total || loaded.loading}
            onClick={() => {
              setPage(page + 1);
              setOpen(null);
            }}
          >
            Next
          </button>
        </div>
      )}
      {moving && (
        <MoveJobsDialog
          source={undefined}
          onClose={() => {
            setMoving(false);
            refresh();
          }}
        />
      )}
    </Page>
  );
}

/** One expandable operation, with counts for all members regardless of summary filters. */
function OperationRow({
  operation: op,
  open,
  onToggle,
  children,
}: {
  operation: JobOperation;
  open: boolean;
  onToggle(): void;
  children: ReactNode;
}) {
  const id = useId();
  const done = op.succeeded + op.failed + op.cancelled;
  const Icon = open ? ChevronDown : ChevronRight;
  const active = op.queued + op.running + op.waiting;
  let status = op.failed > 0 ? 'Finished with errors' : 'Finished';
  if (active > 0) status = `${op.running} running`;
  return (
    <section className={`mb-2 rounded-control border bg-surface ${BORDER}`}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={onToggle}
        className={`flex w-full items-center gap-3 rounded-control p-4 text-left hover:bg-raised ${FOCUS}`}
      >
        <Icon size={18} className="shrink-0" aria-hidden />
        <div className="min-w-0 flex-1">
          <div className="truncate font-medium">
            {op.name ?? JOB_TYPE_LABELS[op.type] ?? op.type}
            {op.assetName !== null && ` · ${op.assetName}`}
          </div>
          <div className={`mt-1 text-xs ${MUTED}`}>{formatDateTime(op.createdAt)}</div>
        </div>
        <div className="w-48 shrink-0">
          <span className="text-sm tabular-nums">
            {done} / {op.total} finished
          </span>
          <progress
            aria-label="Operation progress"
            className="mt-1 block h-1 w-full accent-accent"
            max={op.total}
            value={done}
          />
        </div>
        <div className="flex w-44 shrink-0 flex-wrap gap-x-3 gap-y-1 text-xs">
          <span>{status}</span>
          {op.queued > 0 && <span className={MUTED}>{op.queued} queued</span>}
          {op.waiting > 0 && <span>{op.waiting} waiting</span>}
          {op.failed > 0 && <span className="text-danger">{op.failed} failed</span>}
          {op.cancelled > 0 && <span className={MUTED}>{op.cancelled} cancelled</span>}
        </div>
      </button>
      {open && (
        <div id={id} className={`border-t ${BORDER}`}>
          {children}
        </div>
      )}
    </section>
  );
}

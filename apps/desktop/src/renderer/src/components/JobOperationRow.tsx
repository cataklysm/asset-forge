import { useId, type ReactNode } from 'react';
import { ChevronDown, ChevronRight, CircleAlert, CircleCheck, CircleX, Clock, LoaderCircle } from 'lucide-react';
import type { JobOperation } from '@assetforge/contracts';
import { formatDateTime } from '../format';
import { JOB_TYPE_LABELS } from '../labels';
import { BORDER, FOCUS, MUTED } from '../ui';

/** Describes the current work or its outcome, rather than treating every terminal job as a success.
 * @param operation complete operation counts
 * @returns the visible state
 */
function statusLabel(operation: JobOperation): string {
  if (operation.running > 0) return 'Running';
  if (operation.waiting > 0) return 'Waiting';
  if (operation.queued > 0) return 'Queued';
  if (operation.failed > 0) return operation.succeeded === 0 ? 'Failed' : 'Completed with errors';
  if (operation.cancelled > 0) return operation.succeeded === 0 ? 'Cancelled' : 'Completed with cancellations';
  return 'Completed';
}

/** A warning stays visible even while the remaining jobs are still being processed.
 * @param operation complete operation counts
 * @returns the status icon and its semantic colour classes
 */
function statusAppearance(operation: JobOperation) {
  if (operation.failed > 0) return { Icon: CircleAlert, tone: 'text-danger border-danger/30 bg-danger/10' };
  if (operation.cancelled > 0) return { Icon: CircleX, tone: 'text-warning border-warning/30 bg-warning/10' };
  if (operation.running > 0) return { Icon: LoaderCircle, tone: 'text-accent border-accent/30 bg-accent-soft' };
  if (operation.queued + operation.waiting > 0)
    return { Icon: Clock, tone: 'text-accent border-accent/30 bg-accent-soft' };
  return { Icon: CircleCheck, tone: 'text-success border-success/30 bg-success/10' };
}

/** The operation name, status badge and date.
 * @param props the complete operation
 * @returns the heading
 */
function OperationHeading(props: { operation: JobOperation }) {
  const { operation } = props;
  const { Icon, tone } = statusAppearance(operation);
  const title = [operation.name ?? JOB_TYPE_LABELS[operation.type] ?? operation.type, operation.assetName]
    .filter(Boolean)
    .join(' · ');
  return (
    <div className="min-w-0">
      <div className="truncate font-semibold" title={title}>
        {title}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2">
        <span
          className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-medium ${tone}`}
        >
          <Icon size={13} aria-hidden />
          {statusLabel(operation)}
        </span>
        <span className={`text-xs ${MUTED}`}>{formatDateTime(operation.createdAt)}</span>
      </div>
    </div>
  );
}

/** Successful, failed and cancelled jobs each keep their own colour in the progress track.
 * @param props the complete operation and its processed count
 * @returns the accessible progress indicator
 */
function ProgressTrack(props: { operation: JobOperation; done: number }) {
  const { operation, done } = props;
  const outcome = `${operation.succeeded} succeeded, ${operation.failed} failed, ${operation.cancelled} cancelled; ${done} of ${operation.total} processed`;
  const segments = [
    { count: operation.succeeded, color: 'bg-success' },
    { count: operation.failed, color: 'bg-danger' },
    { count: operation.cancelled, color: 'bg-warning' },
  ];
  return (
    <div
      role="progressbar"
      aria-label="Operation progress"
      aria-valuemin={0}
      aria-valuemax={operation.total}
      aria-valuenow={done}
      aria-valuetext={outcome}
      className="my-2 flex h-1.5 overflow-hidden rounded-full bg-line"
    >
      {segments.map(({ count, color }) => (
        <span
          key={color}
          className={color}
          style={{ width: `${operation.total > 0 ? (count / operation.total) * 100 : 0}%` }}
        />
      ))}
    </div>
  );
}

/** Visible outcomes accompany the track so the result never depends on colour alone.
 * @param props the complete operation
 * @returns counts for its outcome and any remaining work
 */
function OperationProgress(props: { operation: JobOperation }) {
  const { operation } = props;
  const done = operation.succeeded + operation.failed + operation.cancelled;
  return (
    <div className="min-w-0">
      <span className="text-xs tabular-nums text-muted">
        {done} / {operation.total} finished
      </span>
      <ProgressTrack operation={operation} done={done} />
      <div className="grid grid-cols-3 items-start gap-2 text-xs tabular-nums">
        <div className="flex flex-col items-start gap-1">
          <span className={operation.succeeded > 0 ? 'text-success' : MUTED}>{operation.succeeded} succeeded</span>
          {operation.failed > 0 && <span className="font-medium text-danger">{operation.failed} failed</span>}
          {operation.cancelled > 0 && <span className="text-warning">{operation.cancelled} cancelled</span>}
        </div>
        <div className="flex flex-col items-center gap-1 text-center">
          {operation.running > 0 && <span>{operation.running} running</span>}
          {operation.waiting > 0 && <span>{operation.waiting} waiting</span>}
        </div>
        <div className="text-right">
          {operation.queued > 0 && <span className={MUTED}>{operation.queued} queued</span>}
        </div>
      </div>
    </div>
  );
}

/** An expandable operation with a lazily mounted detail list. */
interface Props {
  operation: JobOperation;
  open: boolean;
  onToggle(): void;
  children: ReactNode;
}

/** One operation, with counts for all its members regardless of the list filters.
 * @param props the operation, disclosure state and its lazily loaded jobs
 * @returns the summary and expanded detail area
 */
export function JobOperationRow(props: Props) {
  const { operation, open, onToggle, children } = props;
  const id = useId();
  const Icon = open ? ChevronDown : ChevronRight;
  return (
    <section className={`mb-3 overflow-hidden rounded-tile border bg-surface ${BORDER}`}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={onToggle}
        className={`flex w-full items-start gap-3 rounded-control p-4 text-left hover:bg-raised ${FOCUS}`}
      >
        <Icon size={18} className="mt-1 shrink-0 text-muted" aria-hidden />
        <div className="grid min-w-0 flex-1 gap-4 min-[1100px]:grid-cols-[minmax(0,1fr)_18rem]">
          <OperationHeading operation={operation} />
          <OperationProgress operation={operation} />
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

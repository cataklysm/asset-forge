import type { FileRole } from '@assetforge/contracts';
import { label, IMPORT_DESTINATION_LABEL } from '../labels';
import { BORDER, LABEL } from '../ui';

/** A captured destination, shared by local, ZIP, URL and gallery import flows. */
export interface ImportDestinationValue {
  name: string;
  role?: FileRole;
}

/**
 * Shows where this batch will go, independently of later role changes.
 * @param props the destination captured before opening the source form
 * @returns the destination summary
 */
export function ImportDestination({ name, role }: ImportDestinationValue) {
  return (
    <div className={`flex min-w-0 items-center gap-2 rounded-control border px-3 py-2 text-sm ${BORDER}`}>
      <span className={LABEL}>{IMPORT_DESTINATION_LABEL}</span>
      <span className="min-w-0 flex-1 truncate" title={name}>
        {name}
      </span>
      {role !== undefined && <span className="shrink-0 text-muted">{label(role)}</span>}
    </div>
  );
}

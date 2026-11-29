import { File, Maximize2 } from 'lucide-react';
import type { DuplicateDetail, DuplicateFile } from '@assetforge/contracts';
import { formatBytes } from '../format';
import { formatLabel, previewUrl } from '../media-url';
import { BUTTON_INLINE, FOCUS } from '../ui';

/** Small media preview shared by group and file cards. */
export function DuplicatePicture({ file, className = '' }: { file: DuplicateFile; className?: string }) {
  return (
    <div className={`flex items-center justify-center overflow-hidden bg-surface ${className}`}>
      {file.thumbnail ? (
        <img loading="lazy" src={previewUrl(file.id, 'detail')} alt="" className="h-full w-full object-contain" />
      ) : (
        <File size={28} className="text-muted" aria-hidden />
      )}
    </div>
  );
}

interface Props {
  member: DuplicateDetail['items'][number];
  reference: DuplicateFile;
  selected: boolean;
  busy: boolean;
  onSelect(): void;
  onOpen(): void;
  onDismiss(): void;
  onOpenAsset(id: string): void;
}
/** Review card with explicit selection; reference means the comparison anchor, never an automatic keep/delete decision. */
export function DuplicateFileCard({
  member,
  reference,
  selected,
  busy,
  onSelect,
  onOpen,
  onDismiss,
  onOpenAsset,
}: Props) {
  const { file } = member;
  const anchor = file.id === reference.id;
  const exact = file.sha256 === reference.sha256;
  return (
    <article className={`overflow-hidden rounded-lg border bg-surface ${selected ? 'border-accent' : 'border-line'}`}>
      <div className="relative">
        <button
          type="button"
          aria-label={`View ${file.originalName}`}
          className={`block w-full ${FOCUS}`}
          onClick={onOpen}
        >
          <DuplicatePicture file={file} className="h-44" />
          <span className="absolute bottom-2 right-2 rounded bg-raised p-1.5 text-muted">
            <Maximize2 size={15} aria-hidden />
          </span>
        </button>
        <label className="absolute left-3 top-3 flex items-center gap-2 rounded bg-raised px-2 py-1 text-xs">
          <input
            type="checkbox"
            aria-label={`Select ${file.originalName}`}
            checked={selected}
            disabled={busy}
            onChange={onSelect}
            className="accent-accent"
          />
          {anchor ? 'Reference' : exact ? 'Identical file' : 'Visual match'}
        </label>
      </div>
      <div className="space-y-3 p-4 text-sm">
        <h3 className="truncate font-medium" title={file.originalName}>
          {file.originalName}
        </h3>
        <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-muted">
          <dt className="sr-only">Resolution</dt>
          <dd className="text-text">
            {file.width && file.height ? `${file.width} × ${file.height}` : 'No image dimensions'}
          </dd>
          <dt className="sr-only">Size</dt>
          <dd className="text-right">{formatBytes(file.sizeBytes)}</dd>
          <dt className="sr-only">Format</dt>
          <dd>{formatLabel(file.originalName)}</dd>
          <dt className="sr-only">Match</dt>
          <dd className="text-right">{exact ? 'Same SHA-256' : `${member.distance ?? '—'} / 64 hash difference`}</dd>
        </dl>
        <div className="flex min-w-0 items-center justify-between gap-3 border-t border-line pt-3">
          {file.assetId ? (
            <button
              type="button"
              className={`min-w-0 truncate text-accent ${FOCUS}`}
              onClick={() => onOpenAsset(file.assetId!)}
            >
              {file.assetName}
            </button>
          ) : (
            <span className="text-muted">Inbox</span>
          )}
          {!exact && (
            <button type="button" className={BUTTON_INLINE} disabled={busy} onClick={onDismiss}>
              {member.ignored ? 'Restore match' : 'Not a duplicate'}
            </button>
          )}
        </div>
      </div>
    </article>
  );
}

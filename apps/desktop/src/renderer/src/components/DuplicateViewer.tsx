import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { useEffect, useState, type KeyboardEvent } from 'react';
import type { DuplicateFile, DuplicateQuery, FileRecord } from '@assetforge/contracts';
import { call, describeError } from '../api';
import { formatBytes } from '../format';
import { ALERT, BUTTON, ICON_BUTTON } from '../ui';
import { Dialog } from './Dialog';
import { ImageStage, type ViewerControls } from './ImageStage';
import { ViewerToolbar } from './ViewerToolbar';

interface Props {
  query: DuplicateQuery;
  groupId: string;
  initialIndex: number;
  total: number;
  onClose(): void;
}

/** @param query current match options @param groupId content reference @param index position in the group @returns just the current viewer record and its comparison metadata */
async function loadViewerFile(
  query: DuplicateQuery,
  groupId: string,
  index: number,
): Promise<{ file: FileRecord; metadata: DuplicateFile }> {
  const page = await call('duplicates:group', { ...query, id: groupId, offset: index, limit: 1 });
  const metadata = page.items[0]?.file;
  if (!metadata) throw new Error('This match is no longer available.');
  const files = await call('files:list', { scope: { kind: 'all' }, ids: [metadata.id], offset: 0, limit: 1 });
  if (!files.items[0]) throw new Error('This file is no longer available.');
  return { metadata, file: files.items[0] };
}
/** One record at a time, with the existing zoom/pan/rotation stage and keyboard navigation across the entire group. */
export function DuplicateViewer({ query, groupId, initialIndex, total, onClose }: Props) {
  const [index, setIndex] = useState(initialIndex);
  const [file, setFile] = useState<FileRecord | null>(null);
  const [metadata, setMetadata] = useState<DuplicateFile | null>(null);
  const [controls, setControls] = useState<ViewerControls | null>(null);
  const [error, setError] = useState<string | null>(null);
  const key = JSON.stringify(query);
  useEffect(() => {
    let alive = true;
    setFile(null);
    setMetadata(null);
    setControls(null);
    setError(null);
    void loadViewerFile(query, groupId, index)
      .then((result) => {
        if (alive) {
          setMetadata(result.metadata);
          setFile(result.file);
        }
      })
      .catch((cause) => {
        if (alive) setError(describeError(cause));
      });
    return () => {
      alive = false;
    };
  }, [key, groupId, index]);
  function keyDown(event: KeyboardEvent) {
    if (
      event.target instanceof HTMLInputElement ||
      event.target instanceof HTMLSelectElement ||
      event.ctrlKey ||
      event.altKey ||
      event.metaKey
    )
      return;
    const actions: Record<string, () => void> = {
      ArrowLeft: () => setIndex((value) => Math.max(0, value - 1)),
      ArrowRight: () => setIndex((value) => Math.min(total - 1, value + 1)),
      '+': () => controls?.zoomIn(),
      '-': () => controls?.zoomOut(),
      '0': () => controls?.fit(),
      '1': () => controls?.actual(),
      r: () => controls?.rotate(),
    };
    if (actions[event.key]) {
      event.preventDefault();
      actions[event.key]!();
    }
  }
  return (
    <Dialog open title="Compare duplicate" onClose={onClose} size="detail">
      <div className="flex h-full flex-col" onKeyDown={keyDown}>
        <header className="flex items-center justify-between gap-3 border-b border-line p-3">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              aria-label="Previous image"
              disabled={index === 0}
              className={ICON_BUTTON}
              onClick={() => setIndex(index - 1)}
            >
              <ChevronLeft size={18} />
            </button>
            <span className="text-sm text-muted">
              {index + 1} / {total}
            </span>
            <button
              type="button"
              aria-label="Next image"
              disabled={index >= total - 1}
              className={ICON_BUTTON}
              onClick={() => setIndex(index + 1)}
            >
              <ChevronRight size={18} />
            </button>
            <span className="truncate text-sm">{file?.originalName}</span>
          </div>
          <div className="flex items-center gap-3">
            <ViewerToolbar controls={controls} fullscreen={null} />
            <button type="button" aria-label="Close viewer" className={ICON_BUTTON} onClick={onClose}>
              <X size={18} />
            </button>
          </div>
        </header>
        <div className="flex min-h-0 flex-1">
          <aside className="w-64 shrink-0 space-y-6 overflow-auto border-r border-line p-5 text-sm">
            <div>
              <p className="mb-2 text-xs text-muted">FILE</p>
              <p className="break-words font-medium">{metadata?.originalName}</p>
            </div>
            <div>
              <p className="mb-2 text-xs text-muted">LOCATION</p>
              <p>{metadata?.assetName ?? 'Inbox'}</p>
            </div>
            <dl className="space-y-2 text-muted">
              <dt>Resolution</dt>
              <dd className="text-text">
                {metadata?.width} × {metadata?.height}
              </dd>
              <dt>File size</dt>
              <dd className="text-text">{formatBytes(metadata?.sizeBytes ?? 0)}</dd>
              <dt>Format</dt>
              <dd className="text-text">{metadata?.mimeType}</dd>
            </dl>
            <p className="text-xs leading-6 text-muted">
              ← → Navigate
              <br />+ − Zoom · 0 Fit · 1 Actual pixels
              <br />R Rotate · Esc Close
            </p>
            {file?.openable && (
              <button
                type="button"
                className={BUTTON}
                onClick={() =>
                  void call('files:openExternal', { fileId: file.id }).catch((cause) => setError(describeError(cause)))
                }
              >
                Open original
              </button>
            )}
          </aside>
          <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
            {error ? (
              <p role="alert" className={ALERT}>
                {error}
              </p>
            ) : file?.previewable ? (
              <ImageStage file={file} onControls={setControls} />
            ) : (
              <p className="m-auto text-sm text-muted">
                {file ? 'Preview unavailable for this format.' : 'Loading image…'}
              </p>
            )}
          </div>
        </div>
      </div>
    </Dialog>
  );
}

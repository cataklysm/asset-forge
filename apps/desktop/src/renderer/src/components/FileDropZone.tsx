import { Upload } from 'lucide-react';
import { useEffect, useRef, useState, type DragEvent, type ReactNode } from 'react';
import type { FileRole } from '@assetforge/contracts';
import { dropFilesTitle, IMPORT_BUSY_MESSAGE, IMPORT_UNAVAILABLE_MESSAGE, label } from '../labels';
import { useStorageAvailable } from '../storage-context';

/**
 * Checks the drag's advertised types without touching bytes or guessing from dragged text.
 * @param transfer the browser drag data
 * @returns whether native file items are advertised
 */
export function isFileDrag(transfer: DataTransfer | null): boolean {
  return transfer !== null && Array.from(transfer.types ?? []).includes('Files');
}

/** Prevents browser file navigation throughout a workspace; ordinary text/link drops retain their defaults. */
export function usePreventFileNavigation(): void {
  useEffect(() => {
    const prevent = (event: globalThis.DragEvent) => {
      if (isFileDrag(event.dataTransfer)) event.preventDefault();
    };
    window.addEventListener('dragover', prevent);
    window.addEventListener('drop', prevent);
    return () => {
      window.removeEventListener('dragover', prevent);
      window.removeEventListener('drop', prevent);
    };
  }, []);
}

/** A file-browser surface accepting external files, regardless of its grid/table or filter state. */
interface Props {
  destinationName: string;
  role?: FileRole;
  busy: boolean;
  onFiles(files: File[]): void;
  children: ReactNode;
}

/**
 * Shows the destination while files hover, then passes the complete drop through the shared import flow.
 * @param props destination, local busy flag and file-browser content
 * @returns the drop surface
 */
export function FileDropZone({ destinationName, role, busy, onFiles, children }: Props) {
  const available = useStorageAvailable();
  const depth = useRef(0);
  const [hovering, setHovering] = useState(false);
  useEffect(() => {
    const reset = () => {
      depth.current = 0;
      setHovering(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') reset();
    };
    window.addEventListener('blur', reset);
    window.addEventListener('dragend', reset);
    window.addEventListener('drop', reset);
    window.addEventListener('keydown', escape);
    return () => {
      window.removeEventListener('blur', reset);
      window.removeEventListener('dragend', reset);
      window.removeEventListener('drop', reset);
      window.removeEventListener('keydown', escape);
    };
  }, []);

  function enter(event: DragEvent<HTMLDivElement>) {
    if (!isFileDrag(event.dataTransfer)) return;
    event.preventDefault();
    depth.current += 1;
    setHovering(true);
  }

  return (
    <div
      role="region"
      aria-label={`Import files to ${destinationName}`}
      tabIndex={-1}
      className="relative flex min-h-0 flex-1 flex-col"
      onDragEnter={enter}
      onDragOver={(event) => {
        if (!isFileDrag(event.dataTransfer)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = busy || !available ? 'none' : 'copy';
      }}
      onDragLeave={(event) => {
        if (!isFileDrag(event.dataTransfer)) return;
        depth.current = Math.max(0, depth.current - 1);
        if (
          depth.current === 0 ||
          (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget))
        ) {
          depth.current = 0;
          setHovering(false);
        }
      }}
      onDrop={(event) => {
        if (!isFileDrag(event.dataTransfer)) return;
        event.preventDefault();
        event.stopPropagation();
        depth.current = 0;
        setHovering(false);
        event.currentTarget.focus();
        onFiles(Array.from(event.dataTransfer.files));
      }}
    >
      {children}
      {hovering && (
        <div
          role="status"
          className="pointer-events-none absolute inset-0 z-40 flex flex-col items-center justify-center gap-3 rounded-dialog border-2 border-dashed border-accent bg-bg/95 p-6 text-center text-text"
        >
          <Upload size={30} className="text-accent" aria-hidden />
          <p className="text-lg font-semibold">
            {!available ? IMPORT_UNAVAILABLE_MESSAGE : busy ? IMPORT_BUSY_MESSAGE : dropFilesTitle(destinationName)}
          </p>
          {role !== undefined && <p className="text-sm text-muted">{label(role)}</p>}
        </div>
      )}
    </div>
  );
}

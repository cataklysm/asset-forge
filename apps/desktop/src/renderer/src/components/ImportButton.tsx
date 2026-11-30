import { ChevronDown, Download, FolderOpen, Globe, Link, X } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { FileRoleSchema, type FileRole } from '@assetforge/contracts';
import {
  IMPORT_FILES_LABEL,
  IMPORT_LABEL,
  IMPORT_OPTIONS_LABEL,
  IMPORT_ROLE_LABEL,
  SITE_IMPORT_LABEL,
  URL_IMPORT_LABEL,
} from '../labels';
import { roleOptions } from '../role-options';
import { useStorageAvailable } from '../storage-context';
import { BORDER, BUTTON_PRIMARY, FOCUS, ICON_BUTTON_INLINE, LABEL, SELECT } from '../ui';
import { ImportDestination } from './ImportDestination';

/** A single import entry, with the shared destination and three source actions. */
interface Props {
  destinationName: string;
  role?: FileRole;
  onRoleChange?(role: FileRole): void;
  disabled: boolean;
  triggerRef?: RefObject<HTMLButtonElement | null>;
  onFiles(): void;
  onUrls(): void;
  onSite(): void;
}

/**
 * Opens a compact nonmodal popover; normal Tab order includes its role control and source buttons.
 * @param props captured destination, role and existing source actions
 * @returns the import trigger and popover
 */
export function ImportButton(props: Props) {
  const available = useStorageAvailable();
  const ownTrigger = useRef<HTMLButtonElement>(null);
  const trigger = props.triggerRef ?? ownTrigger;
  const panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState({ top: 0, left: 0 });
  const panelId = useId();
  const visible = open && !props.disabled && available;

  useLayoutEffect(() => {
    if (!visible) return;
    const place = () => {
      const rect = trigger.current?.getBoundingClientRect();
      if (rect === undefined) return;
      const height = panel.current?.getBoundingClientRect().height ?? 280;
      const width = Math.min(336, window.innerWidth - 24);
      setPosition({
        left: Math.max(12, Math.min(rect.right - width, window.innerWidth - width - 12)),
        top: Math.max(12, Math.min(rect.bottom + 8, window.innerHeight - height - 12)),
      });
    };
    place();
    panel.current?.querySelector<HTMLElement>('select, button')?.focus();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [visible, trigger]);

  useEffect(() => {
    if (!visible) return;
    const outside = (event: Event) => {
      const target = event.target;
      if (target instanceof Node && !panel.current?.contains(target) && !trigger.current?.contains(target))
        setOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
    };
  }, [visible, trigger]);

  function select(action: () => void) {
    setOpen(false);
    trigger.current?.focus();
    action();
  }

  return (
    <>
      <button
        ref={trigger}
        type="button"
        className={BUTTON_PRIMARY}
        disabled={props.disabled || !available}
        aria-haspopup="dialog"
        aria-expanded={visible}
        aria-controls={visible ? panelId : undefined}
        onClick={() => setOpen((value) => !value)}
      >
        <Download size={16} aria-hidden />
        {IMPORT_LABEL}
        <ChevronDown size={14} aria-hidden />
      </button>
      {visible &&
        createPortal(
          <div
            ref={panel}
            id={panelId}
            role="dialog"
            aria-label={IMPORT_OPTIONS_LABEL}
            style={position}
            className={`fixed z-50 w-[min(21rem,calc(100vw-1.5rem))] max-h-[calc(100dvh-1.5rem)] overflow-auto rounded-dialog border bg-surface p-3 text-text shadow-lg ${BORDER}`}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                setOpen(false);
                trigger.current?.focus();
              }
            }}
          >
            <div className="mb-3 flex items-center justify-between">
              <span className="text-sm font-semibold">{IMPORT_LABEL}</span>
              <button
                type="button"
                className={ICON_BUTTON_INLINE}
                aria-label="Close import options"
                onClick={() => {
                  setOpen(false);
                  trigger.current?.focus();
                }}
              >
                <X size={14} aria-hidden />
              </button>
            </div>
            <ImportDestination name={props.destinationName} />
            {props.role !== undefined && (
              <label className={`mt-3 flex items-center justify-between gap-3 ${LABEL}`}>
                {IMPORT_ROLE_LABEL}
                <select
                  aria-label="Role for imported files"
                  title={IMPORT_ROLE_LABEL}
                  className={`${SELECT} min-w-0 flex-1`}
                  value={props.role}
                  onChange={(event) => props.onRoleChange?.(FileRoleSchema.parse(event.target.value))}
                >
                  {roleOptions()}
                </select>
              </label>
            )}
            <div className={`mt-3 space-y-1 border-t pt-2 ${BORDER}`}>
              {[
                { label: IMPORT_FILES_LABEL, icon: FolderOpen, action: props.onFiles },
                { label: URL_IMPORT_LABEL, icon: Link, action: props.onUrls },
                { label: SITE_IMPORT_LABEL, icon: Globe, action: props.onSite },
              ].map(({ label, icon: Icon, action }) => (
                <button
                  key={label}
                  type="button"
                  className={`flex h-10 w-full items-center gap-3 rounded-control px-3 text-left text-sm hover:bg-raised ${FOCUS}`}
                  onClick={() => select(action)}
                >
                  <Icon size={17} aria-hidden />
                  {label}
                </button>
              ))}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}

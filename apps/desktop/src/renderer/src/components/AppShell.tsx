import {
  ArrowLeft,
  Copy,
  FolderOpen,
  Images,
  Inbox,
  ListChecks,
  Package,
  ScrollText,
  ScanSearch,
  Settings,
  Trash2,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { PausedHost, PausedProvider } from '@assetforge/contracts';
import { describeError, ApiError, onStorageUnreachable } from '../api';
import { StorageAvailableContext, StorageReturnContext } from '../storage-context';
import { usePreventFileNavigation } from './FileDropZone';
import { useSearchShortcut } from '../hooks/useSearchShortcut';
import {
  activeNavLabel,
  ASSETS_NAV_LABEL,
  INBOX_NAV_LABEL,
  JOBS_NAV_LABEL,
  EXTRACTIONS_NAV_LABEL,
  MAIN_NAV_LABEL,
  PROJECTS_NAV_LABEL,
  PROMPTS_LABEL,
  RETRY_LABEL,
  SETTINGS_LABEL,
  TRASH_LABEL,
  trashNavLabel,
  WORKSPACES_BUTTON,
} from '../labels';
import { TRAINING_SETS_LABEL } from '../labels/training-sets';
import { BORDER, BUTTON, FOCUS, MUTED, WARNING } from '../ui';
import { BUSY_TITLE } from './busy-title';
import { BackupBanner } from './BackupBanner';
import { PauseBanner } from './PauseBanner';

export { BUSY_TITLE } from './busy-title';

/** A screen of the main navigation. */
export type Section =
  | 'assets'
  | 'projects'
  | 'prompts'
  | 'trainingSets'
  | 'duplicates'
  | 'inbox'
  | 'trash'
  | 'jobs'
  | 'extractions'
  | 'settings';

/** The props of `AppShell`. */
interface Props {
  /** The name of the open workspace, available in the sidebar's return-button tooltip. */
  workspaceName: string;
  /** The workspace root, available in the same tooltip. */
  rootPath: string;
  /** The section to mark as current; null for none. */
  section: Section | null;
  /** True while an import runs: navigation and Workspaces are then disabled. */
  busy: boolean;
  /** Queued, running and waiting jobs; shown beside the Jobs entry when above zero. */
  activeJobs: number;
  /** Files in the trash; with the assets in the trash shown beside the Trash entry when above zero. */
  trashCount?: number | null;
  /** Assets in the trash; counted beside the files. */
  trashAssetCount?: number;
  /** Projects in the trash; counted beside the files and assets. */
  trashProjectCount?: number;
  /** Every provider whose queue stopped claiming work; each gets a line in the pause banner. */
  paused?: readonly PausedProvider[];
  /** Resumes one provider's queue (`jobs:resume`); a rejection shows in its line. */
  onResume?(providerId: string | null): Promise<void>;
  /** Opens the move dialog for one provider's waiting jobs. */
  onMove?(providerId: string | null): void;
  /** Every download host that stopped claiming work; each gets a line after the provider lines. */
  pausedHosts?: readonly PausedHost[];
  /** Resumes one host (`jobs:resumeHost`); a rejection shows in its line. */
  onResumeHost?(host: string): Promise<void>;
  /** The paused hosts that are the site of a profile: a browser check there offers Open site. */
  checkHosts?: ReadonlySet<string>;
  /** Opens the site check of one host (`sites:openCheck`); a rejection shows in its line. */
  onOpenCheck?(host: string): Promise<void>;
  /** The reason of a failed last backup of the open workspace; null shows no backup line. */
  backupFailure?: string | null;
  /** Opens the Backup section of the settings from the backup line; without it the line opens Settings. */
  onOpenBackupSettings?(): void;
  /** Opens one section. */
  onNavigate(section: Section): void;
  /** Closes the workspace. */
  onClose(): void;
  /** The page. */
  children: ReactNode;
}

/** The entries of the main navigation, in order. */
const NAV: { section: Section; label: string; icon: LucideIcon }[] = [
  { section: 'assets', label: ASSETS_NAV_LABEL, icon: Package },
  { section: 'inbox', label: INBOX_NAV_LABEL, icon: Inbox },
  { section: 'projects', label: PROJECTS_NAV_LABEL, icon: FolderOpen },
  { section: 'prompts', label: PROMPTS_LABEL, icon: ScrollText },
  { section: 'trainingSets', label: TRAINING_SETS_LABEL, icon: Images },
  { section: 'duplicates', label: 'Duplicates', icon: Copy },
  { section: 'trash', label: TRASH_LABEL, icon: Trash2 },
  { section: 'jobs', label: JOBS_NAV_LABEL, icon: ListChecks },
  { section: 'extractions', label: EXTRACTIONS_NAV_LABEL, icon: ScanSearch },
  { section: 'settings', label: SETTINGS_LABEL, icon: Settings },
];

/** Task groups keep the library separate from tools, background work and administration. */
const NAV_GROUPS: { label: string; sections: readonly Section[] }[] = [
  { label: 'Library', sections: ['assets', 'inbox', 'projects'] },
  { label: 'Tools', sections: ['prompts', 'trainingSets', 'duplicates'] },
  { label: 'Activity', sections: ['jobs', 'extractions'] },
  { label: 'Manage', sections: ['trash', 'settings'] },
];

/** The banner text while the storage cannot be reached. */
const UNREACHABLE_MESSAGE = describeError(new ApiError('storage_unreachable', ''));

/** The defaults of the optional props. */
const NOTHING_PAUSED: readonly PausedProvider[] = [];
const NO_PAUSED_HOSTS: readonly PausedHost[] = [];
const NO_CHECK_HOSTS: ReadonlySet<string> = new Set();
const RESOLVED = async () => {};
const IGNORED = () => {};

/**
 * The count shown beside a navigation entry: active jobs for Jobs, trashed files and assets for Trash.
 *
 * @param target the entry
 * @param activeJobs the active jobs
 * @param trashCount the trashed files, or null while unknown
 * @param trashAssetCount the trashed assets
 * @param trashProjectCount the trashed projects
 * @returns the count, or null when nothing is shown
 */
function navCount(
  target: Section,
  activeJobs: number,
  trashCount: number | null,
  trashAssetCount: number,
  trashProjectCount: number,
): number | null {
  if (target === 'jobs' && activeJobs > 0) return activeJobs;
  const trashed = (trashCount ?? 0) + trashAssetCount + trashProjectCount;
  if (target === 'trash' && trashed > 0) return trashed;
  return null;
}

/**
 * The accessible name of a navigation entry that shows a count.
 *
 * @param target the entry
 * @param label its visible label
 * @param count its count, or null
 * @param trashCount the trashed files
 * @param trashAssetCount the trashed assets, named beside the files in the Trash entry
 * @param trashProjectCount the trashed projects, named after the assets
 * @returns the name, or undefined to use the visible label
 */
function navName(
  target: Section,
  label: string,
  count: number | null,
  trashCount: number | null,
  trashAssetCount: number,
  trashProjectCount: number,
): string | undefined {
  if (count === null) return undefined;
  return target === 'trash'
    ? trashNavLabel(trashCount ?? 0, trashAssetCount, trashProjectCount)
    : activeNavLabel(label, count);
}

/** The props of `NavLinks`. */
interface NavLinksProps {
  section: Section | null;
  busy: boolean;
  activeJobs: number;
  trashCount: number | null;
  trashAssetCount: number;
  trashProjectCount: number;
  onNavigate(section: Section): void;
}

/**
 * The main navigation: one link per section, with a count beside Jobs and Trash.
 *
 * @param props the current section, the busy flag, the counts and the navigation callback
 * @returns the navigation
 */
function NavLinks(props: NavLinksProps) {
  const { section, busy, activeJobs, trashCount, trashAssetCount, trashProjectCount, onNavigate } = props;
  return (
    <nav aria-label={MAIN_NAV_LABEL} className="min-h-0 flex-1 space-y-5 overflow-y-auto p-3">
      {NAV_GROUPS.map((group) => (
        <div key={group.label} role="group" aria-label={group.label}>
          <p className="mb-1 px-3 text-[11px] font-semibold uppercase tracking-wider text-muted" aria-hidden>
            {group.label}
          </p>
          {NAV.filter((entry) => group.sections.includes(entry.section)).map(
            ({ section: target, label, icon: Icon }) => {
              const count = navCount(target, activeJobs, trashCount, trashAssetCount, trashProjectCount);
              const name = navName(target, label, count, trashCount, trashAssetCount, trashProjectCount);
              return (
                <a
                  key={target}
                  href="#"
                  aria-label={name}
                  aria-current={section === target ? 'page' : undefined}
                  aria-disabled={busy || undefined}
                  title={busy ? BUSY_TITLE : undefined}
                  onClick={(event) => {
                    event.preventDefault();
                    if (!busy) onNavigate(target);
                  }}
                  className={`flex h-9 shrink-0 items-center gap-2.5 rounded-control px-3 text-sm text-muted aria-[current=page]:bg-nav-active aria-[current=page]:font-medium aria-[current=page]:text-accent aria-disabled:opacity-50 ${
                    busy ? '' : 'hover:bg-raised'
                  } ${FOCUS}`}
                >
                  <Icon size={18} aria-hidden />
                  {label}
                  {count !== null && <span className={`ml-auto text-sm tabular-nums ${MUTED}`}>{count}</span>}
                </a>
              );
            },
          )}
        </div>
      ))}
    </nav>
  );
}

/**
 * The banner while the storage cannot be reached. Retry remounts the page, so it waits while an import runs:
 * the remount would drop the page's busy block while the main process still imports.
 *
 * @param props the busy flag and the retry
 * @returns the banner
 */
function StorageBanner({ busy, onRetry }: { busy: boolean; onRetry(): void }) {
  return (
    <div role="alert" className={`m-6 mb-0 flex items-center justify-between gap-4 ${WARNING}`}>
      <span>{UNREACHABLE_MESSAGE}</span>
      <button
        type="button"
        className={BUTTON}
        aria-disabled={busy || undefined}
        title={busy ? BUSY_TITLE : undefined}
        onClick={() => {
          if (!busy) onRetry();
        }}
      >
        {RETRY_LABEL}
      </button>
    </div>
  );
}

/**
 * The application frame: sidebar, the alert region and the full-height page slot.
 *
 * @param props the workspace, the navigation state, the paused lanes and their actions, and the page
 * @returns the frame
 */
export function AppShell({
  workspaceName,
  rootPath,
  section,
  busy,
  activeJobs,
  trashCount = null,
  trashAssetCount = 0,
  trashProjectCount = 0,
  paused = NOTHING_PAUSED,
  onResume = RESOLVED,
  onMove = IGNORED,
  pausedHosts = NO_PAUSED_HOSTS,
  onResumeHost = RESOLVED,
  checkHosts = NO_CHECK_HOSTS,
  onOpenCheck = RESOLVED,
  backupFailure = null,
  onOpenBackupSettings,
  onNavigate,
  onClose,
  children,
}: Props) {
  const [unreachable, setUnreachable] = useState(false);
  usePreventFileNavigation();
  // Bumped by Retry; keys the page so it reloads from scratch, and is the storage return signal.
  const [reloadKey, setReloadKey] = useState(0);
  const mainRef = useRef<HTMLElement>(null);

  useEffect(() => onStorageUnreachable(() => setUnreachable(true)), []);
  useSearchShortcut(mainRef);

  return (
    <div className="flex h-screen flex-col bg-bg text-text">
      <div className="flex min-h-0 flex-1">
        <aside className={`flex min-h-0 w-[200px] shrink-0 flex-col border-r ${BORDER}`}>
          <NavLinks
            section={section}
            busy={busy}
            activeJobs={activeJobs}
            trashCount={trashCount}
            trashAssetCount={trashAssetCount}
            trashProjectCount={trashProjectCount}
            onNavigate={onNavigate}
          />
          <div className={`shrink-0 border-t p-3 ${BORDER}`}>
            <p className="mb-2 truncate px-1 text-xs font-medium text-muted" title={rootPath}>
              {workspaceName}
            </p>
            <button
              type="button"
              className={`w-full ${BUTTON}`}
              aria-disabled={busy || undefined}
              title={busy ? BUSY_TITLE : `${workspaceName}\n${rootPath}`}
              onClick={() => {
                if (!busy) onClose();
              }}
            >
              <ArrowLeft size={16} aria-hidden />
              {WORKSPACES_BUTTON}
            </button>
          </div>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          {unreachable && (
            <StorageBanner
              busy={busy}
              onRetry={() => {
                setUnreachable(false);
                setReloadKey((key) => key + 1);
              }}
            />
          )}
          {(paused.length > 0 || pausedHosts.length > 0) && (
            <PauseBanner
              paused={paused}
              pausedHosts={pausedHosts}
              busy={busy}
              checkHosts={checkHosts}
              onResume={onResume}
              onMove={onMove}
              onResumeHost={onResumeHost}
              onOpenCheck={onOpenCheck}
              onSettings={() => onNavigate('settings')}
            />
          )}
          {backupFailure !== null && (
            <BackupBanner
              message={backupFailure}
              busy={busy}
              onSettings={onOpenBackupSettings ?? (() => onNavigate('settings'))}
            />
          )}
          <main ref={mainRef} key={reloadKey} className="flex min-h-0 flex-1 flex-col overflow-auto">
            <StorageAvailableContext.Provider value={!unreachable}>
              <StorageReturnContext.Provider value={reloadKey}>{children}</StorageReturnContext.Provider>
            </StorageAvailableContext.Provider>
          </main>
        </div>
      </div>
    </div>
  );
}

import { useId, useState } from 'react';
import { CheckCheck, LayoutGrid, List, SlidersHorizontal, type LucideIcon } from 'lucide-react';
import { FILE_KIND_OPTIONS, PROPOSALS_BLOCK_ANALYSE_ALL, PROPOSALS_BLOCK_CAPTION_ALL } from '../labels';
import type { AssetView, FileFilters } from '../list-state';
import { ROLES, roleOptions } from '../role-options';
import { BORDER, BUTTON, ICON_BUTTON, SELECT } from '../ui';
import { AnalyseAllButton, CaptionAllButton, useOpenSettings } from './AnalysisDialogs';
import { CaptionFilter, type CaptionFilterValue } from './CaptionFilter';
import { Spinner } from './Spinner';
import { ProposalsToggle } from './ProposalsToggle';
import { SearchField } from './SearchField';
import { TagFilter } from './TagFilter';

// The filter bar of the file browser: search, role, file type, the proposal and caption filters, "Analyse all",
// "Caption all", the view switch and the image tag filter.

const KINDS = FILE_KIND_OPTIONS;

const VIEWS = [
  { view: 'grid', tooltip: 'Show as tiles', icon: LayoutGrid },
  { view: 'table', tooltip: 'Show as table', icon: List },
] satisfies { view: AssetView; tooltip: string; icon: LucideIcon }[];

/** What the toolbar shows and whom it tells about a change. */
export interface FileBrowserToolbarProps {
  /** The number of files in the list; null while unknown. */
  total: number | null;
  /** The list loads in the background while the shown files stay. */
  busy: boolean;
  filters: FileFilters;
  showRoleFilter: boolean;
  view: AssetView;
  /** Whether "Clear filters" is offered. */
  canClear: boolean;
  onClear(): void;
  onFilter(change: Partial<FileFilters>): void;
  onSwitchView(view: AssetView): void;
  /** Selects the matching files across all pages. */
  onSelectAll?(): void;
  selecting?: boolean;
  selectionDisabled?: boolean;
  /** Whole-list actions are hidden while a selection has its own action bar. */
  selectedCount?: number;
  /** The proposal and caption filters, "Analyse all" and "Caption all"; absent where the host offers no analysis. */
  analysis?: {
    /** Whether only files with a tag proposal are shown. */
    proposals: boolean;
    onToggleProposals(): void;
    /** The Caption filter's value. */
    caption: CaptionFilterValue;
    onCaption(value: CaptionFilterValue): void;
    /** Absent offers no "Caption all". */
    onCaptionAll?(): void;
    /** Disables "Analyse all" with this tooltip; null enables it. */
    blocked: string | null;
    onAnalyseAll(): void;
  };
}

/**
 * The filter bar of the file browser.
 *
 * @param props the filters, the view and the handlers
 * @returns the filter bar
 */
export function FileBrowserToolbar(props: FileBrowserToolbarProps) {
  const { total, filters, analysis } = props;
  const settings = useOpenSettings();
  // The proposal filters are list filters only, never part of a target.
  const listOnly = analysis !== undefined && (analysis.proposals || analysis.caption === 'proposal');
  const activeFilters =
    Number(props.showRoleFilter && filters.role !== '') +
    Number(filters.kind !== '') +
    filters.tagNames.length +
    Number(analysis?.proposals === true) +
    Number((analysis?.caption ?? '') !== '');
  const [showFilters, setShowFilters] = useState(activeFilters > 0);
  const panelId = useId();
  return (
    <div className="shrink-0 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <SearchField
          label="Search files"
          placeholder="Search files"
          value={filters.query}
          onChange={(text) => props.onFilter({ query: text })}
        />
        <button
          type="button"
          className={BUTTON}
          aria-expanded={showFilters}
          aria-controls={showFilters ? panelId : undefined}
          aria-label="Filters"
          onClick={() => setShowFilters((value) => !value)}
        >
          <SlidersHorizontal size={15} aria-hidden />
          Filters
          {activeFilters > 0 && (
            <span className="rounded-full bg-accent-soft px-1.5 text-xs text-accent">{activeFilters}</span>
          )}
        </button>
        <div className="flex items-center gap-2 text-sm text-muted">
          <Spinner busy={props.busy} />
          {total !== null && (
            <span className="whitespace-nowrap tabular-nums" aria-live="polite">
              {total} {total === 1 ? 'file' : 'files'}
            </span>
          )}
          {props.canClear && (
            <button type="button" className={BUTTON} onClick={props.onClear}>
              Clear filters
            </button>
          )}
        </div>
        <div className="ml-auto flex items-center gap-2">
          {props.onSelectAll !== undefined && total !== null && total > 0 && (
            <button
              type="button"
              className={BUTTON}
              disabled={props.busy || props.selecting || props.selectionDisabled}
              onClick={props.onSelectAll}
            >
              <CheckCheck size={15} aria-hidden />
              {props.selecting ? 'Selecting…' : 'Select all'}
            </button>
          )}
          {analysis !== undefined && (props.selectedCount ?? 0) === 0 && (
            <AnalyseAllButton
              blocked={listOnly ? PROPOSALS_BLOCK_ANALYSE_ALL : analysis.blocked}
              onClick={analysis.onAnalyseAll}
            />
          )}
          {analysis?.onCaptionAll !== undefined && (props.selectedCount ?? 0) === 0 && (
            <CaptionAllButton
              blocked={listOnly ? PROPOSALS_BLOCK_CAPTION_ALL : analysis.blocked}
              onClick={analysis.onCaptionAll}
            />
          )}
          {VIEWS.map(({ view, tooltip, icon: Icon }) => (
            <button
              key={view}
              type="button"
              className={ICON_BUTTON}
              title={tooltip}
              aria-label={tooltip}
              aria-pressed={props.view === view}
              onClick={() => props.onSwitchView(view)}
            >
              <Icon size={16} aria-hidden />
            </button>
          ))}
        </div>
      </div>
      {showFilters && (
        <div
          id={panelId}
          role="group"
          aria-label="File filters"
          className={`flex flex-wrap items-center gap-3 rounded-control border bg-surface p-3 ${BORDER}`}
        >
          {props.showRoleFilter && <RoleSelect filters={filters} onFilter={props.onFilter} />}
          <KindSelect filters={filters} onFilter={props.onFilter} />
          <TagFilter
            value={filters.tagNames}
            labels={filters.tagLabels}
            title="Image tags"
            onChange={(tagNames, tagLabels) => props.onFilter({ tagNames, tagLabels })}
          />
          {analysis !== undefined && (
            <ProposalsToggle pressed={analysis.proposals} onToggle={analysis.onToggleProposals} />
          )}
          {analysis !== undefined && (
            <label className="flex items-center gap-2 text-sm text-muted">
              Caption status
              <CaptionFilter value={analysis.caption} onChange={analysis.onCaption} />
            </label>
          )}
        </div>
      )}
      {analysis?.blocked != null && (
        <div
          className={`flex flex-wrap items-center justify-between gap-2 rounded-control border bg-surface px-3 py-2 text-sm ${BORDER}`}
        >
          <span className="text-muted">{analysis.blocked}. Set up an analysis provider to tag and caption images.</span>
          <button
            type="button"
            className={BUTTON}
            onClick={settings.open}
            disabled={settings.blocked !== null}
            title={settings.blocked ?? undefined}
          >
            Set up analysis
          </button>
        </div>
      )}
    </div>
  );
}

/** The props of a filter select. */
interface FilterSelectProps {
  filters: FileFilters;
  onFilter(change: Partial<FileFilters>): void;
}

/**
 * The Role filter.
 *
 * @param props the filters and the change handler
 * @returns the select
 */
function RoleSelect({ filters, onFilter }: FilterSelectProps) {
  return (
    <select
      className={SELECT}
      aria-label="Role"
      value={filters.role}
      onChange={(event) => onFilter({ role: ROLES.find((role) => role === event.target.value) ?? '' })}
    >
      <option value="">All roles</option>
      {roleOptions()}
    </select>
  );
}

/**
 * The file type filter.
 *
 * @param props the filters and the change handler
 * @returns the select
 */
function KindSelect({ filters, onFilter }: FilterSelectProps) {
  return (
    <select
      className={SELECT}
      aria-label="File type"
      value={filters.kind}
      onChange={(event) => onFilter({ kind: KINDS.find((option) => option.kind === event.target.value)?.kind ?? '' })}
    >
      <option value="">All file types</option>
      {KINDS.map((option) => (
        <option key={option.kind} value={option.kind}>
          {option.title}
        </option>
      ))}
    </select>
  );
}

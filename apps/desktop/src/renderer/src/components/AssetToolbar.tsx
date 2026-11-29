import { LayoutGrid, List, type LucideIcon } from 'lucide-react';
import { AssetStatusSchema, type AssetType } from '@assetforge/contracts';
import { distinct } from '../format';
import {
  ANALYSE_ASSETS_TITLE,
  CAPTION_ASSETS_TITLE,
  FILE_KIND_OPTIONS,
  FILE_VIEW_KIND_TITLE,
  FILE_VIEW_ROLE_TITLE,
  FILE_VIEW_TAGS_TITLE,
  label,
  PROPOSALS_BLOCK_ANALYSE_ALL,
  PROPOSALS_BLOCK_CAPTION_ALL,
} from '../labels';
import { hasFilters, NO_FILTERS, type AssetFilters, type AssetView } from '../list-state';
import { ROLES, roleOptions } from '../role-options';
import { MAX_SELECTION } from '../selection';
import { ALERT, ICON_BUTTON, SELECT } from '../ui';
import { AnalyseAllButton, CaptionAllButton } from './AnalysisDialogs';
import { CaptionFilter, type CaptionFilterValue } from './CaptionFilter';
import { FilterBar } from './FilterBar';
import { ProjectFilter } from './ProjectFilter';
import { ProposalsToggle } from './ProposalsToggle';
import { ResultStrip } from './ResultStrip';
import { SearchField } from './SearchField';
import { TagFilter } from './TagFilter';

// The toolbar of the asset gallery: the two filter rows, Analyse all, Caption all, the view switch, errors and the start
// strip. With a file kind chosen it is the filter bar of the gallery's file view.

const STATUSES = AssetStatusSchema.options;
const KINDS = FILE_KIND_OPTIONS;

const VIEWS = [
  { view: 'grid', tooltip: 'Show as tiles', icon: LayoutGrid },
  { view: 'table', tooltip: 'Show as table', icon: List },
] satisfies { view: AssetView; tooltip: string; icon: LucideIcon }[];

/** The file view's own filters, which the asset list does not have. */
export interface FileViewFilters {
  /** Whether only files with a tag proposal are shown. */
  proposals: boolean;
  /** Turns the proposal filter on or off. */
  onToggleProposals(): void;
  /** The Caption filter's value. */
  caption: CaptionFilterValue;
  /** Changes the Caption filter. */
  onCaption(value: CaptionFilterValue): void;
}

/** Why Analyse all and Caption all are disabled, each null when it is not. */
interface Blocks {
  analyse: string | null;
  caption: string | null;
}

/** The props of the first filter row. */
interface SearchRowProps {
  /** The filters as typed (the query not debounced). */
  filters: AssetFilters;
  /** Changes some filters; the list starts at the top. */
  onFilterChange(change: Partial<AssetFilters>): void;
  /** The asset types for the type filter. */
  types: readonly AssetType[];
  /** Why Analyse all and Caption all are blocked; null when they are not. */
  analysisBlocked: string | null;
  /** Starts the analysis of the assets the filters match. */
  onAnalyseAll(): void;
  /** Opens the caption start dialog for the assets the filters match. */
  onCaptionAll(): void;
  /** The shown view. */
  view: AssetView;
  /** Switches to another view. */
  onSwitchView(view: AssetView): void;
}

/** The props of the toolbar. */
interface Props extends SearchRowProps {
  /** The number of matching assets, or of matching files in the file view; null until known. */
  total: number | null;
  /** The shown list loads in the background. */
  busy: boolean;
  /** The file view's own filters; absent while the gallery lists assets. */
  fileView?: FileViewFilters;
  /** The load failures of the types and projects. */
  errors: readonly string[];
  /** The title of the last analysis start; null when none is shown. */
  started: string | null;
  /** Hides the start strip. */
  onDismissStarted(): void;
}

/**
 * The gallery toolbar.
 *
 * @param props the filters, the lists they choose from, the view, the total, the errors and the start strip
 * @returns the toolbar
 */
export function AssetToolbar(props: Props) {
  const { filters, onFilterChange, total, errors, started, fileView } = props;
  const noun = fileView === undefined ? 'asset' : 'file';
  return (
    <div className="flex flex-col gap-3">
      <FilterBar
        resultCount={total === null ? null : `${total} ${noun}${total === 1 ? '' : 's'}`}
        countTitle={
          fileView !== undefined && total !== null && total > MAX_SELECTION
            ? `At most ${MAX_SELECTION} files can be selected`
            : undefined
        }
        onClear={hasFilters(filters) ? () => onFilterChange(NO_FILTERS) : null}
        busy={props.busy}
      >
        <SearchRow {...props} blocks={blocksOf(props.analysisBlocked, fileView)} fileView={fileView !== undefined} />
        <FileRow filters={filters} onFilterChange={onFilterChange} fileView={fileView} />
      </FilterBar>
      {distinct(errors).map((message) => (
        <p key={message} role="alert" className={ALERT}>
          {message}
        </p>
      ))}
      {started !== null && <ResultStrip title={started} failures={[]} onDismiss={props.onDismissStarted} />}
    </div>
  );
}

/**
 * Why Analyse all and Caption all are disabled: the proposal filters of the file view are list filters only and never
 * part of a target, else the analysis gate.
 *
 * @param blocked why the analysis is blocked; null when it is not
 * @param fileView the file view's filters; absent in the asset list
 * @returns the reasons for both buttons
 */
function blocksOf(blocked: string | null, fileView: FileViewFilters | undefined): Blocks {
  if (fileView === undefined || (!fileView.proposals && fileView.caption !== 'proposal')) {
    return { analyse: blocked, caption: blocked };
  }
  return { analyse: PROPOSALS_BLOCK_ANALYSE_ALL, caption: PROPOSALS_BLOCK_CAPTION_ALL };
}

/**
 * Search, type, status and project, then Analyse all, Caption all and the view switch.
 *
 * @param props the filters, the types and projects, the analysis, the view and whether the file view is shown
 * @returns the row's controls
 */
function SearchRow({
  filters,
  onFilterChange,
  types,
  blocks,
  fileView,
  onAnalyseAll,
  onCaptionAll,
  view,
  onSwitchView,
}: SearchRowProps & { blocks: Blocks; fileView: boolean }) {
  return (
    <>
      <SearchField
        label="Search assets"
        placeholder="Search assets"
        value={filters.query}
        onChange={(text) => onFilterChange({ query: text })}
      />
      <select
        className={SELECT}
        aria-label="Type"
        value={filters.typeId}
        onChange={(event) => onFilterChange({ typeId: event.target.value })}
      >
        <option value="">All types</option>
        {types.map((type) => (
          <option key={type.id} value={type.id}>
            {type.name}
          </option>
        ))}
      </select>
      <select
        className={SELECT}
        aria-label="Status"
        value={filters.status}
        onChange={(event) => onFilterChange({ status: STATUSES.find((status) => status === event.target.value) ?? '' })}
      >
        <option value="">All statuses</option>
        {STATUSES.map((status) => (
          <option key={status} value={status}>
            {label(status)}
          </option>
        ))}
      </select>
      <ProjectFilter projectId={filters.projectId} onChange={(projectId) => onFilterChange({ projectId })} />
      <div className="ml-auto flex items-center gap-2">
        <AnalyseAllButton
          blocked={blocks.analyse}
          {...(fileView ? {} : { title: ANALYSE_ASSETS_TITLE })}
          onClick={onAnalyseAll}
        />
        <CaptionAllButton
          blocked={blocks.caption}
          {...(fileView ? {} : { title: CAPTION_ASSETS_TITLE })}
          onClick={onCaptionAll}
        />
        {VIEWS.map(({ view: option, tooltip, icon: Icon }) => (
          <button
            key={option}
            type="button"
            className={ICON_BUTTON}
            title={tooltip}
            aria-label={tooltip}
            aria-pressed={view === option}
            onClick={() => onSwitchView(option)}
          >
            <Icon size={16} aria-hidden />
          </button>
        ))}
      </div>
    </>
  );
}

/** The props of the second filter row. */
type FileRowProps = Pick<SearchRowProps, 'filters' | 'onFilterChange'> & { fileView: FileViewFilters | undefined };

/**
 * Tags, file role and file kind, and in the file view the proposal and Caption filters.
 *
 * @param props the filters, their change and the file view's filters
 * @returns the row's controls
 */
function FileRow({ filters, onFilterChange, fileView }: FileRowProps) {
  const inFiles = fileView !== undefined;
  return (
    <>
      <TagFilter
        value={filters.tagNames}
        labels={filters.tagLabels}
        title={inFiles ? FILE_VIEW_TAGS_TITLE : 'Assets that carry all these tags, on the asset or on one of its files'}
        onChange={(tagNames, tagLabels) => onFilterChange({ tagNames, tagLabels })}
      />
      <select
        className={SELECT}
        aria-label="Role"
        title={inFiles ? FILE_VIEW_ROLE_TITLE : 'Assets with a file in this role'}
        value={filters.fileRole}
        onChange={(event) => onFilterChange({ fileRole: ROLES.find((role) => role === event.target.value) ?? '' })}
      >
        <option value="">All roles</option>
        {roleOptions()}
      </select>
      <KindSelect filters={filters} onFilterChange={onFilterChange} inFiles={inFiles} />
      {fileView !== undefined && (
        <>
          <ProposalsToggle pressed={fileView.proposals} onToggle={fileView.onToggleProposals} />
          <CaptionFilter value={fileView.caption} onChange={fileView.onCaption} />
        </>
      )}
    </>
  );
}

/**
 * The File type select; choosing a kind turns the gallery into its file view.
 *
 * @param props the filters, their change and whether the file view is shown
 * @returns the select
 */
function KindSelect({
  filters,
  onFilterChange,
  inFiles,
}: Pick<SearchRowProps, 'filters' | 'onFilterChange'> & { inFiles: boolean }) {
  return (
    <select
      className={SELECT}
      aria-label="File type"
      title={inFiles ? FILE_VIEW_KIND_TITLE : 'Assets with a file of this type'}
      value={filters.fileKind}
      onChange={(event) =>
        onFilterChange({ fileKind: KINDS.find((option) => option.kind === event.target.value)?.kind ?? '' })
      }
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

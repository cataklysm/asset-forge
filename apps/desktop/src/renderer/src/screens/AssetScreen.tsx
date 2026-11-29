import { useEffect, useRef, useState } from 'react';
import type { AssetDetail, FileTarget } from '@assetforge/contracts';
import { enqueueTitle } from '../analysis';
import { ApiError, call, describeError } from '../api';
import { attempt } from '../attempt';
import { useAnalysisDialogs } from '../components/AnalysisDialogs';
import { AssetFilesTab } from '../components/AssetFilesTab';
import { AssetHeader, type AssetPatch } from '../components/AssetHeader';
import { IMPORT_BUSY, ProjectsPanel, RelationsPanel } from '../components/AssetPanels';
import { Breadcrumb } from '../components/Breadcrumb';
import { importFailures, ResultStrip, type BatchResult } from '../components/ResultStrip';
import { Spinner } from '../components/Spinner';
import { Tabs } from '../components/Tabs';
import { WorkflowSection } from '../components/WorkflowSection';
import { SiteImportDialog } from '../components/SiteImportDialog';
import { UrlImportDialog } from '../components/UrlImportDialog';
import { FileDropZone } from '../components/FileDropZone';
import { useLocalImport } from '../hooks/useLocalImport';
import { useImportRole } from '../import-preferences';
import { useLoad } from '../hooks/useLoad';
import { importTitle } from '../import-result';
import { useChanges } from '../jobs-context';
import {
  ASSET_SECTIONS_LABEL,
  ASSETS_BREADCRUMB_LINK,
  FILE_COUNT_FAILED_TITLE,
  FILE_COUNT_UNKNOWN,
  FILES_TAB_LABEL,
  PROJECTS_TAB_LABEL,
  RELATIONS_TAB_LABEL,
  WORKFLOW_TAB_LABEL,
} from '../labels';
import type { AssetTab } from '../list-state';
import { useTags } from '../tags-context';
import { ALERT } from '../ui';

// The asset screen: the header, the import, and the Files, Workflow, Projects and Relations tabs.

/** The props of the asset screen. */
interface Props {
  /** The shown asset's id. */
  id: string;
  /** The open tab; kept by the shell. */
  tab: AssetTab;
  /** Opens another tab. */
  onTabChange(tab: AssetTab): void;
  /** Back to the asset gallery. */
  onBack(): void;
  /** Called when the asset no longer exists (it is in the trash or gone), so the shell drops its selection. */
  onMissing?(): void;
  /** Opens another asset (a relation). */
  onOpenAsset(id: string): void;
  /** Called after this asset was merged into the target, so the shell drops its selection; else `onOpenAsset`. */
  onMerged?(targetId: string): void;
  /** Opens a project (an assignment). */
  onOpenProject(id: string): void;
  /** Opens the workspace duplicate review scoped to this asset. */
  onFindDuplicates?(asset: { id: string; name: string }): void;
  /** True while an import runs; the shell blocks navigation meanwhile. */
  onBusyChange(busy: boolean): void;
}

/** The Files tab count and how it is read. */
interface FileCount {
  /** The unfiltered number of the asset's files; null until read. */
  count: number | null;
  /** True while the last read of the count failed. */
  failed: boolean;
  /** Sets the count the Files tab reports, as read by the unfiltered list. */
  setCount(count: number | null): void;
}

/**
 * The Files tab count: the unfiltered total, read again whenever a token changes. A failed read
 * keeps the last count and marks it as failed until a later read succeeds.
 *
 * @param id the asset's id
 * @param reloadToken changes after the user's own changes to the files
 * @param countToken changes when a job added a file to the asset
 * @returns the count, whether its last read failed, and its setter
 */
function useFileCount(id: string, reloadToken: number, countToken: number): FileCount {
  const [count, setStoredCount] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let cancelled = false;
    call('files:list', { limit: 1, offset: 0, scope: { kind: 'asset', assetId: id } })
      .then((page) => {
        if (cancelled) return;
        setStoredCount(page.total);
        setFailed(false);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [id, reloadToken, countToken]);
  const setCount = (next: number | null) => {
    setStoredCount(next);
    if (next !== null) setFailed(false);
  };
  return { count, failed, setCount };
}

/**
 * The Files tab: its count, or after a failed read the last count (`?` without one) with a tooltip.
 *
 * @param fileCount the Files tab count
 * @returns the tab
 */
function filesTab(fileCount: FileCount) {
  if (!fileCount.failed) return { id: 'files' as const, label: FILES_TAB_LABEL, count: fileCount.count };
  return {
    id: 'files' as const,
    label: FILES_TAB_LABEL,
    count: fileCount.count ?? FILE_COUNT_UNKNOWN,
    countTitle: FILE_COUNT_FAILED_TITLE,
  };
}

/** An asset as read, with the number of mutations seen when the read started. */
interface AssetRead {
  /** The asset. */
  asset: AssetDetail;
  /** The mutation count when the read started. */
  mutations: number;
}

/**
 * Remembers an asset that answered not found and passes the failure on.
 *
 * @param caught the failure of the read
 * @param id the asset that was read
 * @param remember receives the id when the failure is `not_found`
 * @throws the failure
 */
function noteMissing(caught: unknown, id: string, remember: (id: string) => void): never {
  if (caught instanceof ApiError && caught.code === 'not_found') remember(id);
  throw caught;
}

/**
 * Reads the asset and notes how many mutations had answered when the read started.
 *
 * @param id the asset's id
 * @param mutations the screen's mutation count
 * @returns the asset with the count
 */
async function readAsset(id: string, mutations: { readonly current: number }): Promise<AssetRead> {
  const started = mutations.current;
  return { asset: await call('assets:get', { id }), mutations: started };
}

/**
 * One asset with its header, import and tabs.
 *
 * @param props the asset id, the open tab and the shell's callbacks
 * @returns the screen
 */
export function AssetScreen({
  id,
  tab,
  onTabChange,
  onBack,
  onMissing,
  onOpenAsset,
  onMerged,
  onOpenProject,
  onFindDuplicates,
  onBusyChange,
}: Props) {
  const [error, setError] = useState<string | null>(null);
  const [importRole, setImportRole] = useImportRole(id);
  const importTriggerRef = useRef<HTMLButtonElement>(null);
  // The target of the open URL import dialog: the role as chosen when the dialog opened.
  const [urlImportTarget, setUrlImportTarget] = useState<FileTarget | null>(null);
  // The website dialog captures the destination and an optional asset source URL together.
  const [siteImport, setSiteImport] = useState<{ target: FileTarget; url?: string } | null>(null);
  // The strip above the tabs: the result of an import or of an analysis start.
  const [result, setResult] = useState<BatchResult | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  // A file a job added to this asset (or a reset of the change feed) changes the Files tab count; the
  // tab's list follows the change feed itself.
  const [countToken, setCountToken] = useState(0);
  useChanges((changes) => {
    if (changes.reset || changes.added.some((place) => place.assetId === id)) setCountToken((token) => token + 1);
  });
  // A tag rename re-reads the asset (its tags) and reloads the Files tab.
  const { renameToken } = useTags();
  const analysis = useAnalysisDialogs({
    onStarted: (counts) => setResult({ title: enqueueTitle(counts), failures: [] }),
    onChanged: () => setReloadToken((token) => token + 1),
  });

  // Counts the mutations whose answer replaced the asset; a read started before the last of them is older.
  const mutations = useRef(0);
  // The id that answered not found: the asset is in the trash or gone, and the shell drops what names it.
  const [missingId, setMissingId] = useState<string | null>(null);
  const loaded = useLoad(
    () => readAsset(id, mutations).catch((caught: unknown) => noteMissing(caught, id, setMissingId)),
    [id, renameToken],
  );
  useEffect(() => {
    if (missingId === id) onMissing?.();
    // Reports once per asset that answered not found.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [missingId, id]);
  const types = useLoad(() => call('assetTypes:list', {}), []);
  const assignments = useLoad(() => call('assignments:listByAsset', { assetId: id }), [id]);
  const relations = useLoad(() => call('relations:list', { assetId: id }), [id]);
  // The asset returned by a mutation replaces the loaded one until the next load.
  const [asset, setAsset] = useState<AssetDetail | null>(null);
  useEffect(() => {
    if (loaded.data === null || loaded.data.mutations === mutations.current) setAsset(loaded.data?.asset ?? null);
  }, [loaded.data]);

  /**
   * Shows the asset a mutation answered; a read still under way no longer replaces it.
   *
   * @param next the asset as the mutation left it
   */
  function changeAsset(next: AssetDetail) {
    mutations.current += 1;
    setAsset(next);
  }

  // The Files tab count: the unfiltered total, refreshed after every change to the files.
  const fileCount = useFileCount(id, reloadToken, countToken);

  /** The user changed files: the Files tab and its count reload, and the asset is read again. */
  function filesChanged() {
    setReloadToken((token) => token + 1);
    loaded.reload();
  }

  // While the `files:import` call is pending: its progress, and the Files tab and its count fill
  // meanwhile (the asset itself is read again once the import has ended).
  const localImport = useLocalImport({
    target: { assetId: id, role: importRole },
    destinationName: asset?.name ?? '',
    onError: setError,
    onRefresh: filesChanged,
    onResult: (results, cancelled) =>
      setResult({ title: importTitle(results, { duplicates: false, cancelled }), failures: importFailures(results) }),
  });
  const importing = localImport.busy;
  const importProgress = localImport.progress;
  useEffect(() => {
    onBusyChange(importing);
    return () => onBusyChange(false);
  }, [importing, onBusyChange]);

  const saveAsset = (patch: AssetPatch) =>
    attempt(setError, async () => changeAsset(await call('assets:update', { id, patch })));

  /** Like `attempt`, but rejects after reporting, so that the source list keeps the typed text. */
  async function reported(action: () => Promise<unknown>, describe = describeError): Promise<void> {
    if (!(await attempt(setError, action, describe))) throw new Error('reported');
  }

  /**
   * Picks files, asks about archives, imports them into the asset with the chosen role and shows the result; one
   * import at a time.
   *
   * @returns settles when the import ended or was ignored
   */

  const breadcrumb = (
    <Breadcrumb
      listLabel={ASSETS_BREADCRUMB_LINK}
      current={asset?.name ?? null}
      onList={onBack}
      disabled={importing}
      title={importing ? IMPORT_BUSY : undefined}
      busy={loaded.loading || assignments.loading || relations.loading}
    />
  );

  if (asset === null) {
    return (
      <div className="flex min-h-0 flex-1 flex-col gap-4 p-6">
        {breadcrumb}
        {loaded.error !== null ? (
          <p role="alert" className={ALERT}>
            {loaded.error}
          </p>
        ) : (
          <Spinner size="large" />
        )}
      </div>
    );
  }

  const headerErrors = [error, loaded.error].filter((message): message is string => message !== null);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 p-6">
      {breadcrumb}
      <AssetHeader
        assetId={id}
        asset={asset}
        types={types.data}
        typesError={types.error}
        onRetryTypes={types.reload}
        onSave={saveAsset}
        onAssetChange={changeAsset}
        reported={reported}
        errors={headerErrors}
        fileCount={fileCount.count ?? 0}
        onGone={onMissing ?? onBack}
        onMerged={onMerged ?? onOpenAsset}
        onOpenAsset={onOpenAsset}
        importRole={importRole}
        importTriggerRef={importTriggerRef}
        onImportRoleChange={setImportRole}
        importing={importing}
        importProgress={importProgress}
        onImportFiles={() => void localImport.pick()}
        onUrlImport={() => setUrlImportTarget({ assetId: id, role: importRole })}
        onSiteImport={(url) => setSiteImport({ target: { assetId: id, role: importRole }, url })}
        analysisBlocked={analysis.blocked}
        onAnalyse={() => analysis.start({ kind: 'asset', assetId: id })}
        onCaption={() => analysis.captionStart({ kind: 'asset', assetId: id })}
        onFindDuplicates={onFindDuplicates ? () => onFindDuplicates({ id, name: asset.name }) : undefined}
      />

      {result !== null && (
        <ResultStrip title={result.title} failures={result.failures} onDismiss={() => setResult(null)} />
      )}

      <Tabs<AssetTab>
        label={ASSET_SECTIONS_LABEL}
        active={tab}
        onChange={onTabChange}
        tabs={[
          filesTab(fileCount),
          { id: 'workflow', label: WORKFLOW_TAB_LABEL },
          { id: 'projects', label: PROJECTS_TAB_LABEL, count: assignments.data?.length ?? null },
          { id: 'relations', label: RELATIONS_TAB_LABEL, count: relations.data?.length ?? null },
        ]}
      >
        {tab === 'files' && (
          <FileDropZone
            destinationName={asset.name}
            role={importRole}
            busy={importing}
            onFiles={(files) => void localImport.drop(files)}
          >
            <AssetFilesTab
              asset={asset}
              reloadToken={reloadToken + renameToken}
              onFilesChanged={filesChanged}
              onAssetChange={changeAsset}
              onCountChange={fileCount.setCount}
              importVersion={localImport.completed}
              onImport={() => importTriggerRef.current?.click()}
              importDisabled={importing}
            />
          </FileDropZone>
        )}
        {tab === 'workflow' && (
          <div className="pt-4">
            <WorkflowSection assetId={id} assetTypeId={asset.typeId} />
          </div>
        )}
        {tab === 'projects' && (
          <ProjectsPanel asset={asset} assignments={assignments} disabled={importing} onOpenProject={onOpenProject} />
        )}
        {tab === 'relations' && (
          <RelationsPanel assetId={id} relations={relations} disabled={importing} onOpenAsset={onOpenAsset} />
        )}
      </Tabs>
      {analysis.dialogs}
      {localImport.dialog}
      {urlImportTarget !== null && (
        <UrlImportDialog
          target={urlImportTarget}
          destinationName={asset.name}
          onClose={() => setUrlImportTarget(null)}
        />
      )}
      {siteImport !== null && (
        <SiteImportDialog
          target={siteImport.target}
          initialUrl={siteImport.url}
          destinationName={asset.name}
          onClose={() => setSiteImport(null)}
          onImported={() => loaded.reload()}
        />
      )}
    </div>
  );
}

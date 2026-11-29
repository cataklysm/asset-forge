# Project Trash and Asset Trash Follow-Ups Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Projects can be trashed, restored and purged; merge and asset purge show progress and can be cancelled;
the gallery has multi-select with `Delete`; the rename shows the same-name hint; a trashed asset can be opened
read-only; three known gaps are closed.

**Architecture:** `project.deleted_at` marks a trashed project and one live rule per layer hides it. An in-memory
tracker in the main process carries the progress of the one running merge or purge and is read by a channel that
does not wait for the queue. The renderer reuses the file selection rules (made generic) and the `FileBrowser`.

**Tech Stack:** TypeScript, Zod contracts, Drizzle on better-sqlite3, Electron IPC, React renderer, Vitest.

**Spec:** `docs/superpowers/specs/2026-11-29-project-trash-follow-ups-design.md` — read it first; its sections are
requirements of the tasks below and are not repeated here.

## Global Constraints

- `docs/code-style.md` is binding: doc comment with `@param`/`@returns` on every function, about 40 lines per
  function, about 300 code lines per file, names written out, `index.ts` only re-exports.
- `pnpm lint` ends with 0 errors and at most 793 warnings, `pnpm format:check` is clean, `pnpm typecheck` and
  `pnpm test` pass.
- Repository text is English. No explanatory UI text (tooltips only); labels in
  `apps/desktop/src/renderer/src/labels/`, buttons from `ui.ts`, no colour literals.
- Error messages are fixed strings without paths, names or causes. Fixed texts of this plan:
  `The project is in the trash`, `The project is not in the trash`.
- `core` and `contracts` never import Electron or a database. Every new channel is added to `KNOWN_CHANNELS`
  (`apps/desktop/src/preload/channels.ts`).
- Migration number `0024` (the next free one if taken); `docs/migrations.md` applies; `DERIVED_DATA_VERSION`
  stays 3. Query plan tests keep their current plans for the gallery page and the file lists.
- Existing channel names, request fields and stored names never change; new response fields are additions.
- Work only in the assigned worktree under `.claude/worktrees/`; never in the main checkout; never `git stash`.
  Commit and push after every task. No attribution lines in commit messages.
- Tests of `packages/persistence` and `apps/desktop` run with
  `pnpm --filter @assetforge/<package> test <file>` (no `--`).

## Review Focus

1. A cancel flag left over from a finished or failed operation, or a cancel that arrives after the last file or
   between the two passes: the next operation starts uncancelled, and a late cancel answers `cancelled: false`
   with the operation completed (tests in Task 3).
2. Two assets that are both members of the same trashed project are merged, then the project is restored: the
   target is a member once, with its own project data, and no constraint fails (test in Task 2).
3. The renderer holds a stale project id (details open, gallery project filter, member page) of a project that
   was trashed or purged: it leaves without an error state (test in Task 4).
4. A gallery selection that contains an asset already trashed elsewhere, and Ctrl+A with a failed page:
   `assets:trashMany` reports that item, the others are trashed, and a partial result is never selected (tests in
   Tasks 3 and 5).
5. The scope `trashedAsset` with the id of a live asset, an unknown id, or as an analysis or caption target:
   nothing is listed and nothing is enqueued (test in Task 3).

## Task order

Task 1 runs first in the feature worktree. Tasks 2–5 are lanes that run in parallel, each in its own worktree
branched from the feature branch after Task 1; the controller merges them. Task 6 runs last.

| Lane | Owns (other lanes do not edit these) |
| --- | --- |
| Task 2 | project files in `packages/persistence` and `packages/core`, `project-trash-handlers.ts`, `trash:summary`/`trash:empty` |
| Task 3 | asset trash, merge, purge, file list and job files in `packages/persistence` and `packages/core`, `asset-trash-handlers.ts` |
| Task 4 | `TrashScreen`, `TrashedAssets`, new trash components, `ProjectsScreen` and its parts, the read-only rule in file components |
| Task 5 | `AssetsScreen`, `AssetGrid`, `AssetTable`, `AssetSelection`, `AssetHeader`, `MergeAssetDialog`, `SameNameHint`, `CommitInput`, `WorkspaceShell` test |

---

### Task 1: Contracts, ports, migration and shared renderer pieces

Everything later lanes share. After this task the tree compiles, all tests pass, and every new channel answers
(new behaviour may be a refusal or the old behaviour, as stated).

**Files:**
- Modify: `packages/contracts/src/library.ts`, `ipc-projects.ts`, `ipc-trash.ts`, `ipc-assets.ts`, `files.ts`,
  `asset-trash.ts`; create `packages/contracts/src/project-trash.ts`, `asset-operation.ts`
- Modify: `packages/core/src/ports/project-repositories.ts`; core fakes of that port
- Modify: `packages/persistence/src/schema/projects.ts`; create `migrations/0024_project_trash.sql` (+ meta)
- Modify: `apps/desktop/src/preload/channels.ts`, main handler registration
- Renderer: `selection.ts`, create `hooks/useAssetOperation.ts`, `components/CountProgressView.tsx`,
  `read-only-file.ts`, `labels/project-trash.ts`

**Interfaces (Produces):**

Contracts:
- `Project.deletedAt: string | null` (`ProjectSchema`).
- `TrashedProjectSchema = { id, name, status: ProjectStatus, deletedAt: iso datetime, assetCount: Count }`,
  `TrashedProjectListSchema = { items, total }`.
- Channels: `projects:trash { projectId }` → `null`; `projects:restore { projectId }` → `Project`;
  `projects:purge { projectId }` → `null`; `projects:listTrashed` `PageRequest` → `TrashedProjectList`.
- `TrashSummarySchema` gains `projectCount: Count`.
- `AssetMergeResultSchema` and `AssetPurgeResultSchema` gain `cancelled: boolean`.
- `AssetOperationProgressSchema = { kind: 'merge' | 'purge', assetId: Id, done: Count, total: Count,
  cancelling: boolean }`; channels `assets:operationProgress` `{}` → nullable progress,
  `assets:cancelOperation` `{}` → `{ cancelling: boolean }`.
- `AssetIdsSchema` (1–1000 distinct ids), `AssetBatchResultSchema = { items: { assetId, error: IpcError | null }[] }`;
  channel `assets:trashMany { assetIds }` → `AssetBatchResult`.
- `assets:findByName` request gains `excludeId: Id` optional.
- `FileScopeSchema` gains `{ kind: 'trashedAsset', assetId }`; `refineFileListFilter` refuses it with the
  `asset` filter like every scope but `all`.

Ports (`ProjectRepository`): `trash(id, deletedAt): Promise<boolean>`, `restore(id, updatedAt): Promise<Project | null>`,
`purge(id): Promise<'purged' | 'missing' | 'not_trashed'>`, `listTrashed(page: Page): Promise<TrashedProjectList>`,
`listTrashedIds(): Promise<string[]>`, `countTrashed(): Promise<number>`. `AssetRepository.findByName` gains an
optional `excludeId` parameter.

Persistence: column `project.deleted_at` (nullable text), index `project_deleted_at_idx`; the migration is the
`ADD` and the `CREATE INDEX` only (cut by hand if `db:generate` wants more); the six repository methods are
implemented in Task 2 and throw `not implemented` here; `findByName` ignores `excludeId` here; the scope
`trashedAsset` lists nothing here.

Main: the four `projects:*` channels, `assets:trashMany`, `assets:operationProgress` (answers `null`) and
`assets:cancelOperation` (answers `{ cancelling: false }`) are registered; the unimplemented ones answer
`invalid_operation` through the throwing port. `trash:summary` answers `projectCount: 0`; merge and purge answer
`cancelled: false`.

Renderer:
- `selection.ts`: `Selection<T extends { id: string }> { selected: ReadonlyMap<string, T>; anchor: number | null }`,
  all functions generic; `FileSelection = Selection<FileRecord>` and `NO_SELECTION` keep working unchanged for
  every caller; `eligibleFiles`/`sharedTags` stay file-typed.
- `useAssetOperation(active: boolean): { progress: AssetOperationProgress | null; cancel(): void; cancelRequested: boolean }`
  — poll `assets:operationProgress` every 500 ms through `startPolling` while `active`, a failed poll keeps the
  last value, cancel calls `assets:cancelOperation` and reverts when the answer is `cancelling: false` or fails.
- `CountProgressView({ done, total, cancelling, onCancel })`: the count text, the progressbar and `Cancel` of
  `ImportProgressView`, which now renders it (its look and tests unchanged).
- `isReadOnlyFile(file: FileRecord): boolean` = `file.deletedAt !== null || file.assetTrashed`.
- `labels/project-trash.ts`: `DELETE_PROJECT_TITLE = 'Move to the trash'`, `TRASH_PROJECTS_TAB_LABEL = 'Projects'`,
  `TRASH_PROJECTS_EMPTY_TEXT`, column labels, `RESTORE_PROJECT_TITLE`, `PURGE_PROJECT_TITLE`,
  `purgeProjectTitle(name)`, `CANCELLED_LINE = 'Cancelled'`, `mergeCancelledLine(moved)`; `emptyTrashTitle` in
  `labels/asset-trash.ts` takes a third count `projects`.

- [ ] **Step 1:** Contract tests: every new schema accepts and refuses as stated (ids distinct, 1–1000; the
  scope with the `asset` filter is `invalid_request`; `KNOWN_CHANNELS` equals the contract).
- [ ] **Step 2:** Schema column, migration `0024`, migration test (existing projects read `deletedAt: null`).
- [ ] **Step 3:** Ports, fakes, throwing stubs, handler registration, result fields at their producers.
- [ ] **Step 4:** Renderer pieces with tests: generic selection (the existing selection tests pass unchanged, one
  test with a non-file item), `useAssetOperation` (poll, failed poll keeps value, cancel revert),
  `CountProgressView`, `isReadOnlyFile`.
- [ ] **Step 5:** `pnpm typecheck`, `pnpm test`, `pnpm lint`, `pnpm format:check`; commit and push.

---

### Task 2: Project trash backend

**Files:**
- Create: `packages/persistence/src/project-live.ts`, `project-trash-repository.ts`;
  `packages/core/src/require-project.ts`, `project-trash.ts`;
  `apps/desktop/src/main/project-trash-handlers.ts`
- Modify: `packages/persistence/src/project-repository.ts`, `project-list.ts`, `project-asset-repository.ts`,
  `asset-filters.ts`, `asset-summaries.ts`; `packages/core/src/projects.ts`, `assignments.ts`; the trash
  summary and empty use cases and their handlers

**Interfaces (Produces):**
- `projectIsLive(deletedAt?: SQL): SQL`, `projectIdIsLive(projectId: SQL): SQL` (shape of `asset-live.ts`).
- `TRASHED_PROJECT_MESSAGE = 'The project is in the trash'`; `requireProject(session, projectId): Promise<Project>`
  (unknown `not_found`, trashed `invalid_operation`), `requireStoredProject(session, projectId)`.
- `trashProject(session, projectId): Promise<void>`, `restoreProject(session, projectId): Promise<Project>`,
  `purgeProject(session, projectId): Promise<void>`, `listTrashedProjects(session, page)`,
  `trashedProjectCount(session)`.
- `createProjectTrashHandlers(manager)` for the four channels, all through `manager.exclusive`.

- [ ] **Step 1:** Persistence tests, then the repository: trash sets the mark once (second call `false`);
  restore returns the row with every assignment field unchanged; purge deletes project and assignments in one
  transaction and answers `not_trashed` for a live project; `listTrashed` newest first then id, `assetCount`
  without trashed assets.
- [ ] **Step 2:** Persistence tests, then the readers: `projects:list` (page and total), `listByAsset`,
  `projectCount` of the asset summary, and the `projectId` filter of the asset list and the file asset filter
  leave a trashed project out; `listByProject` still answers for the repository. Query plan tests unchanged.
- [ ] **Step 3:** Review Focus 2 as a persistence test: both assets members of a trashed project, merge, restore.
- [ ] **Step 4:** Core tests, then the use cases: every refusal of the spec section "Where a trashed project
  appears" and "Channels" with its code and fixed message; `getProject` answers `not_found` for a trashed project.
- [ ] **Step 5:** `trash:summary.projectCount`; `trash:empty` purges projects after files and assets and counts
  them; a project purge that throws counts one `failed` and the rest are still tried.
- [ ] **Step 6:** Handlers and an IPC-level test per channel. Checks, commit, push.

---

### Task 3: Asset operation progress, batch trash, trashed-asset scope and the gaps

**Files:**
- Create: `packages/core/src/asset-operation.ts`
- Modify: `packages/core/src/asset-merge.ts`, `asset-purge.ts`, `asset-trash.ts`;
  `packages/persistence/src/asset-merge.ts`, `asset-trash-repository.ts`, `file-list.ts`;
  `apps/desktop/src/main/asset-trash-handlers.ts`

**Interfaces (Produces):**
- `interface AssetOperationHooks { onTotal(count: number): void; onFileDone(): void; isCancelled(): boolean }`.
- `createAssetOperationTracker(): AssetOperationTracker` with `begin(kind, assetId): AssetOperationHooks`,
  `current(): AssetOperationProgress | null` (a copy), `cancel(): boolean`, `end(): void`.
- `mergeAssets(session, request, onFailure?, hooks?)` → `AssetMergeResult` with `cancelled`;
  `purgeTrashedAsset(session, control, assetId, onFailure?, hooks?)` and `purgeAsset(...)` with `cancelled`.
- `trashAssets(session, control, assetIds): Promise<AssetBatchItem[]>` (sequential, per item caught, each item as
  `trashAsset`).

- [ ] **Step 1:** Core tests, then tracker and hooks: total grows per pass, a failed file counts as done, cancel
  before file k leaves k−1 files handled, the merge transaction is not run and the source stays; a cancelled
  purge leaves the asset trashed with its remaining files; Review Focus 1 (leftover flag, late cancel, cancel
  between passes).
- [ ] **Step 2:** Handlers: one tracker per `createAssetTrashHandlers`, `begin`/`end` (in `finally`) inside the
  exclusive run of `assets:merge` and `assets:purge`; `assets:operationProgress` and `assets:cancelOperation`
  answer without the queue and `null`/`false` without a workspace; `trash:empty` passes no hooks. Test: the
  progress channel answers while the merge holds the queue.
- [ ] **Step 3:** `assets:trashMany` in one exclusive run inside `touchingJobs`; test with a trashed and an
  unknown id among live ones (Review Focus 4, backend half).
- [ ] **Step 4:** `findByName` with `excludeId` (persistence test: the excluded asset is never a match and does
  not use up the limit of 5).
- [ ] **Step 5:** Scope `trashedAsset` in `scopeMatches`: `file.asset_id = id`, `file.deleted_at` null and the
  asset trashed; tests for Review Focus 5 and that the page order and total match the other scopes; query plan
  test for the new scope.
- [ ] **Step 6:** `TrashedAsset.fileCount` counts rows with status `complete` and `deleted_at` null (test with a
  failed, a pending and a file-trashed row).
- [ ] **Step 7:** `retargetDownloads`: statuses `queued`, `retry_wait`, `failed`, `cancelled`; `updated_at` only
  for the first two; test that a retried failed download of the source places its file in the target, and that
  `running` and `succeeded` rows are untouched.
- [ ] **Step 8:** Checks, commit, push.

---

### Task 4: Renderer — projects in the trash, trashed asset view, purge progress

**Files:**
- Create: `components/TrashedProjects.tsx`, `components/TrashedAssetView.tsx`
- Modify: `screens/TrashScreen.tsx`, `components/TrashedAssets.tsx`, `trash-context.tsx`, `AppShell.tsx`,
  `WorkspaceShell.tsx` (trash counts only), `screens/ProjectsScreen.tsx` and its details component,
  `file-actions.ts`, `FileDetailDialog.tsx`, `FileDetailsPanel.tsx` and the other places that decide about
  editing from `deletedAt`

**Interfaces (Consumes):** channels and labels of Task 1; `useAssetOperation`, `CountProgressView`,
`isReadOnlyFile`.

- [ ] **Step 1:** Tests, then `Delete` in the project details: calls `projects:trash`, clears the selection,
  reloads the list and the trash summary, disabled during an import, the leave guard is asked first when the
  details have unsaved changes; Review Focus 3 (a `not_found` or trashed answer for the open project leaves the
  details without an error state).
- [ ] **Step 2:** Tests, then the `Projects` tab: paged list, `Restore`, `Delete permanently` through
  `ConfirmDialog`, counts on the three tabs, `Empty trash` title with three counts, navigation count = sum.
- [ ] **Step 3:** Tests, then purge progress: while `assets:purge` of a row runs the confirmation stays open and
  shows `CountProgressView`; `cancelled: true` shows `CANCELLED_LINE` on the row; other lines unchanged.
- [ ] **Step 4:** Tests, then `TrashedAssetView`: opened from the name link, Enter or double click; breadcrumb
  back; `Restore` and `Delete permanently` return to the tab; `FileBrowser` over `{ kind: 'trashedAsset' }`.
- [ ] **Step 5:** Tests, then the read-only rule: replace the editing decisions on `deletedAt` by
  `isReadOnlyFile`; a file that is only `assetTrashed` has `Details` as its only menu entry, no
  `Restore`/`Delete permanently`, no reaction to `Delete`, and the detail dialog shows no editing control
  (role, tags, caption save, generate, analyse, open externally). Files of the file trash behave as before.
- [ ] **Step 6:** Checks, commit, push.

---

### Task 5: Renderer — gallery multi-select, rename hint, merge progress, shell test

**Files:**
- Modify: `screens/AssetsScreen.tsx`, `components/AssetGrid.tsx`, `AssetTable.tsx`, `AssetSelection.tsx`,
  `list-state.ts`, `hooks/useShellState.ts`, `components/AssetHeader.tsx`, `CommitInput.tsx`,
  `SameNameHint.tsx`, `MergeAssetDialog.tsx`; `apps/desktop/test/renderer/shell.test.tsx`

**Interfaces (Consumes):** generic `Selection`, `assets:trashMany`, `useAssetOperation`, `CountProgressView`,
labels of Task 1. **Produces:** `AssetListState.selection: Selection<AssetSummary>`;
`CommitInput` prop `onDraft?(text: string): void`; `SameNameHint` prop `excludeId?: string`.

- [ ] **Step 1:** Tests, then selection in grid and table: click, Ctrl/Meta+click, Shift+click, Space, Ctrl+A
  (loads through 1000, asks failed pages again, never selects a partial result), Escape, anchor dropped on a
  filter change, selection kept across navigation and refreshed against loaded records; open on double click
  and Enter unchanged.
- [ ] **Step 2:** Tests, then the bar: one selected shows the Selection column as today, more than one a
  `SelectionBar` with `Delete`; `Delete` and the `Delete` key call `assets:trashMany` (the focused asset when
  nothing else is selected), drop the trashed ones from the selection, reload list and trash summary, list
  failures in the shared result strip; nothing with Shift, on repeat, in a text field or during an import;
  Review Focus 4 (renderer half).
- [ ] **Step 3:** Tests, then the rename hint: typing a name another live asset has shows the hint under the
  Name field (`excludeId` = this asset), none for the stored name, `Open` opens the other asset, commit is never
  blocked.
- [ ] **Step 4:** Tests, then merge progress: the dialog shows `CountProgressView` while `assets:merge` runs and
  cannot be closed meanwhile; `cancelled: true` shows `mergeCancelledLine(moved)` and stays on the source.
- [ ] **Step 5:** Shell test: mount `WorkspaceShell`, select an asset in the gallery, open it, merge it; the
  target asset screen is shown and `assetList.selectedId` no longer names the source.
- [ ] **Step 6:** Checks, commit, push.

---

### Task 6: Documentation

- [ ] **Step 1:** `ReadMe.md`: projects can be trashed, the trash covers three kinds, progress and cancel of
  merge and purge, the gallery selection; keep section 18 untouched unless a decision there is now settled.
- [ ] **Step 2:** `docs/backlog.md`: remove the closed bullets under "Asset trash and merge"; add a section
  "Project trash and follow-ups" with what does not exist (spec non-goals), gaps found while building, and the
  three manual checks of the spec.
- [ ] **Step 3:** Write the "Project state" paragraph for the gitignored `CLAUDE.md` into the task report (the
  controller places it); it names files, channels, ports and what does not exist, in the style of the existing
  paragraphs.
- [ ] **Step 4:** Checks, commit, push.

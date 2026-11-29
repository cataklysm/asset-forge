# Asset Trash, Asset Merge and Same-Name Hint Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Assets can be trashed, restored completely, purged and merged, and the New asset dialog hints at an
existing name.

**Architecture:** `asset.deleted_at` marks a trashed asset; nothing else moves. One "live" rule per layer (SQL
conditions in persistence, `requireAsset`/`requireLiveFile` in core) hides a trashed asset and its files everywhere.
Purge reuses the file trash; merge reuses `relocateFile` and ends with one uniting transaction.

**Tech Stack:** TypeScript, Zod contracts, Drizzle on better-sqlite3, Electron IPC, React renderer, Vitest.

**Spec:** `docs/superpowers/specs/2026-11-29-asset-trash-merge-design.md` — read it first; its tables ("Where the
rule must hold", the merge table) are requirements of the tasks below and are not repeated here.

## Global Constraints

- `docs/code-style.md` is binding: doc comment with `@param`/`@returns` on every function, about 40 lines per
  function, about 300 code lines per file, names written out, `index.ts` only re-exports.
- `pnpm lint` ends with 0 errors, `pnpm format:check` is clean, `pnpm typecheck` and `pnpm test` pass.
- Repository text is English. No explanatory UI text; labels in `apps/desktop/src/renderer/src/labels/`, buttons
  from `ui.ts`, no colour literals.
- Error messages are fixed strings without paths, names or causes. Fixed texts of this plan:
  `The asset is in the trash`, `The asset is not in the trash`, `An asset cannot be merged into itself`,
  `An asset with this name already exists`.
- `core` and `contracts` never import Electron or a database. Every new channel is added to `KNOWN_CHANNELS`
  (`apps/desktop/src/preload/channels.ts`).
- Migration number `0023` (the next free one if taken); `docs/migrations.md` applies; `DERIVED_DATA_VERSION` stays 3.
- Query plan tests (`packages/persistence/test/query-plans.test.ts`) keep their current plans for the gallery page
  and the file lists.
- Work in this worktree or lane worktrees under `.claude/worktrees/`; never in the main checkout. Commit and push
  after every task.

## Review Focus

1. A tag is renamed or merged while its only carrier is a trashed asset; after the restore the asset shows the new
   tag and is found by it (test in Task 3).
2. A merge where source and target are related to each other and are members of the same project: no self relation,
   no constraint failure, the target's project data survives (test in Task 3).
3. A purge or a merge while the storage is unreachable: refused or counted as `failed`, the asset stays trashed
   respectively the source stays live, counts unchanged (tests in Task 4).
4. The renderer holds a stale id (asset screen open, gallery selection, project member page) of an asset that was
   trashed, purged or merged: it leaves the screen without an error state that needs a restart (test in Task 5).
5. An asset whose files were partly trashed on their own before: trash, restore and purge of the asset work, the
   single files stay entries of the file trash and restore to the inbox while the asset is trashed (tests in Task 4).

## File Structure

| File | Responsibility |
| --- | --- |
| `packages/contracts/src/asset-trash.ts` (new) | schemas and types of the trash listing, purge, merge and name lookup results |
| `packages/contracts/src/ipc-assets.ts`, `ipc-trash.ts`, `library.ts`, `files.ts` | new channels; `Asset.deletedAt`; `FileRecord.assetTrashed`; `TrashSummary.assetCount` |
| `packages/core/src/ports/asset-repositories.ts`, `job-repository.ts`, `file-repositories.ts` | new port methods |
| `packages/persistence/src/schema/assets.ts`, `migrations/0023_asset_trash.sql` | the column and its index |
| `packages/persistence/src/asset-live.ts` (new) | the SQL conditions "asset is live" and "file's asset is not trashed" |
| `packages/persistence/src/asset-trash-repository.ts` (new) | trash, restore, purge, trash listing, name lookup |
| `packages/persistence/src/asset-merge.ts` (new) | the uniting transaction of a merge |
| `packages/core/src/asset-trash.ts` (new) | use cases trash, restore, purge, listing, counts |
| `packages/core/src/asset-merge.ts` (new) | use case merge |
| `packages/core/src/require-asset.ts`, `file-trash.ts`, `asset-files.ts`, `generation-handler.ts`, `download-handler.ts` | the core side of the live rule and the two permitted placements |
| `apps/desktop/src/main/asset-trash-handlers.ts` (new) | the new channels |
| `apps/desktop/src/renderer/src/components/MergeAssetDialog.tsx`, `AssetActions.tsx`, `TrashedAssets.tsx`, `SameNameHint.tsx` (new) | renderer pieces |

---

### Task 1: Contract step (sequential, before the lanes)

**Files:**
- Create: `packages/contracts/src/asset-trash.ts`, `packages/persistence/migrations/0023_asset_trash.sql`,
  `packages/persistence/test/migration-0023.test.ts`
- Modify: `packages/contracts/src/library.ts`, `files.ts`, `ipc-assets.ts`, `ipc-trash.ts`, `index.ts`;
  `packages/core/src/ports/asset-repositories.ts`, `job-repository.ts`, `file-repositories.ts`;
  `packages/persistence/src/schema/assets.ts` and the row mappers of asset and file records;
  `apps/desktop/src/preload/channels.ts`; every fake repository in the tests that implements the changed ports

**Interfaces — Produces:**

```ts
// contracts
Asset.deletedAt: string | null                 // AssetSchema
FileRecord.assetTrashed: boolean               // true while the file's asset is trashed
TrashSummary: { count: number; assetCount: number }
TrashedAssetSchema = { id, name, typeId, deletedAt: string, fileCount: number, coverFileId: string | null }
TrashedAssetListSchema = { items: TrashedAsset[], total: number }
AssetPurgeResultSchema = { purged: boolean, failed: number }
AssetMergeResultSchema = { merged: boolean, moved: number, failed: number }
AssetNameMatchesSchema = { matches: { id: string, name: string }[] }   // at most 5

// channels (all need an open workspace)
'assets:trash'       { assetId } -> null
'assets:restore'     { assetId } -> Asset
'assets:purge'       { assetId } -> AssetPurgeResult
'assets:listTrashed' PageRequest -> TrashedAssetList
'assets:merge'       { sourceId, targetId } -> AssetMergeResult
'assets:findByName'  { name: string (max 200) } -> AssetNameMatches

// core ports
AssetRepository.trash(id: string, deletedAt: string): Promise<boolean>          // false: unknown or already trashed
AssetRepository.restore(id: string, updatedAt: string): Promise<Asset | null>   // null: unknown or not trashed
AssetRepository.purge(id: string): Promise<'purged' | 'missing' | 'not_trashed' | 'has_files' | 'open_move'>
AssetRepository.listTrashed(page: { offset: number; limit: number }): Promise<TrashedAssetList>
AssetRepository.listTrashedIds(): Promise<string[]>
AssetRepository.countTrashed(): Promise<number>
AssetRepository.findByName(name: string, limit: number): Promise<{ id: string; name: string }[]>
AssetRepository.merge(input: { sourceId: string; targetId: string; now: string }):
  Promise<'merged' | 'missing' | 'has_files' | 'open_move'>
FileRepository.listIdsOfAsset(assetId: string): Promise<string[]>              // every attached row, any status
JobRepository.waitingDownloadsOfAsset(assetId: string): Promise<Job[]>         // queued and retry_wait file.download
```

- [ ] **Step 1:** Write `migration-0023.test.ts` after the pattern of `migration-0022.test.ts`: a database at `0022`
  with one asset migrates; the asset has `deleted_at` null; the index `asset_deleted_at_idx` exists.
- [ ] **Step 2:** Run `pnpm --filter @assetforge/persistence test migration-0023` — FAIL (no migration).
- [ ] **Step 3:** Add `deletedAt: text('deleted_at')` and `index('asset_deleted_at_idx').on(table.deletedAt)` to the
  schema, generate with `pnpm --filter @assetforge/persistence db:generate`, cut the SQL down by hand to the one
  `ALTER TABLE … ADD` and the `CREATE INDEX` if it wants more, name it `0023_asset_trash.sql`.
- [ ] **Step 4:** Add the contracts and port methods above. In persistence the new repository methods throw
  `new Error('not implemented')` for now; `deletedAt` is mapped from the row; `assetTrashed` is filled in
  `toRecords` of `packages/persistence/src/file-records.ts` from the lookup that already resolves `assetName`.
- [ ] **Step 5:** Run `pnpm typecheck`, `pnpm test`, `pnpm lint` — all pass (fakes updated).
- [ ] **Step 6:** Commit `feat: contracts and schema for the asset trash and merge`, push.

### Task 2: Persistence — the live rule in every reader (lane A)

**Files:**
- Create: `packages/persistence/src/asset-live.ts`, `packages/persistence/test/asset-trash-readers.test.ts`
- Modify: `file-list.ts`, `asset-repository.ts`, `asset-filters.ts`, `asset-search.ts`, `asset-summaries.ts`,
  `search-index.ts`, `derived-data.ts`, `tag-repository.ts`, `list-tags.ts`, `project-list.ts`,
  `project-asset-repository.ts`, `asset-relation-repository.ts`, `analysis-target-reader.ts`,
  `caption-target-reader.ts`, `file-repository.ts`, `file-origin-repository.ts`, `job-repository.ts` (all in
  `packages/persistence/src`); `packages/persistence/test/query-plans.test.ts`

**Interfaces — Produces:**

```ts
// asset-live.ts
export const assetIsLive: (assetTable?) => SQL            // asset.deleted_at is null
export const fileAssetNotTrashed: () => SQL               // the outer file row has no asset or a live one
// file-list.ts: live() now also carries fileAssetNotTrashed(); scope 'asset' gets live()
```

- [ ] **Step 1:** Write `asset-trash-readers.test.ts`. Fixture: asset `T` (trashed by setting `deleted_at` directly)
  with two complete image files (one carrying file tag `ft`), asset tag `at`, a source, a member of project `P`, a
  relation to the live asset `L`; `L` has one file and is in `P`. One test per row of the spec table "Where the rule
  must hold" that names a reader, each asserting the listed behaviour, among them:
  - `assets.list` (plain, with `query` matching `T`'s name, with `fileKind: 'image'`) returns only `L`;
  - `files.list` scopes `all`, `inbox`, `{ kind: 'asset', assetId: T }`, with `asset: {}` and with `ids` of `T`'s
    files return none of `T`'s files; scope `trash` does not list them either;
  - `tags.suggest('a')` and `suggest('f')` return neither tag; `tags.usage('at')` counts 0 assets, `usage('ft')` 0
    files;
  - project `P`: `assetCount` 1, member list only `L`; the project tag filter with `at` does not match `P`;
  - relations of `L` are empty; `project_asset` and `asset_relation` rows of `T` still exist;
  - `findCompleteBySha256` of a `T` file answers null; the analysis and caption target readers return no file of `T`
    for `fileFilter`, `assetFilter` and `files` targets;
  - `reindexAsset(T)` writes no `asset_search` row; `rebuildSearchIndex` leaves `T` without a row;
  - `assets.get(T)` returns the row with `deletedAt` set; `files.get` of a `T` file has `assetTrashed: true`;
  - `jobs.waitingDownloadsOfAsset(T)` returns a queued and a `retry_wait` download with `target.assetId = T`
    (payload v1 and v2) and not a running one or one of another asset.
- [ ] **Step 2:** Run `pnpm --filter @assetforge/persistence test asset-trash-readers` — FAIL.
- [ ] **Step 3:** Implement `asset-live.ts` and apply it in the listed files. `fileAssetNotTrashed` must not change
  the plans pinned in `query-plans.test.ts`; prefer
  `(file.asset_id is null or file.asset_id not in (select id from asset where deleted_at is not null))`, which reads
  the small index once. `waitingDownloadsOfAsset` uses `json_extract(payload, '$.target.assetId')`.
- [ ] **Step 4:** Add to `query-plans.test.ts`: the gallery page and the file lists of scopes `all` and `asset` keep
  their current plan lines with the new conditions.
- [ ] **Step 5:** Run `pnpm --filter @assetforge/persistence test` — PASS.
- [ ] **Step 6:** Commit `feat: hide trashed assets and their files from every reader`, push.

### Task 3: Persistence — trash, restore, purge, listing, name lookup, merge (lane B)

**Files:**
- Create: `packages/persistence/src/asset-trash-repository.ts`, `packages/persistence/src/asset-merge.ts`,
  `packages/persistence/test/asset-trash-repository.test.ts`, `packages/persistence/test/asset-merge.test.ts`
- Modify: `packages/persistence/src/asset-repository.ts` (wires the new functions into `database.assets`),
  `file-repository.ts` (`listIdsOfAsset`)

**Interfaces — Consumes:** the ports of Task 1. `mergeLinks` of `tag-rename.ts` is the pattern for uniting tag links;
`dropUnusedTags` (`tag-links.ts`) and `reindexAsset` (`search-index.ts`) are used as they are.

- [ ] **Step 1:** Write `asset-trash-repository.test.ts`:
  - `trash` sets `deleted_at`, deletes the `asset_search` and `asset_search_map` rows in the same call, answers
    `false` for an unknown or already trashed asset and changes nothing then;
  - `restore` clears `deleted_at`, sets `updated_at`, writes the search row (the asset is found by name again),
    answers null for a live or unknown asset;
  - `purge` answers `not_trashed` for a live asset, `has_files` while a file row has `asset_id` of it, `open_move`
    while a `file_move` row targets it, and otherwise `purged`: the asset row, its tag links, sources, relations in
    both directions, project assignments, workflow and steps are gone, a tag only it carried has no row any more, a
    trashed file that remembered it has `trashed_asset_id` null;
  - `listTrashed` orders newest deletion first, pages, and carries `fileCount` and the effective `coverFileId`;
    `countTrashed` and `listTrashedIds` agree with it;
  - `findByName(' Rock ', 5)` finds `rock` and `ROCK`, not `rocks`, not a trashed `Rock`, at most 5, ordered by name
    then id;
  - Review Focus 1: a tag carried only by a trashed asset is renamed through `tags.rename`; after `restore` the
    asset detail shows the new name and `assets.list({ query: <new name> })` finds it.
- [ ] **Step 2:** Write `asset-merge.test.ts`, one test per row of the spec's merge table, plus:
  - `has_files` while the source still has an attached file, nothing changed;
  - `missing` when either asset is unknown or trashed;
  - Review Focus 2: source and target related to each other (both directions, two kinds) and both in project `P`
    with different notes — after the merge no relation row names the source, none points from the target to itself,
    the target's `project_asset` row is unchanged, and the source row is gone;
  - a relation `S → X` where `T → X` of the same kind exists yields one row;
  - a queued download with `target.assetId = S` has `target.assetId = T` afterwards (v1 and v2 payload), a running
    one is untouched;
  - the target is found by a tag that only the source carried; the source has no search rows.
- [ ] **Step 3:** Run both test files — FAIL (`not implemented`).
- [ ] **Step 4:** Implement. Every method is one transaction. `purge` and `merge` delete the FTS row and the map row
  together. `findByName` compares with `lower(trim(name))` on `asset_name_lower_id_idx`.
- [ ] **Step 5:** Run `pnpm --filter @assetforge/persistence test` — PASS.
- [ ] **Step 6:** Commit `feat: asset trash and merge transactions`, push.

### Task 4: Core and main — use cases, job handling, channels (lane C)

**Files:**
- Create: `packages/core/src/asset-trash.ts`, `packages/core/src/asset-merge.ts`,
  `apps/desktop/src/main/asset-trash-handlers.ts`, `packages/core/test/asset-trash.test.ts`,
  `packages/core/test/asset-merge.test.ts`, `apps/desktop/test/asset-trash-ipc.test.ts`
- Modify: `packages/core/src/require-asset.ts`, `file-trash.ts`, `asset-files.ts`, `assets.ts`, `analysis.ts`,
  `generation-handler.ts`, `download-handler.ts`, `jobs.ts`, `index.ts`; `apps/desktop/src/main/file-handlers.ts`
  (`trash:summary`, `trash:empty`), the handler registration

**Interfaces — Produces:**

```ts
// require-asset.ts
export const TRASHED_ASSET_MESSAGE = 'The asset is in the trash';
requireAsset(session, assetId): Promise<Asset>            // now also InvalidOperationError for a trashed asset
requireStoredAsset(session, assetId): Promise<Asset>      // exists, trashed or not
// file-trash.ts
requireLiveFile(file): void                               // also refuses file.assetTrashed (TRASHED_ASSET_MESSAGE)
purgeAttachedFile(session, control, fileId): Promise<void> // trash move then purge, for the asset purge only
// asset-files.ts
relocateFile(session, fileId, target, options?: { intoTrashedAsset?: boolean }): Promise<FileRecord>
// asset-trash.ts
trashAsset(session, control, assetId): Promise<void>
restoreAsset(session, assetId): Promise<Asset>
purgeAsset(session, control, assetId): Promise<{ purged: boolean; failed: number }>
listTrashedAssets(session, page): Promise<TrashedAssetList>
trashedAssetCount(session): Promise<number>
findAssetsByName(session, name): Promise<{ matches: { id: string; name: string }[] }>
// asset-merge.ts
mergeAssets(session, request: { sourceId: string; targetId: string }):
  Promise<{ merged: boolean; moved: number; failed: number }>
// file-trash.ts
emptyTrash(...)                                           // files first, then every trashed asset through purgeAsset
```

- [ ] **Step 1:** Write `asset-trash.test.ts` (pattern: the existing file trash tests of core, same session
  harness):
  - `trashAsset` cancels a queued analysis job and a queued caption job of its files, cancels a queued
    `image.generate` job, leaves a running one, cancels a queued download targeting the asset, leaves a running one;
    a second `trashAsset` answers `invalid_operation`; works with an unreachable storage;
  - after it `getAsset` answers `not_found`; `updateAsset`, `addAssetTag`, `addAssetSource`, an assignment, a
    relation, a workflow step change, `relocateFile` into it and an import target all answer `invalid_operation`
    `The asset is in the trash`; `relocateFile(..., { intoTrashedAsset: true })` places the file;
  - a file of the trashed asset is refused by `trashFiles`, the tag use cases, cover choice, `generations:start`'s
    source check and `isAnalysable`;
  - the generation handler places the result of a job that was running into the trashed asset; a job that reaches
    its source check after the trash fails as `file_unavailable`; the download handler places a running download
    into the trashed target;
  - `restoreAsset` answers the asset, `invalid_operation` `The asset is not in the trash` for a live one;
  - `purgeAsset` on an asset with three files answers `{ purged: true, failed: 0 }`, the binaries and the directory
    `assets/<id>` are gone; with a running generation on one file it answers `{ purged: false, failed: 1 }` and a
    second call after the job ended completes it;
  - Review Focus 3: `purgeAsset` with an unreachable storage answers `{ purged: false, failed: <files> }` and the
    asset is still listed by `listTrashedAssets`;
  - Review Focus 5: one file trashed on its own, then the asset trashed — `restoreFiles` puts that file into the
    inbox with `trashedAssetId` null; `restoreAsset` brings back the other files only; in a second run `purgeAsset`
    leaves the single trashed file in the file trash with `trashedAssetId` null;
  - `emptyTrash` with one trashed file and one trashed asset holding two files answers `{ purged: 4, failed: 0 }`.
- [ ] **Step 2:** Write `asset-merge.test.ts`: both live and different, else `invalid_operation` (`An asset cannot
  be merged into itself`, `The asset is in the trash`) or `not_found`; three files move with their roles and
  `{ merged: true, moved: 3, failed: 0 }`, the source answers `not_found`, the directory `assets/<sourceId>` is gone;
  Review Focus 3: with one binary that cannot be moved `{ merged: false, moved: 2, failed: 1 }`, the source is live
  with one file and all its tags, and a second run after the fault is gone completes with `moved: 1`.
- [ ] **Step 3:** Run `pnpm --filter @assetforge/core test asset-trash asset-merge` — FAIL.
- [ ] **Step 4:** Implement the use cases. `restorePlacementOf` returns to the asset only when it exists and is not
  trashed. The empty asset directory is removed best effort through a new `Storage.removeEmptyDirectory(relativePath)`
  (port in `packages/core/src/ports/storage.ts`, adapter in `packages/storage/src/local-storage.ts` built on the
  existing `removeEmptyDirectories`; removes the directory tree only when it holds no file; never throws for a
  missing directory) with a test in `packages/storage/test`.
- [ ] **Step 5:** Write `asset-trash-ipc.test.ts` (pattern `library-ipc.test.ts`): every new channel validates its
  request (`invalid_request` for a missing id), answers `no_workspace_open` without a workspace, round-trips
  trash → `assets:listTrashed` → restore, and `trash:summary` answers `{ count, assetCount }`. Implement
  `asset-trash-handlers.ts`: all through `manager.exclusive`, the trash, purge and merge channels wrapped in
  `touchingJobs` like the file trash channels; a purge failure is logged with `logPurgeFailure`.
- [ ] **Step 6:** Run `pnpm --filter @assetforge/core test` and `pnpm --filter @assetforge/desktop test
  asset-trash-ipc` — PASS.
- [ ] **Step 7:** Commit `feat: asset trash, purge and merge use cases and channels`, push.

### Task 5: Renderer (lane D)

**Files:**
- Create: `apps/desktop/src/renderer/src/components/AssetActions.tsx`, `MergeAssetDialog.tsx`, `TrashedAssets.tsx`,
  `SameNameHint.tsx`, `labels/asset-trash.ts`; tests in `apps/desktop/test/renderer/` for each component
- Modify: `components/AssetHeader.tsx`, `components/AssetSelection.tsx`, `components/NewAssetDialog.tsx`,
  `screens/TrashScreen.tsx`, `screens/AssetScreen.tsx`, `screens/AssetsScreen.tsx`, `screens/ProjectScreen.tsx`,
  `trash-context.tsx`, `components/AppShell.tsx`, `hooks/useShellState.ts`

**Interfaces — Consumes:** the channels of Task 1. Until the lanes are integrated the tests stub `call`.

- [ ] **Step 1:** Write the DOM tests:
  - `AssetActions`: buttons `Merge into…` and `Delete`, both disabled with `disabled`; `Delete` calls `assets:trash`
    once and then `onGone()`; a failed call shows its message and does not call `onGone`;
  - `MergeAssetDialog`: `Merge` disabled until a target is picked; the picker excludes the asset itself; the line
    `<n> files move to <target name>`; confirm calls `assets:merge { sourceId, targetId }`; `merged: true` calls
    `onMerged(targetId)`; `merged: false` shows `<failed> files could not be moved` and stays open; buttons busy
    while the call runs;
  - `SameNameHint`: asks `assets:findByName` 250 ms after the last change, ignores a superseded answer, shows
    `An asset with this name already exists` with an `Open` link that calls `onOpen(id)` of the first match, shows
    nothing for no match, an empty name or a failed call; `NewAssetDialog` keeps `Create` enabled with the hint;
  - `TrashedAssets`: rows from `assets:listTrashed` (cover, name, type, files, deleted), `Restore` calls
    `assets:restore` and reloads, `Delete permanently` asks through `ConfirmDialog` and calls `assets:purge`, a
    result with `purged: false` shows `<failed> files could not be deleted`; a failed page shows `PageFailure`;
  - `TrashScreen`: tabs `Files` and `Assets` with their counts, `Empty trash` enabled when either count is above 0
    and its confirmation names both counts; the navigation count is `count + assetCount`;
  - Review Focus 4: `AssetScreen` whose `assets:get` answers `not_found` goes back to the gallery and clears
    `assetList.selectedId`; a gallery selection and a project member page naming that id are dropped the same way.
- [ ] **Step 2:** Run `pnpm --filter @assetforge/desktop test renderer` — the new tests FAIL.
- [ ] **Step 3:** Implement. `AssetActions` is used by `AssetHeader` (after the analysis buttons, disabled during an
  import) and by `AssetSelection`. After `Delete` the asset screen returns to the gallery; after a merge it opens
  the target. Both bump the trash context so the navigation count follows. The Assets tab uses `usePagedList`.
- [ ] **Step 4:** Run `pnpm --filter @assetforge/desktop test renderer` and `test theme labels` — PASS.
- [ ] **Step 5:** Commit `feat: asset delete, merge dialog, trash tab for assets and the same-name hint`, push.

### Task 6: Integration (controller, after the lanes are merged)

**Files:**
- Create: `apps/desktop/test/asset-trash-acceptance.test.ts`
- Modify: `CLAUDE.md`, `ReadMe.md`, `docs/backlog.md`

- [ ] **Step 1:** Merge lanes A–D into `feat/asset-trash-merge`; resolve `asset-repository.ts` (lanes A and B).
- [ ] **Step 2:** Write the acceptance test over a real workspace (pattern `captions-acceptance.test.ts`): create two
  assets with imported files, tags, a source and a project; trash one through IPC and assert `assets:list`,
  `files:list` (`all`), `tags:usage`, `projects:list` counts and `analysis:preview` over the gallery filter no longer
  see it; restore and assert the detail equals the detail read before the trash (except `updatedAt`); merge the two
  and assert files, roles, tags and sources of the target and that the binaries lie under `assets/<targetId>`; trash
  and purge the target and assert no row of it and no file under `assets/<targetId>` remain; reopen the workspace
  after each step to prove the recovery steps of the open leave the state alone.
- [ ] **Step 3:** Run `pnpm typecheck`, `pnpm test`, `pnpm lint`, `pnpm format:check` — all clean.
- [ ] **Step 4:** Update `CLAUDE.md` ("Project state": one paragraph for this feature; remove "deleting assets … do
  not exist"), the matching `ReadMe.md` section, and `docs/backlog.md` (remove `Assets and projects cannot be
  deleted` for assets and the `asset_search_map` rowid note; add the leftovers: no progress or cancel for merge and
  purge, no undo of a merge, projects cannot be deleted, manual checks: trash and restore of a large asset on the
  NAS, merge with the share dropping mid-way, purge while a generation runs).
- [ ] **Step 5:** Request a whole-branch review (superpowers:requesting-code-review), fix what it confirms.
- [ ] **Step 6:** Commit, push, merge into `main` after `git pull --ff-only origin main`, push, delete the branch and
  the lane worktrees.

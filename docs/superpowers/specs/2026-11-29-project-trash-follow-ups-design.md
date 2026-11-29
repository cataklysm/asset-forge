# Project trash and the follow-ups of the asset trash

Status: the owner asked for the four points on 2026-11-29 ("projects go into the trash too, carry out 1–4");
the details below are the calls of the design and are marked as such.

## Intent

The asset trash and the merge (`2026-11-29-asset-trash-merge-design.md`) left four things open that the owner
now wants closed:

1. projects can be deleted, into the trash and with a way back, like assets;
2. a merge and a permanent delete of an asset show progress and can be cancelled;
3. three smaller UI points: multi-select and the `Delete` key in the asset gallery, the same-name hint while
   renaming an asset, and looking into a trashed asset;
4. three known gaps: failed or cancelled downloads of a merged-away asset, the file count of a trashed asset, and
   a missing shell test.

Undoing a merge stays out.

## Goals

- A project can be moved to the trash and restored exactly as it was, with every assignment and its data
  (priority, intended use, approval, notes).
- A trashed project is invisible everywhere outside the Trash screen and never changes an asset or a file.
- A trashed project can be deleted permanently; that removes the project and its assignments and nothing else.
- A running merge or permanent delete of an asset shows `<done> of <total>` files and can be cancelled between
  two files; what was done stays done and a rerun finishes it.
- Several assets can be selected in the gallery and moved to the trash at once, also with the `Delete` key.
- Renaming an asset to the name of another live asset shows the same hint as the New asset dialog.
- A trashed asset can be opened in the trash to look at its files, read-only.

## Non-goals

- Undoing a merge; merging more than two assets; merging trashed assets.
- Progress or cancel for `trash:empty`, for moving assets to the trash and for anything about projects (all of
  these are single short transactions or loops of them).
- Batch actions on a gallery selection other than `Delete` (no batch analyse, caption, assign or merge).
- Restoring or deleting a single file out of a trashed asset; editing anything of a trashed asset.
- A unique project name, a same-name hint for projects, project tags, a project cover.
- Emptying the trash automatically (decided earlier, stays).

## Anti-goals

- Trashing, restoring or purging a project that changes, hides or deletes an asset or a file.
- A restore of a project that brings back fewer assignments than were there (assignments removed meanwhile by an
  asset purge or moved by a merge are the exception and are correct).
- A cancel that leaves a file row pointing at a removed asset or loses a binary.
- A file of a trashed asset that becomes editable, analysable or restorable through the new read-only view.

## Constraints

- Everything of `CLAUDE.md`, `docs/code-style.md` and `docs/migrations.md` applies. One new migration, `0024`
  (renumber when another branch took the number). `DERIVED_DATA_VERSION` stays 3.
- Fixed error messages without names, paths or causes. Log lines only through `logLine`/`errorLogLine`.
- UI: no explanatory text (tooltips only), one button style, labels in `labels/`, no colour literals.
- Stored and boundary names of existing channels do not change; new response fields are additions.

## Approaches

**Project trash.** (a) A `deleted_at` mark on the project row, assignments untouched — chosen: it is the asset
trash rule again, a restore is one update, and nothing has to be copied. (b) Moving the project and its
assignments into shadow tables: a restore would have to re-validate every row, for no gain. (c) Deleting outright
with a confirmation: the owner asked for the trash.

**Progress.** (a) An in-memory progress object read by a channel that does not wait for the queue, as the import
does — chosen: the pattern, the hook and the view exist. (b) Turning merge and purge into persistent jobs: a
merge is not resumable from a job row any better than from a rerun, and the job table would need a new class.
(c) A push channel: the app has none.

**Gallery multi-select.** (a) The selection rules of the file lists made generic over anything with an `id` and
reused — chosen. (b) A second copy for assets: two rule sets that drift.

**Looking into a trashed asset.** (a) A new file scope `trashedAsset` and the existing `FileBrowser` in a
read-only mode inside the Trash screen — chosen: the rule "nothing of a trashed asset outside the trash" stays
literally true. (b) Opening the normal asset screen read-only: every tab and every channel behind it would need
a read-only path.

## 1. Project trash

### Rule

A project is trashed while `project.deleted_at` is set (migration `0024`: the nullable column and the index
`project_deleted_at_idx`). Its `project_asset` rows stay stored and untouched. `projectIsLive` and
`projectIdIsLive` in `packages/persistence/src/project-live.ts` hold the SQL rule once (shape of `asset-live.ts`).

### Where a trashed project appears

Nowhere outside the Trash screen:

- `projects:list` leaves it out; `projects:get` answers `not_found` (the repository `get` still returns the row).
- `assignments:listByAsset` leaves its assignments out; `AssetSummary.projectCount` does not count them.
- The `projectId` filter of `assets:list` and of the file asset filter matches nothing for a trashed project, so
  the gallery filter names it `Deleted project` through the existing path.
- `projects:update`, `assignments:assign`, `assignments:update`, `assignments:remove` and
  `assignments:listByProject` answer `invalid_operation`, `The project is in the trash` (one `requireProject` in
  `packages/core/src/require-project.ts`, used by `projects.ts` and `assignments.ts`).
- The merge of two assets moves and unites the assignments of trashed projects like all others (stored rows; no
  change). The purge of an asset deletes them (no change).

### Channels (`project-trash-handlers.ts`, all through `manager.exclusive`)

- `projects:trash { projectId }` → `null`. Sets the mark and `updated_at`. An unknown project `not_found`, an
  already trashed one `invalid_operation`, `The project is in the trash`.
- `projects:restore { projectId }` → `Project`. Clears the mark. A live project answers `invalid_operation`,
  `The project is not in the trash`.
- `projects:purge { projectId }` → `null`. Only for a trashed project (else `The project is not in the trash`).
  One transaction deletes its `project_asset` rows and the project.
- `projects:listTrashed` (page) → `{ items: { id, name, status, deletedAt, assetCount }[], total }`, newest
  first, then id. `assetCount` counts the assignments whose asset is live.
- `trash:summary` answers `{ count, assetCount, projectCount }`.
- `trash:empty` also purges every trashed project, after files and assets; each purged project counts one in
  `purged`, each that fails one in `failed`.

Ports: `ProjectRepository.trash(id, deletedAt)` → boolean, `restore(id, updatedAt)` → `Project | null`,
`purge(id)` → `'purged' | 'missing' | 'not_trashed'`, `listTrashed(page)`, `listTrashedIds()`, `countTrashed()`.

### Renderer

- `Delete` in the details of a project on the Projects screen (tooltip `Move to the trash`), without a
  confirmation, like the asset; the list reloads and the selection is cleared. Disabled while an import runs.
- Trash screen: a third tab `Projects` with its count (`TrashedProjects`: name, status, assets, deleted,
  `Restore`, `Delete permanently` through `ConfirmDialog`). `Empty trash` covers all three, its title names the
  three counts, and the navigation entry shows the sum.

## 2. Progress and cancel for merge and permanent delete

### Core

`AssetOperationProgress { kind: 'merge' | 'purge', assetId, done, total, cancelling }` (`assetId` is the merge
source or the purged asset). `packages/core/src/asset-operation.ts` holds one tracker
(`createAssetOperationTracker()`: `begin(kind, assetId)` returns the hooks, `current()` a copy or `null`,
`cancel()` a boolean, `end()`); only one such operation runs at a time because both hold the exclusive queue.

`mergeAssets` and `purgeTrashedAsset` take optional hooks `{ onTotal(count), onFileDone(), isCancelled() }`:
`onTotal` adds the files found at the start of each pass (the second pass adds its newly found files), a file
counts as done whether it moved or failed, and `isCancelled` is asked before every file.

A cancelled merge stops before the next file: files already moved stay in the target, the final transaction is
not run, the source stays as it is. A cancelled purge stops the same way: files already purged are gone, the
asset stays in the trash. Both answer with the new field `cancelled: true`:

- `AssetMergeResult { merged, moved, failed, cancelled }`
- `AssetPurgeResult { purged, failed, cancelled }`

A cancel that arrives after the last file changes nothing (`cancelled: false`). `trash:empty` passes no hooks.

### Channels

- `assets:operationProgress` → `AssetOperationProgress | null`; never waits for the queue; `null` without a
  workspace.
- `assets:cancelOperation` → `{ cancelling }` (`false` when nothing runs).

The tracker lives in the main process next to the handlers; `assets:merge` and `assets:purge` begin and end it
inside their exclusive run (`end` in `finally`).

### Renderer

`useAssetOperation(active)` (poll every 500 ms through `startPolling`, cancel like `useImportProgress`) and a
shared `CountProgressView` (`<done> of <total>`, progressbar, `Cancel` disabled while cancelling);
`ImportProgressView` keeps its look and uses the same count part. The `MergeAssetDialog` and the confirmation of
`Delete permanently` for an asset show it while their call runs and stay open until it answers. After a cancel:
the merge dialog shows `Cancelled` with the number of moved files and stays on the source asset; the trash row
shows `Cancelled`. Other result lines are unchanged.

## 3. Smaller UI points

### Gallery multi-select and `Delete`

- `selection.ts` becomes generic (`Selection<T extends { id: string }>`; `FileSelection` stays as the name of the
  file instance), with the same rules: click selects one, Ctrl/Meta+click toggles, Shift+click selects the range
  from the anchor, Space toggles, Ctrl+A selects everything loaded through `MAX_SELECTION` 1000 (failed pages are
  asked again, a partial result is never selected), Escape clears, a filter change drops the anchor.
- Only the asset tiles and the asset table; the gallery file view keeps its own file selection.
- `AssetListState` gets `selection` beside `selectedId`; the selection survives navigation like the list state
  and is refreshed against the loaded records.
- Exactly one selected asset: the Selection column as today. More than one: the Selection column is replaced by
  a `SelectionBar` (`<n> selected`, `Delete`, `Clear selection`).
- `Delete` key while an asset item has focus: moves the selection (or the focused asset when nothing else is
  selected) to the trash, without a confirmation; nothing with Shift, on key repeat, in a text field or while an
  import runs.
- Channel `assets:trashMany { assetIds }` (1–1000 distinct) → `{ items: { assetId, error }[] }`, per item in one
  exclusive run, wrapped in `touchingJobs`; each item does what `assets:trash` does. Failures are listed with the
  shared result strip.

### Same-name hint while renaming

`assets:findByName` takes an optional `excludeId`; `SameNameHint` takes `excludeId`. The asset header shows the
hint under the Name field for the text being typed (debounced as in the dialog) while it differs from the stored
name; `Open` opens the other asset. Saving is never blocked. `CommitInput` gets an optional `onDraft(text)` for
this.

### Looking into a trashed asset

- `FileScope` gains `{ kind: 'trashedAsset', assetId }`: the complete files attached to that asset with
  `file.deleted_at` null (so the total equals `TrashedAsset.fileCount`), only while the asset is trashed (a live or unknown asset lists nothing). The scope
  cannot be combined with the `asset` filter (`invalid_request`, as for the other scopes). As an analysis or
  caption target it yields only `notAnalysable` files (existing rule for `assetTrashed`).
- Trash screen, `Assets` tab: the name of a row is a link (also Enter and double click on the row) that opens
  `TrashedAssetView` inside the Trash screen: a breadcrumb back to the tab, name, type, `Restore`,
  `Delete permanently`, and the `FileBrowser` over that scope.
- Read-only: one renderer rule `isReadOnlyFile(file)` (`deletedAt !== null || assetTrashed`) replaces the checks
  on `deletedAt` that decide about editing (role control, tags, caption, open externally, studio, analyse,
  assign, detach, cover). A file that is only `assetTrashed` offers `Details` and nothing else in its menu, no
  `Restore`/`Delete permanently`, and the `Delete` key does nothing. The file detail dialog opens with viewer,
  film strip and details.
- `TrashedAsset.fileCount` counts complete files outside the file trash (gap 4b), so the number equals what the
  view lists.

## 4. Known gaps

- **Downloads of a merged-away asset.** The merge transaction rewrites `target.assetId` of every `file.download`
  job of the source that is not `running` or `succeeded` (`queued`, `retry_wait`, `failed`, `cancelled`);
  `updated_at` changes only for the waiting ones. A retry then places the file in the target.
- **`TrashedAsset.fileCount`**: see above.
- **Shell test**: a renderer test that mounts `WorkspaceShell`, merges from the asset screen and pins that
  `assetList.selectedId` of the source is cleared and the target is shown.

## Left to the builder

File and component splits within the code style, the exact SQL, test structure, label wording for tooltips, and
whether `CountProgressView` is a new file or a part of `ImportProgressView.tsx`.

## Documentation

`ReadMe.md` (trash, projects, merge sections), `docs/backlog.md` (remove the closed bullets under "Asset trash
and merge", add what this package leaves), and the paragraph for the gitignored `CLAUDE.md` handed to the
controller as text.

## Manual checks for the owner

- Cancel a merge of a large asset on the NAS halfway, look at both assets, run it again.
- Cancel a permanent delete halfway, then restore the asset: the remaining files are there.
- Trash and restore a project with assignments that carry notes and approvals.

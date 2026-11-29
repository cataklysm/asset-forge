# Asset trash, asset merge and the same-name hint

Status: approved by the owner (2026-11-29).

## Intent

Assets can be created but never removed, and two assets that turn out to be the same thing cannot be brought
together. Imports and quick creation leave duplicates and dead assets behind. The owner wants three things:

1. delete an asset, with a way back that restores it completely,
2. merge two assets into one,
3. a hint while creating an asset whose name already exists (a hint, never a block).

## Goals

- An asset can be moved to the trash and restored exactly as it was: files, roles, tags, sources, project
  assignments with their data, relations, workflow with step states and notes, chosen cover.
- A trashed asset and its files are invisible everywhere outside the Trash screen.
- A trashed asset can be deleted permanently together with its files.
- Asset A can be merged into asset B: B keeps its identity, takes over everything of A that can be united, and A
  disappears.
- The New asset dialog says when a live asset with the same name exists and still lets the owner create.

## Non-goals

- Deleting projects.
- Opening a trashed asset or browsing its files; the trash shows it as one entry.
- Undoing a merge; merging more than two assets in one step; merging trashed assets.
- Progress or cancel for a merge or a permanent delete.
- Multi-select in the gallery; a `Delete` key in the gallery.
- The name hint while renaming an asset.
- Emptying the trash automatically (decided earlier, stays).

## Anti-goals

- A file of a trashed asset that still shows up, can be analysed, generated from, tagged, counted or matched as a
  duplicate anywhere outside the trash.
- A merge or a permanent delete that loses a binary or leaves a file row pointing at a removed asset.
- A restore that brings back less than what was trashed.

## Approaches

- **1 — a deletion mark on the asset, files stay where they are (chosen by the owner).** `asset.deleted_at`; every
  row and every binary stays in place. Trash and restore are one database transaction each, work without reachable
  storage and cannot stop half-way. Cost: every reader of assets and of files must apply the new rule.
- **2 — a mark on the asset and its files go through the existing file trash.** File readers already exclude them,
  but every file is moved on disk (slow, can fail half-way, needs the storage), the chosen cover is lost, and the
  files stand alone in the trash where they can be restored or purged apart from their asset, so the restore is no
  longer guaranteed complete.
- **3 — copy trashed assets into archive tables.** Dropped: it duplicates every relation of the asset.

## Design

### The rule

- `asset.deleted_at` (text, null for a live asset). An asset is **trashed** while it is set.
- A file is **live** when `file.deleted_at` is null **and** it has no asset or its asset is not trashed. A file of
  a trashed asset keeps `asset_id`, `role`, its path and its binary, and `file.deleted_at` stays null.
- **A file of a trashed asset is treated everywhere exactly like a trashed file**, with two differences: it stays
  in place, and it is not listed in the `trash` scope of `files:list` (the asset is the trash entry).
- The existing invariant "`file.deleted_at` set ⇒ no asset and no role" is unchanged.
- The rule lives in one place per layer and every reader uses it:
  - persistence: `live()` in `file-list.ts` carries the asset condition, and an asset counterpart is used by every
    asset reader;
  - core: the file row read by the repositories says whether its asset is trashed, `requireLiveFile` and
    `isAnalysable` refuse such a file like a trashed one, and `requireAsset` refuses a trashed asset with
    `invalid_operation`, `The asset is in the trash`.
- `assets:get` answers `not_found` for a trashed asset. The repository `assets.get` still returns the row (with
  `deletedAt`), because restore, purge and the placement of a running job need it.

### Where the rule must hold

Every item is covered by a test with a trashed asset that has files, tags, a project and a relation.

| Area | Behaviour for a trashed asset and its files |
| --- | --- |
| Gallery, `assets:list`, pickers, `matchingAssetIds` | asset not listed, not found by search |
| Search index | the asset has no row in `asset_search`/`asset_search_map` (both removed in the trash transaction, written again on restore); `reindexAsset` of a trashed asset writes nothing; the derived-data rebuild skips trashed assets |
| `files:list` scopes `all`, `asset`, `inbox`, the `asset` filter, `ids` | files not listed |
| Asset summaries, covers, file counts | not computed for trashed assets outside the trash listing |
| Projects: member list, asset and image counts, the project tag filter | asset not a member for display and counting; the `project_asset` row stays |
| Relations of other assets | relation to a trashed asset not shown; the row stays |
| `tags:suggest`, `tags:usage` | links of a trashed asset and of its files not counted and not suggested |
| `tags:rename` | links of a trashed asset and of its files are renamed and merged too (as for trashed files) |
| Tag rows | a tag whose only link is on a trashed asset keeps its row |
| Import duplicate detection, URL `already_present`, site candidates | files of a trashed asset behave like trashed files do today |
| Analysis and caption targets (`files`, `fileFilter`, `asset`, `assetFilter`), `analysis:preview`, `captions:preview` | files not targets; an `asset` target that is trashed answers the `requireAsset` refusal |
| Analysis, caption and proposal writes, Image2Prompt, the studio (`generations:start`), cover choice, file tags, `files:assign`, file trash/restore/purge of a single file | refused like for a trashed file |
| `files:measure`, the media protocol, `generations:forFile`, `files:origins` | keep working, as for trashed files |
| Every channel that takes an asset id (update, tags, sources, assignments, relations, workflow, import target, URL import, site import target) | the `requireAsset` refusal |
| Job retry | refused or skipped like for a trashed file |
| Jobs screen file link (`useLiveFiles`) | no link |

### Trashing an asset

`assets:trash { assetId }`, no confirmation in the UI (like files). In order:

1. Cancel the active jobs of the asset's files with the rule of the file trash (`cancelJobsOnTrash`): analysis and
   caption jobs are cancelled, a waiting `image.generate` job is cancelled, a running one finishes.
2. Cancel the waiting (`queued`, `retry_wait`) `file.download` jobs whose payload targets the asset
   (`target.assetId`); a running one finishes.
3. One transaction: set `deleted_at`, delete the asset's search rows.

Results of work that was already running land in the trashed asset and are hidden with it: a generation result
goes to its source's asset as today, and a running download is placed into its target asset. Only these two job
handlers may place a file into a trashed asset, through an explicit option of the placement path
(`relocateFile`/`requirePlaceableFile`) that no channel can set. Nothing is moved on disk and the storage need not
be reachable.

"Running finishes" follows the file trash: a generation job that reaches its run-time source check only after the
trash fails as `file_unavailable` (no request was sent, nothing was paid); once the request is out, the result is
stored and placed. Trash, restore, purge and merge all run in the workspace manager's exclusive queue, so they
never interleave with each other or with an import.

A file that was trashed on its own earlier and remembers the asset (`trashed_asset_id`) stays an entry of the file
trash. Restoring it while its asset is trashed puts it into the inbox, as if the asset were gone (the restore
check becomes "the asset exists and is not trashed"; `trashed_asset_id` is cleared by the restore as today, so a
later restore of the asset does not take the file back).

### Restoring

`assets:restore { assetId }` → the asset. One transaction: clear `deleted_at`, set `updated_at`, write the search
row. Cancelled jobs are not started again. A name that meanwhile exists a second time is allowed.

### Deleting permanently

`assets:purge { assetId }` → `{ purged, failed }`, confirmed in the UI through `ConfirmDialog`; only for a trashed
asset. It reuses the file trash instead of a second deletion path:

1. Every file still attached to the asset is moved to `.assetforge/trash/` with the journaled trash move and then
   purged with the existing purge (tombstone, binary removal, the refusal while a generation of the file runs).
   `failed` counts the files that could not be purged. This is an internal path of the asset purge: the refusal
   of single-file trash and purge for files of a trashed asset applies to the channels, not to it. A failed import
   row is removed outright as the file trash does; a pending row (not expected, imports run in the same queue)
   counts as `failed`.
2. Files in the file trash that remember the asset are left alone (`trashed_asset_id` is set null by the foreign
   key).
3. When no file is attached any more, one transaction deletes the asset's tag links (then `dropUnusedTags`),
   sources, relations in both directions, project assignments, workflow with its steps, search rows and the asset
   row. It is refused while an open `file_move` row targets the asset. `purged` is true only then.
4. Best effort: the empty directory `assets/<assetId>` is removed. A failure is ignored.

A purge that stops half-way leaves the asset trashed, the files not yet purged either still attached or in the
file trash; running it again continues.

`trash:empty` first purges trashed files as today, then every trashed asset; `{ purged, failed }` count files and
assets alike. `trash:summary` answers `{ count, assetCount }`; the navigation entry shows the sum.

### Listing

`assets:listTrashed { offset, limit }` → `{ items, total }` with `{ id, name, typeId, deletedAt, fileCount,
coverFileId }`, newest deletion first. `assets:getTrashed { assetId }` answers one such item (`not_found` for an unknown or live asset). `coverFileId` is the chosen or automatic cover; the media protocol serves
its thumbnail.

### Merging

`assets:merge { sourceId, targetId }` → `{ merged, moved, failed }`. Both must be live and different
(`invalid_operation` otherwise). Confirmed in the UI; cannot be undone. In order:

1. Every file attached to the source is moved into the target with its role through `relocateFile` (journaled, one
   file at a time). `moved` and `failed` count them; any failure of a file counts as `failed`. Paths carry the
   file id, so names cannot collide. Analysis, caption and generation jobs follow their file by id and need no
   change.
2. If a file could not be moved, the merge stops here: `merged: false`, nothing else changed, the remaining files
   stay in the source. Running the merge again continues.
3. Otherwise one transaction:

| Of the source | What happens |
| --- | --- |
| Name, type, status, chosen cover | dropped; the target keeps its own |
| Description | dropped, except that an empty target description takes the source's |
| Tags | united; an asset carrying a tag twice keeps one link, `manual` wins, earlier `created_at` (the rule of the tag merge) |
| Sources | united by URL, the earlier `created_at` kept; the result may exceed `MAX_ASSET_SOURCES`, the limit only blocks adding by hand |
| Project assignments | a project only the source is in moves with its data; where both are in, the target's assignment and data stay and the source's are dropped |
| Relations | re-pointed to the target; a relation that would point from the target to itself or duplicate an existing one is dropped |
| Workflow | dropped with its steps and notes; if the target has no workflow, the source's moves to it |
| Files in the file trash remembering the source | remember the target |
| Waiting download jobs targeting the source (payload v1 and v2, so site imports too) | `target.assetId` rewritten to the target; the builder confirms that no other job payload stores an asset id |
| Search rows, asset row | deleted; the target is reindexed and its `updated_at` set |

4. Best effort: the empty directory `assets/<sourceId>` is removed.

A running download that still targets the source finds no asset afterwards and leaves its file in the inbox
(today's behaviour for a missing asset). A running generation of a moved file places its result in the target.

### The same-name hint

`assets:findByName { name }` → `{ matches }`: up to 5 live assets (`{ id, name }`) whose name equals the trimmed
input regardless of case. The New asset dialog asks 250 ms after the last keystroke, drops superseded answers, and
shows one line under the name field: `An asset with this name already exists` with an `Open` link to the first
match (closes the dialog). Create stays enabled; a failed lookup shows nothing.

### Renderer

- Asset header: `Merge into…` and `Delete`, both disabled during an import. `Delete` trashes at once and returns
  to the gallery. `Merge into…` opens `MergeAssetDialog`: an `AssetPicker` without the asset itself, then the line
  `<n> files move to <target name>` and the button `Merge`; busy while it runs; on success the target is opened; a
  partial result shows `<failed> files could not be moved` and stays on the source.
- Gallery Selection column: the same two actions.
- Trash screen: tabs `Files` (the existing browser, unchanged) and `Assets`, each with its count. The Assets tab is
  a table: cover thumbnail, name, type, files, deleted, with `Restore` and `Delete permanently` per row; endless
  like the other lists. `Empty trash` covers both tabs and its confirmation names both counts.
- Shell state that still names a trashed, purged or merged asset (selected gallery entry, opened asset, member
  page) is dropped when the asset answers `not_found`.
- No explanatory text; labels in `labels/`, buttons from `ui.ts`.

### Schema

One migration (`0023`, or the next free number if another session took it meanwhile): `asset.deleted_at` and an
index for the trash listing. Hand-written rules in `docs/migrations.md` apply. `DERIVED_DATA_VERSION` unchanged.

The FTS row and its `asset_search_map` row are always deleted together in one transaction (trash, purge, merge),
and a restore allocates a fresh rowid; a map row never outlives its FTS row.

## Calls made by the designer (check these)

- A trashed asset cannot be opened; the trash shows one row per asset.
- Restoring a single trashed file whose asset is in the trash goes to the inbox.
- The merge takes the source's description only when the target's is empty, and the source's workflow only when
  the target has none.
- Where both assets are in the same project, the source's project data (priority, approval, notes) is dropped.
- The merged source list may exceed 50.
- The hint offers `Open` for the existing asset; assets in the trash do not trigger it.

## Left to the builder

File and function names, the SQL form of the two live conditions and their indexes (query plan tests for the
gallery page and the file lists must stay at their current shape), how the core file row carries the asset state,
how the download jobs of an asset are found (`json_extract` over active `file.download` jobs is acceptable), the
storage call that removes an empty asset directory, error texts not named here (fixed, without paths), the
name comparison (`lower` with the existing index or `af_fold`), test structure. Lanes after a contract step:
persistence (rule, migration, trash/restore/purge/merge transactions), core and main (use cases, job handling,
channels), renderer (header actions, merge dialog, trash tabs, hint). `CLAUDE.md`, `ReadMe.md` and
`docs/backlog.md` (the entries `Assets and projects cannot be deleted` and the `asset_search_map` rowid note) are
updated with the change.

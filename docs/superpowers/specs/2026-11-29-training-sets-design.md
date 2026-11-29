# Training sets and their export

Status: approved by the owner (2026-11-29), built.

## Intent

The owner wants to train LoRAs with ai-toolkit from images kept in AssetForge. Image captions exist for exactly this reason
(`2026-11-28-image-captions-design.md`): one prose caption per raster image file, origin `ai` or `manual`. What is
missing is a way to put a chosen set of images together, keep it, and write it out as the folder ai-toolkit reads: each
image beside a same-named `.txt` holding its caption.

## Goals

- A **training set** is a named, stored list of image files in the workspace that the owner curates over time and can
  export again at any moment.
- An **export** writes the set's images and captions into a new folder that ai-toolkit can train from without any manual
  renaming or conversion.
- The export is a **persistent job**: it appears on the Jobs screen, survives an app restart and can be cancelled.

## Non-goals

- Captions per set. The text of the `.txt` is always the file's own caption (decided by the owner: option 1). A file
  used for two LoRAs with different captioning styles still needs its caption changed in between.
- A trigger word in the set. ai-toolkit inserts its `trigger_word` itself (into captions that lack it, or in place of
  `[trigger]`), so the app does not prepend one.
- Other trainers' layouts (kohya's `<repeats>_<name>` folders), resizing, cropping, bucketing, an ai-toolkit config file,
  ZIP output, several caption formats.
- Reordering members, a trash for sets, automatic re-export, export of videos, SVG, models or documents.

## Anti-goals

- An export that looks finished but is not. A folder without the `.partial` suffix is always complete.
- An export that overwrites anything: an existing file or folder at the target is never replaced.
- Original names, paths or captions leaking into log lines, job errors or IPC beyond what the owner's own screens show.

## Approaches considered

- **What a set is.** (A) A one-off export of the current gallery filter or selection, nothing stored. (B) A stored, named
  set. The owner chose **B**.
- **Where the caption comes from.** (1) The file's caption as it is. (2) A caption per set, seeded from the file. The
  owner chose **1**; per-set captions would double the editor, the jobs and the proposals.
- **How the export runs.** (A) An in-memory operation in the main process like the import, with progress and cancel.
  (B) A persistent job in the job queue. (C) One job per file. The owner chose **B**. C was dropped because a folder
  that completes in pieces has no clear moment at which it is finished.
- **File names.** The owner decided to number the exported files. Numbering is always applied, not only when a name is
  problematic, so every export has the same shape and no two names can collide.

## The training set

- Stored in the workspace database (migration `0025`):
  - `training_set`: `id`, `name` (1–120 after trimming, unique regardless of case through a `name_key` like
    `prompt.title_key`), `description` (0–2000), `created_at`, `updated_at`.
  - `training_set_member`: `set_id` (cascade), `file_id` (cascade, so a purge removes the membership in the purge
    transaction), `position` (integer, the order members were added in), `added_at`; primary key (`set_id`, `file_id`),
    indexed by `file_id`.
- A member is a **file**, not an asset (an asset often holds images that do not belong in a training set).
- A file can be added only when it can carry a caption (`canCarryCaption`: complete and of a previewable raster MIME
  type) and is live (outside the file trash, not in a trashed asset). Anything else is refused per item with a fixed
  message. A file already in the set is skipped silently.
- At most `MAX_TRAINING_SET_MEMBERS` 5000 members per set; at most 1000 files per add request (the selection limit).
- The same file can be in several sets.
- A member whose file goes to the trash, or whose asset goes to the trash, stays a member. It is shown as unavailable in
  the set and skipped by an export. A restore makes it available again. Purging the file removes the membership.
- Deleting a set deletes the set and its member rows only, never a file. There is no trash for sets; deleting asks
  through `ConfirmDialog`.
- Renaming a set or changing its description never touches an export already written.

## Channels

All need an open workspace and run in the workspace queue. Fixed messages, no names or paths in errors.

- `trainingSets:list` (`query`, `offset`, `limit`) → page of `{ id, name, description, memberCount, updatedAt }`, ordered
  by name.
- `trainingSets:get { setId }` → the set with `memberCount`, `withoutCaption` and `unavailable` counts.
- `trainingSets:create { name, description }`, `trainingSets:update { setId, name?, description? }`,
  `trainingSets:delete { setId }`. A duplicate name answers `invalid_operation`,
  `A training set with this name already exists`.
- `trainingSets:addFiles { setId, fileIds }` → per item `{ fileId, error }` plus `added`; over the member limit the whole
  request is refused with `This training set cannot take more files` and nothing is written.
- `trainingSets:removeFiles { setId, fileIds }` → `{ removed }`.
- `trainingSets:forFile { fileId }` → the sets the file is in (for the file detail dialog).
- `files:list` gets the scope `trainingSet { setId }`: the members in `position` order, trashed members included and
  marked through the existing `deletedAt`/`assetTrashed` fields. The existing caption filter applies, so `Missing` shows
  the members still without a caption.
- `trainingSets:previewExport { setId }` → `{ exportable, withoutCaption, unavailable, bytes }` for the start dialog.
- `trainingSets:export { setId, directory, missingCaption }` → `{ jobId }`. `missingCaption` is `skip` (default) or
  `empty`. A second export of the same set while one is active answers `invalid_operation`,
  `This training set is already being exported`.

## The export job

- Job type `training_set.export`, resource class `io` in its own lane `export`, one at a time, dedupe key
  `training_set.export:<setId>`, `onInterrupted: 'requeue'`.
- Payload v1: `{ v: 1, setId, setName, directory, folderName, missingCaption, members: [{ fileId, number }] }`.
  The member list is a **snapshot taken at enqueue**: the members exportable at that moment, in `position` order,
  numbered from 1 without gaps. Later changes to the set never change a queued or running export, and a restart exports
  exactly the same files under the same numbers. Members without a caption are left out of the snapshot under `skip`.
- `folderName` is fixed at enqueue: `<set name> <yyyy-mm-dd hhmm>` in local time, the set name cleaned with the
  workspace's file-name rule (`sanitizeFileName`, cut through `file-names.ts`). If that name or its `.partial` form
  already exists in `directory`, ` (2)`, ` (3)` … is appended.
- The directory is chosen through `dialog:pickDirectory` and checked in the main process with the rule of
  `validateChosenDirectory` (`backup-location.ts`): it must exist and be writable, and must not lie inside a workspace
  folder or the app data. It is checked again when the job runs; failing that is `export_location_unreachable`.
- The job writes into `<directory>/<folderName>.partial` and renames it to `<folderName>` as its last step. A cancelled
  or failed export leaves the `.partial` folder; the app never deletes anything outside the workspace.
- Per member, in number order:
  - Number width is `max(4, digits of the member count)`: `0001.png` + `0001.txt`.
  - PNG, JPEG and WebP originals are streamed byte for byte as `.png`, `.jpg`, `.webp`, the SHA-256 computed on the way
    and compared with the stored checksum (a mismatch skips the member as unavailable).
  - TIFF, GIF and AVIF are written from the lossless `full` rendition as `.png` (a GIF gives its first frame).
  - The `.txt` holds the caption as stored, UTF-8 without BOM, line feeds kept. Under `empty` a member without a caption
    gets an empty `.txt`.
  - Each file is written as `<name>.tmp` and renamed, so a restart may rewrite any file in its own `.partial` folder.
    Only names the job itself produces are ever written there.
- Between the snapshot and the run a member can become unavailable (trashed, binary missing, caption removed under
  `skip`). It is skipped; numbers stay as in the snapshot, so gaps can appear only in that case.
- A free-space check against the snapshot's byte count runs before the first write (`export_no_space`).
- Unreachable storage fails the run as `storage_unreachable` and is retried like other io jobs; the retry continues into
  the same `.partial` folder.
- The job result `{ exported, skippedUnavailable, skippedNoCaption, folderName }`; the Jobs screen shows the row as
  `Export training set` with the set name, the counts and, for a succeeded export, `Show in folder` (the main process
  reads the path from the job; the renderer never sends a path to open).
- Progress `<done> of <total>` of the running export is kept in memory by the handler and polled by the set screen
  (`trainingSets:exportProgress`), as with the import. Cancel goes through `jobs:cancel`; the handler stops at the next
  member boundary.
- Log lines through `logLine`/`errorLogLine` only, without set name, directory, file names or caption text.

## Renderer

- A `Training sets` navigation entry after `Prompts`, with `TrainingSetsScreen`: the list with search and `New`, and the
  set view with name and description (editable in place), the counts, `Export`, `Delete`, and a `FileBrowser` over the
  scope `trainingSet` with the caption filter and `Remove from set`. Unavailable members show as read-only tiles
  (`isReadOnlyFile`). Opening a member opens the file detail dialog, where its caption can be edited.
- `Add to training set` in the file menu, the file detail dialog, the selection bars of the `FileBrowser` and the gallery
  file view: a picker over the sets (`SearchPicker`) with `New training set`. The result strip lists refused files.
- `ExportTrainingSetDialog`: target folder (picker, opens in the folder used last for an export, remembered at app level
  like the import directory), `Files without a caption` with `Skip` or `Export with an empty text`, the counts from
  `trainingSets:previewExport`, `Export`. Afterwards the set view shows the progress with `Cancel` while the job runs.
- The file detail dialog lists the sets a file is in.
- Labels in `labels/training-sets.ts`, no explanatory text (tooltips only).

## Rulings after the builder check

These are the designer's calls, not the owner's; the owner may overturn them.

- **Size of converted images.** TIFF, GIF and AVIF go through the existing `full` rendition, which is capped at 8192 px
  on the longer edge (`PREVIEW_EDGE.full`). A larger source is downscaled to that edge. Training resolutions are far
  below it, so this is accepted rather than adding an uncapped path. The handler asks for the rendition through a core
  port wired to the preview service, waits for it, and counts a rendition that cannot be made as `skippedUnavailable`;
  it never fails the job for one member.
- **Byte count.** `previewExport.bytes` and the free-space check use the stored size of every original. For converted
  members this is an estimate; the check is a guard, not a promise.
- **Recovery of the final step.** When a run starts: `<folderName>.partial` exists → continue into it (also after a
  cancel and `jobs:retry`); `.partial` is missing and `<folderName>` exists → the export finished before the app stopped,
  and the job succeeds without writing (the name was unique at enqueue, so that folder is its own); neither exists →
  create `.partial` and start from the first member. The result counts of such a recovered run are recomputed from the
  snapshot and the files present.
- **Caption text.** The `.txt` gets the caption stored at the moment the member is written, not the one at enqueue.
  The payload holds no caption text.
- **Concurrency.** One export at a time across the workspace: `lane-limits.ts` gets a limit of 1 for the lane
  `export`. Exports of other sets wait in the queue; the dedupe key still refuses a second active export of the same
  set.
- **Changes during an export.** The export works only from its snapshot. Deleting the set does not cancel it (the
  payload carries `setName` for the Jobs screen); a member purged or trashed meanwhile is skipped. Closing the workspace
  stops the scheduler as for every job, and the requeued export continues on the next open. A restored database brings
  back whatever job rows it held.
- **Progress channel.** `trainingSets:exportProgress` → `null` or `{ jobId, setId, done, total, cancelling }` of the
  running export, without waiting for the queue.
- **Paths over IPC.** The job view of `training_set.export` carries set name, counts and `folderName`, never
  `directory`. `jobs:showExportFolder { jobId }` (main process: reads the payload, opens the folder through a new
  `HostActions` call) answers `invalid_operation`, `The export folder no longer exists`, when the folder is gone.
- **Directory rule.** The checks of `validateChosenDirectory` are extracted into a shared rule used by the backup place
  and the export target, without changing the backup behaviour.
- **Overwriting.** Inside its own `.partial` folder the job may replace a file it wrote itself (the `.tmp` + rename of a
  retried member). That is the only exception to "never replaces a file"; the final rename never replaces a folder.
- **Order of members.** `position` is assigned in the order of the `fileIds` of an add request, after the highest
  existing position; ties cannot occur.

## Left to the builder

- Exact table and repository layout, the shape of the progress object, how the handler reaches the full rendition and
  the storage stream through core ports.
- Wording of fixed messages not given above, in the style of the existing ones.

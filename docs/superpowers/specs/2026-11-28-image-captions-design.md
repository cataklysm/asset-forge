# Image captions

Status: approved by the owner (2026-11-28).

## Intent

The owner wants to train LoRAs from images kept in the app and has never built a training set, because every image
would have had to be tagged and described by hand. A training set needs one prose caption per image. The app can
already ask a vision provider for such a text (Image to prompt) but throws it away, one image at a time. This feature
stores one caption per image file, lets the vision provider write captions for many files through the job queue, and
lets the owner write or correct them by hand.

The export of a training set (images with a same-named `.txt`) is the reason for the captions and comes as its own
design round after this one.

## Goals

- Every raster image file can carry one caption: prose, written by hand or by the vision provider.
- Captions can be produced for one file, a selection, an asset or a whole file filter, as persistent jobs.
- A caption written or edited by hand is never overwritten by a job. For such a file the provider's text is stored as
  a proposal the owner accepts or discards (approach B).
- The owner sees which files have no caption and which have a proposal waiting.
- The text sent to the provider is an analysis prompt of its own purpose that the owner edits in the settings.

## Non-goals

- The export of images with caption files, and anything that formats a caption for a trainer (trigger word, line
  breaks, tag-style captions).
- Captions in the search index or as a search target.
- Several captions per file (per model, per training set, per language), a caption history, undo.
- Captions for videos, SVG, models or documents, and for assets or projects.
- Translating, shortening or otherwise post-processing a caption.
- A review mode for files without a manual caption: there the provider's text is applied directly.

## Anti-goals

- A job must never replace or remove a caption whose origin is `manual`.
- Nothing is sent to a provider without a start by the owner; a caption request is never repeated for a file that
  already has what the start asked for.
- No caption text in a log line, a job payload or a job error.

## Approaches

- **A — one caption with an origin.** A job writes only where no caption or an AI caption exists; manual ones are
  skipped. Simplest; a new AI text for a hand-edited file needs the caption cleared first.
- **B — A plus a proposal for files with a manual caption (chosen by the owner).** Nothing is lost and both texts can
  be compared; costs a proposal record, a review, a marker and a filter.
- **C — two stored texts per file, the manual one wins.** Nothing is ever overwritten, but every place that shows or
  later exports a caption must say which text counts.

## Design

### The caption

- A caption belongs to a file whose MIME type is previewable (`isPreviewable`: the six raster types). A file has at
  most one.
- Text: 1 to 8000 characters after the trim (`CAPTION_TEXT_MAX`), stored as typed apart from the trim and the removal
  of control characters other than line feed and tab. Line breaks are kept; the export decides later what to do with
  them.
- Origin: `ai` or `manual`. A text saved by the owner is `manual`, also when it started as an AI text. An AI caption
  keeps a record of provider name, model and prompt name; a manual one has none.
- Saving an empty text removes the caption (the file then counts as having none, and a job may write again).
- A caption stays with the file through trash and restore and is deleted with the purge. The trash rules of the
  analysis apply: a trashed file is no target, a job writes nothing to it, and trashing cancels its waiting caption
  jobs.
- Generation results and downloaded or imported duplicates do not inherit a caption.
- Trashing a file cancels its active caption jobs like its analysis jobs (the existing rule for every job that is
  not a generation).

### The proposal

- At most one waiting caption proposal per file: text, provider name, model, prompt name and a creation time. A newer
  proposal replaces the older one. No checksum and no stale state: file content never changes under a file id.
- It exists only while the file's caption is `manual`: it is written for such a file when a job finishes, and every
  write that leaves the file without a manual caption (remove, accept, `Save as caption`) deletes it in the same
  transaction.
- Accept replaces the caption with the proposal's text; the result has the origin `ai` and the proposal's record
  (it is the provider's text; a later start with `Replace existing captions` replaces it like any AI caption, and an
  edit by the owner makes it `manual` again). Discard deletes the proposal. Accept names the proposal's creation time; a mismatch answers `invalid_operation` and
  keeps the proposal (the rule of `analysis:acceptProposal`). Accept without a proposal answers `not_found`.
- A proposal stays through an edit of the manual caption and is deleted with the purge.

### Producing captions

- Job type `vision.caption_file`, one job per file, resource class `local_gpu` in the lane of its vision provider,
  with the retry, pause gate and lane limit rules of `vision.analyze_file`. Everything in
  `packages/core/src/job-lanes.ts` and around it that today names the analysis job type covers both vision job
  types: `jobs:waitingByProvider` counts both, `jobs:reroute` moves both and rewrites both payloads (the one chosen
  target model goes into every moved job), and `providers:delete` is refused while the entry has active jobs of
  either type.
- The job sends the same 1024 px JPEG as the analysis through `VisionProvider.describeImage` with the prompt's text
  and nothing appended. The answer is cleaned like a typed caption and cut at `CAPTION_TEXT_MAX`; an answer that is
  empty after cleaning fails the job as `invalid_response`.
- Payload v1: provider id and a copy of the provider name, model, a copy of the prompt (name and text) and `force`.
  Later edits of the prompt never change a queued job.
- What a finished job writes, decided in the transaction that stores the result:
  - no caption: the caption, origin `ai`;
  - an `ai` caption: replaced when the job carries `force`, otherwise nothing;
  - a `manual` caption: the proposal when the job carries `force`, otherwise nothing; the caption is untouched;
  - file trashed or purged: nothing, and the job fails as `file_unavailable` like the analysis.
  A job that wrote nothing because a caption appeared while it waited succeeds with the result `already_captioned`.
  A retried job runs with its stored payload and the same rule.
- Which files a start takes (`force` off, the default): analysable files without a caption and without an active
  caption job (a file with an active caption job always counts as `alreadyQueued`, whatever else is true of it). With `force` on: also files with an `ai` caption (replaced) and files with a `manual` caption
  (proposal). No fingerprint: file content never changes under a file id, so "has a caption" is the whole skip rule.
- Targets and paging are those of `analysis:enqueue` (`files`, `fileFilter`, `asset`, `assetFilter`).
- The job reports the file through `JobEffects.fileChanged`, so open lists and the detail dialog update in place.

### Analysis prompt purpose `caption`

- A third purpose beside `tagging` and `image_prompt` in `analysis-prompts.json`, with the same rules (name, text
  1–8000, at most 50 and at least one per purpose, last used remembered, Reset to the built-in text). No tag limit.
- The built-in text is deliberately plain; the owner rewrites it. Proposed:
  `Describe this image in one paragraph of plain prose: the subject, what it is doing, clothing, setting, lighting and
  composition. Do not use lists, headings or quotation marks, and do not start with "This image".`
- An existing settings file without the purpose gets the `Default` prompt seeded, as for a purpose that has none.
  The stored `lastUsed` object and the `lastUsed` of `analysisPrompts:list` gain an optional `caption` key; a file
  without it reads as nothing used last. The file format version stays.
- Provider entries get no third default model: the start dialog preselects the entry's Image to prompt model.

### Contracts

- `FileRecord` gains `captionOrigin: 'ai' | 'manual' | null` and `hasCaptionProposal: boolean`; the text is not part
  of list records.
- `FileListFilterSchema` gains `caption: 'missing' | 'present'` (`missing` matches only files that can carry a
  caption), so it also narrows a `fileFilter` target; `files:list` alone gains `hasCaptionProposal: true`, kept out
  of the target filter like `hasProposal`. Both are part of the request the file browser patches rows with.
- `captions:get { fileId }` → `{ caption: { text, origin, providerName, model, promptName, updatedAt } | null,
  proposal: { text, providerName, model, promptName, createdAt } | null }` (also for a trashed file).
- `captions:save { fileId, text, baseUpdatedAt }` → the same shape; origin `manual`; an empty text removes.
  `baseUpdatedAt` is the `updatedAt` of the caption the editor started from (`null` for none); when the stored
  caption differs, nothing is written and the answer is `invalid_operation`, `This caption was changed in the
  meantime`. A file that cannot carry a caption or is in the trash answers `invalid_operation`.
  The schema takes a raw text of up to 16 000 characters (`CAPTION_RAW_TEXT_MAX`); the rule is `CAPTION_TEXT_MAX` after
  cleaning, and a longer text answers `validation_failed`, `The caption is too long`.
- `captions:saveDescribed { fileId }` → the same shape. The main process keeps, in memory, the last text
  `analysis:describe` answered together with its file, provider name, model and prompt name, and this channel stores
  exactly that with the origin `ai`; the renderer never sends a text with a claimed origin. Nothing kept for that
  file answers `invalid_operation`, `Run Image to prompt again`.
- `captions:acceptProposal { fileId, createdAt }`, `captions:discardProposal { fileId }`.
- `captions:preview { target, providerId?, force }` → the disjoint counts `toCaption`, `toReplace`, `toPropose`,
  `alreadyCaptioned`, `alreadyQueued`, `notAnalysable`.
- `captions:enqueue { target, providerId?, model, promptId?, force }` → `enqueued` and the skipped counts, with the
  provider, model and prompt resolution and errors of `analysis:enqueue`.
- All need an open workspace. `JobView` carries provider and model for caption jobs as for analysis jobs, and the
  Jobs screen shows them.

### Persistence

Two tables in the workspace database, one migration with the next free number: the caption (file id as key, cascade
on the file row) and the caption proposal (same key rule). Both are deleted in the purge transaction. No change to
the search index; `DERIVED_DATA_VERSION` stays.

### Renderer

- **File detail dialog:** a `Caption` section for image files: a text field, `Save` (enabled when changed), a copy
  button, the origin mark (`AI` in the AI tag colour with provider, model and prompt in the tooltip, or `Manual`),
  `Generate` (opens the start dialog for this one file) and, while a proposal waits, `Review caption`. Moving to
  another file (Previous/Next, the film strip) or closing the dialog with unsaved text asks first through
  `ConfirmDialog` (`Discard the unsaved changes?`); deleting the file does not ask. While the field holds unsaved
  text an in-place update of the file never replaces it; a save refused as changed in the meantime keeps the text
  and shows the message. Read-only for a trashed file.
- **Review caption dialog:** the current caption and the proposal side by side, read-only, with model and prompt of
  the proposal, `Accept` and `Discard`.
- **Start dialog:** the analysis start dialog in a caption variant: provider, model, prompt (purpose `caption`), the
  counts of the preview and one checkbox `Replace existing captions` (`force`; its tooltip says that hand-written
  ones get a proposal instead). The provider and prompt gates are the shared ones. Opened by `Caption` in the file
  menu, the detail dialog, the selection bars, the asset header and `Caption all` over the current file list or
  gallery filter, next to the analysis entries.
- **Lists:** a caption marker on tiles and rows that have a proposal (like the tag proposal marker, distinguishable
  from it), and a `Caption` filter in the file lists: `Any`, `Missing`, `Present`, `Proposal`.
- **Jobs screen:** the type label `Describe image`.
- **Image to prompt dialog:** `Save as caption` stores the shown text for the file with the origin `ai` and the
  dialog's provider, model and prompt (`captions:saveDescribed`); when the file already has a caption it asks first
  through `ConfirmDialog`.
- **Settings:** the `Analysis prompts` section gets a third list `Caption`.
- No explanatory text in the layout; labels in `labels/`, buttons from `ui.ts`.

## Known limits

- One caption per file: a file used for two LoRAs with different captioning styles needs the text changed in
  between.
- `Save as caption` over a manual caption replaces it after the confirmation; there is no way back.
- A proposal shows two full texts; there is no word-level comparison.

## Left to the builder

File, function and table names, the port for the caption repository, whether the start dialog is a variant of the
existing component or a sibling sharing its parts, the marker's icon, test structure. Lanes after a contract step:
persistence (tables, list filter, record fields, purge), core (job handler, targets and preview, proposal rules,
prompt purpose), desktop main (channels, prompt store seed, reroute), renderer (detail section, review dialog, start
dialog, marker and filter, settings list, Image to prompt button).

## Left open

- The training-set export (unit, folder layout, file naming, what happens to files without a caption).

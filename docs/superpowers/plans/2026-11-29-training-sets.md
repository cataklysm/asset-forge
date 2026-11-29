# Training Sets and Their Export Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The owner can curate named training sets of image files, keep them in the workspace and export a set at any
moment as an ai-toolkit folder (numbered images, each beside a same-named `.txt` with its caption) through a
persistent, cancellable job that never overwrites anything and never looks finished when it is not.

**Architecture:** Two tables (`training_set`, `training_set_member`, migration `0025`) behind a `TrainingSetRepository`
port; use cases in `packages/core/src/training-sets.ts`; the export snapshot is taken in core at enqueue into job
payload v1 of `training_set.export`; the job handler in core writes through two new ports, `ExportFolders` (file system
side, an Electron-free adapter in the main process) and `TrainingImageSource` (the `full` rendition of the preview
service), keeps its progress in an in-memory tracker read by `trainingSets:exportProgress`, and stores its result as
JSON in the existing `job.result` column. The directory rule of the backup place is extracted into a shared rule that
the export target uses too. The renderer gets a `Training sets` screen, an `Add to training set` picker in every place
files are acted on, an export dialog and a Jobs row with `Show in folder`.

**Tech Stack:** TypeScript, Zod contracts, Drizzle on better-sqlite3, the `packages/jobs` scheduler, Sharp through
`packages/media`, Electron IPC, React renderer, Vitest.

**Spec:** `docs/superpowers/specs/2026-11-29-training-sets-design.md`. Read it first, including "Rulings after the
builder check". Its sections are requirements of the tasks below and are not repeated in full here. Where this plan
decides something the design left open or that conflicts with the code, the section "Decisions of this plan" below
says so and is binding.

## Global Constraints

- `docs/code-style.md` is binding:
  - a doc comment with `@param`/`@returns` on every function;
  - about 40 lines per function and about 300 code lines per file;
  - names written out (`Dependencies`, not `Deps`);
  - promise-returning functions at module level with an explicit state or dependencies object;
  - `index.ts` only re-exports.
- Checks for every task, all passing:
  - `pnpm typecheck` and `pnpm test`.
  - `pnpm lint` with 0 errors and no more warnings than before the task. Record the count in the task's first step.
  - `pnpm format:check` clean.
- Single test: `pnpm --filter @assetforge/<package> test <file>`, with no `--`. Tests in `packages/persistence` and
  `apps/desktop` run under Electron's Node; the package scripts already set this.
- Repository text is English. UI rules:
  - no explanatory UI text (tooltips only);
  - labels in `apps/desktop/src/renderer/src/labels/training-sets.ts`;
  - buttons from `ui.ts` (`BUTTON`, `CHIP_BUTTON`), no colour literals (`test/theme.test.ts` guards it).
- Architecture boundaries:
  - `core` and `contracts` never import Electron, a database or `node:fs`. Core may import the type `Readable` from
    `node:stream` and use `node:path`, as it does today.
  - The renderer imports `@assetforge/contracts` only.
- Every new channel lives in three places: a contract file, a main handler and `KNOWN_CHANNELS`
  (`apps/desktop/src/preload/channels.ts`).
- Error messages are fixed strings without paths, names or causes. Log lines go only through `logLine`/`errorLogLine`,
  and errors only through `describeError`. A log line never carries a set name, a directory, a file name or caption
  text.
- Values copied verbatim from the spec:
  - The tables:
    - Migration `0025`.
    - `training_set`: `id`, `name` (1–120 after trimming, unique regardless of case through `name_key`),
      `description` (0–2000), `created_at`, `updated_at`.
    - `training_set_member`: `set_id` (cascade), `file_id` (cascade), `position`, `added_at`. Primary key
      (`set_id`, `file_id`), indexed by `file_id`.
  - Limits:
    - `MAX_TRAINING_SET_MEMBERS` 5000.
    - At most 1000 files per add request.
  - The job:
    - Job type `training_set.export`, resource class `io`, one at a time.
    - Dedupe key `training_set.export:<setId>`.
    - `onInterrupted: 'requeue'`.
  - Payload v1: `{ v: 1, setId, setName, directory, folderName, missingCaption, members: [{ fileId, number }] }`.
    This plan adds one field; see Decision D3.
  - `missingCaption`: `skip` (default) | `empty`.
  - Folder and file names:
    - `folderName` is `<set name> <yyyy-mm-dd hhmm>` in local time.
    - On a collision ` (2)`, ` (3)` … is appended.
    - The job writes into `<folderName>.partial`.
    - Number width is `max(4, digits of the member count)`, for example `0001.png` + `0001.txt`.
    - Each file is written as `<name>.tmp` and then renamed.
  - PNG, JPEG and WebP originals are streamed byte for byte as `.png`, `.jpg`, `.webp`, with the checksum compared on
    the way. TIFF, GIF and AVIF are written from the `full` rendition as `.png`. `.txt` files are UTF-8 without BOM,
    line feeds kept.
  - Job result: `{ exported, skippedUnavailable, skippedNoCaption, folderName }`.
  - Fixed messages:
    - `A training set with this name already exists`
    - `This training set cannot take more files`
    - `This training set is already being exported`
    - `The export folder no longer exists`
  - Job error codes: `export_no_space`, `export_location_unreachable`, `storage_unreachable`.
  - The progress object: `{ jobId, setId, done, total, cancelling }`.
  - The Jobs row is labelled `Export training set`.
  - Renderer labels:
    - `Training sets`
    - `Add to training set`
    - `New training set`
    - `Remove from set`
    - `Files without a caption`
    - `Skip`
    - `Export with an empty text`
    - `Export`
    - `Show in folder`
- Existing channel names, request fields and stored names never change; new response fields are additions.
- Work only in the assigned worktree under `.claude/worktrees/`, never in the main checkout, and never use `git stash`.
  Commit and push after every task (`git push origin <branch>`). No attribution lines in commit messages.

## Decisions of this plan

These close gaps where the design was silent or where its wording does not fit the code. Every task follows them.

- **D1 – Job error codes.**
  - `storage_unreachable` exists today only as an IPC error code (`contracts/src/errors.ts`) and as core's
    `StorageUnreachableError`; it is not a job error code.
  - Task 1 adds three codes to `JobErrorCodeSchema` and `JOB_ERROR_MESSAGES`:
    - `storage_unreachable` (`The storage is not reachable`, retryable);
    - `export_location_unreachable` (`The export folder cannot be reached`, not retried);
    - `export_no_space` (`There is not enough free space for the export`, not retried).
  - None of the three joins the `DOWN` or `FATAL` set of `packages/jobs/src/pause-gate.ts`, so an export never pauses
    a lane.
- **D2 – Job result.**
  - `job.result` holds an enum value today (`JobResultSchema`); the export result is an object.
  - It is stored as JSON in the same column. There is no CHECK, and `resultOf` already reads anything that is not an
    enum value as null, so existing jobs are unaffected.
  - A new repository call `JobRepository.setExportResult` writes it.
  - The job view gets a new nullable field `trainingSetExport` `{ setName, folderName, exported, skippedUnavailable,
    skippedNoCaption }`. It is built by `jobViewOf` from the payload and the parsed result. While the job has no
    result, the counts are null.
  - `directory` is never part of it (the ruling "Paths over IPC").
- **D3 – Payload field `withoutCaption`.**
  - Under `skip`, members without a caption are left out of the snapshot. The design still wants them in
    `skippedNoCaption`, and a recovered run must recompute the counts from the snapshot alone.
  - Payload v1 therefore carries `withoutCaption`: the number of members left out at enqueue, always 0 under `empty`.
  - `skippedNoCaption` = `withoutCaption` + members whose caption was removed before they were written.
- **D4 – Lane name.**
  - A plain URL import uses `new URL(url).host` as its io lane, so a download from a single-label host `export` would
    share the lane, its limit of 1 and its pause.
  - The lane is therefore `TRAINING_SET_EXPORT_LANE = 'export:training-sets'`. A colon followed by a non-digit can
    never be a URL host.
- **D5 – Export directory memory.**
  - `dialog:pickDirectory` has no start directory, and the design wants the picker to open in the folder used last for
    an export.
  - A new channel `dialog:pickExportDirectory` → `string | null` opens in the remembered folder and remembers the
    chosen one.
  - The memory is `createImportDirectoryMemory` with a new method `rememberDirectory(directory)`, kept in
    `userData/export-directory.json`.
  - `dialog:pickDirectory` is unchanged.
- **D6 – Preview counts.**
  - `trainingSets:previewExport` answers `{ exportable, withoutCaption, unavailable, bytes, withoutCaptionBytes }`.
  - `exportable` counts available members with a caption and `bytes` is their stored size. `withoutCaptionBytes` is
    added so the dialog can show the size under `empty` without a second request.
  - "Available" means live (`deletedAt` null, not `assetTrashed`) and `canCarryCaption`.
- **D7 – A member skipped on a later run.**
  - A retried or requeued run rewrites every member into its own `.partial` folder.
  - When a member is skipped on that run but has files from an earlier run (`<n>.<ext>`, `<n>.txt`), those files are
    removed from the `.partial` folder.
  - Without that, the final folder would hold a member the counts call skipped. This is the same kind of exception as
    the ruling "Overwriting": only names the job itself produces, only inside its own `.partial` folder.
  - Before the final rename, leftover `<n>.<ext>.tmp` files of the job's own name pattern are removed too.
- **D8 – Free-space check.** Runs only when the run creates a fresh `.partial` folder, not when it continues into an
  existing one, because part of the bytes are already there.
- **D9 – Collisions with queued exports.**
  - A folder that only exists in the payload of a queued export to the same directory counts as taken when the
    `folderName` is chosen.
  - Without this, a set renamed to the name another queued export carries, within the same minute, would make the
    recovery rule ("only the final folder exists → succeed without writing") adopt a folder that is not its own.
- **D10 – `sanitizeFileName` replaces spaces.** The design names `sanitizeFileName`, so `My set` becomes
  `My_set 2026-11-29 0905`. The date part keeps its space. Kept as the design says.
- **D11 – Recovered counts.**
  - When only the final folder exists, `exported` is the number of snapshot numbers whose image file is present.
  - `skippedNoCaption` is `withoutCaption`, and `skippedUnavailable` is the rest of the snapshot.
- **D12 – `jobs:showExportFolder` refusals.**
  - An unknown job answers `not_found`.
  - A job that is not a succeeded `training_set.export` answers `invalid_operation`, `This job has no export folder`.
  - A succeeded export whose folder is gone answers `The export folder no longer exists`.
  - The folder is opened through a new `HostActions.openFolder(absolutePath)`, which wraps `shell.openPath`.

## Review Focus

Five failure modes the design does not cover. Each has a test in the task that owns the code; the step that adds it is
marked **[Review Focus n]**.

1. **A crash leaves `.tmp` files behind.** A leftover `0003.png.tmp` must never reach the final folder, and a `.tmp`
   that does not match the job's own name pattern must never be touched. Covered in Task 4 (handler) and Task 5
   (adapter).
2. **Unreachable storage mistaken for a missing binary.** A missing binary while the storage is reachable is a skipped
   member. An unreachable storage fails the run with `storage_unreachable` and no member is counted as skipped. Covered
   in Task 4.
3. **Folder collision with a queued export (D9).** Two exports queued in the same minute to the same directory with the
   same cleaned name get different `folderName`s. Covered in Task 3.
4. **The progress tracker outlives its run.** After a failure, a cancel or a throw inside a member,
   `trainingSets:exportProgress` answers null. `cancelling` turns true as soon as the signal aborts. Covered in Task 4.
5. **Caption bytes.** A caption with `\n`, tab and non-ASCII text is written as exactly its UTF-8 bytes: no BOM, no
   CRLF conversion on Windows. An empty `.txt` under `empty` has 0 bytes. Covered in Task 5 (adapter) and Task 4
   (handler).

Ruling-pinning tests, marked **[Ruling]** in the steps:
- recovery of the final rename (Task 4, Task 5);
- snapshot numbering (Task 3);
- never overwriting (Task 5);
- the directory rule (Task 5);
- no path in the job view (Task 1, Task 2).

## Lanes

| Task | Lane | Depends on |
| ---- | ---- | ---------- |
| 1 Contracts, core ports, stubs | foundation | — |
| 2 Persistence | A persistence | 1 |
| 3 Core use cases and snapshot | B core | 1 |
| 4 Core export handler and progress | B core | 1 (and 3 only for the shared helper file `training-set-export-names.ts`, which Task 1 stubs) |
| 5 Main adapters: directory rule, export folder, image source, memory | C main | 1 |
| 6 Main handlers, lane limit, show folder | C main | 1, 5 |
| 7 Renderer: Training sets screen and export dialog | D renderer screens | 1 |
| 8 Renderer integrations: add picker, detail dialog, Jobs row | E renderer integrations | 1 |
| 9 Integration: wiring, end-to-end tests, ReadMe and backlog | integration | 2–8 |

- Lanes A, B, C, D and E touch disjoint files and can run in separate worktrees at the same time.
- Within lane B, Task 4 may start in parallel with Task 3, because Task 1 creates every file both of them fill in.
- Within lane C, Task 6 runs after Task 5.
- Main-lane tests exercise their own adapters and handlers against fakes of the core functions. The path through the
  real core is tested in Task 9.

---

## Task 1: Contracts, core ports and stubs

The contract every lane builds against: schemas, channels, payload, error codes, ports, stub use cases with their final
signatures, the label file. Nothing in this task has behaviour beyond the schemas.

**Files:**
- Create: `packages/contracts/src/training-sets.ts`
- Create: `packages/contracts/src/ipc-training-sets.ts`
- Modify: `packages/contracts/src/files.ts` (scope `trainingSet`)
- Modify: `packages/contracts/src/job-payloads.ts` (`TRAINING_SET_EXPORT_JOB`, payload schema)
- Modify: `packages/contracts/src/job-errors.ts` (D1)
- Modify: `packages/contracts/src/jobs.ts` (`trainingSetExport` on `JobViewSchema`)
- Modify: `packages/contracts/src/ipc-jobs.ts` (`jobs:showExportFolder`)
- Modify: `packages/contracts/src/ipc-dialogs.ts` (`dialog:pickExportDirectory`)
- Modify: `packages/contracts/src/ipc.ts`, `packages/contracts/src/index.ts`
- Create: `packages/core/src/ports/training-set-repository.ts`
- Create: `packages/core/src/ports/export-folders.ts`
- Modify: `packages/core/src/ports/workspace-database.ts` (`trainingSets`)
- Modify: `packages/core/src/ports/job-repository.ts` (`setExportResult`)
- Modify: `packages/core/src/job-view.ts` (`JobViewDetails.exportResult`, `trainingSetExport` built)
- Create (stubs that throw `new Error('not implemented')`): `packages/core/src/training-sets.ts`,
  `packages/core/src/training-set-export.ts`, `packages/core/src/training-set-export-names.ts`,
  `packages/core/src/training-set-export-handler.ts`, `packages/core/src/export-progress.ts`
- Modify: `packages/core/src/index.ts`
- Modify: `apps/desktop/src/preload/channels.ts` (the new channels)
- Create: `apps/desktop/src/renderer/src/labels/training-sets.ts` (every label, filled)
- Modify: `apps/desktop/test/renderer/fake-api.ts`, `apps/desktop/test/renderer/fixtures.ts`
  (`trainingSetExport: null` on job fixtures, fake handlers answering empty pages)
- Test: `packages/contracts/test/training-sets.test.ts`, `packages/contracts/test/job-payloads.test.ts` (extend),
  `packages/core/test/job-view.test.ts` (extend), `apps/desktop/test/preload.test.ts` (unchanged: it checks that every
  contract channel is known)

**Interfaces:**

Consumes: `IdSchema`, `CountSchema` (`ipc-shared`), `PageRequestSchema`, `pageOf` (`paging`), `FileIdsSchema`,
`IpcErrorSchema`, `ChannelContracts`, `FileRecord`, `JobResult`.

Produces (contracts, `training-sets.ts`):

```ts
export const TRAINING_SET_NAME_MAX = 120;
export const TRAINING_SET_DESCRIPTION_MAX = 2000;
export const MAX_TRAINING_SET_MEMBERS = 5000;
export const MAX_TRAINING_SET_ADD = 1000;
export const TRAINING_SET_NAME_TAKEN_MESSAGE = 'A training set with this name already exists';
export const TRAINING_SET_FULL_MESSAGE = 'This training set cannot take more files';
export const TRAINING_SET_EXPORT_ACTIVE_MESSAGE = 'This training set is already being exported';
export const EXPORT_FOLDER_GONE_MESSAGE = 'The export folder no longer exists';
export const NO_EXPORT_FOLDER_MESSAGE = 'This job has no export folder';
export const TRAINING_SET_FILE_REFUSED_MESSAGE = 'This file cannot be added to a training set';
export const TRAINING_SET_NAME_INVALID_MESSAGE = 'The name must have 1 to 120 characters';
export const TRAINING_SET_DESCRIPTION_INVALID_MESSAGE = 'The description is too long';

export const MissingCaptionSchema = z.enum(['skip', 'empty']);
export type MissingCaption = z.infer<typeof MissingCaptionSchema>;

export const TrainingSetSummarySchema = z.object({
  id: IdSchema, name: z.string(), description: z.string(), memberCount: CountSchema, updatedAt: z.string(),
});
export const TrainingSetDetailSchema = TrainingSetSummarySchema.extend({
  withoutCaption: CountSchema, unavailable: CountSchema, createdAt: z.string(),
});
export const TrainingSetPageSchema = pageOf(TrainingSetSummarySchema);
export const TrainingSetRefSchema = z.object({ id: IdSchema, name: z.string() });

export const ListTrainingSetsSchema = PageRequestSchema.extend({ query: z.string().max(200).optional() });
export const CreateTrainingSetSchema = z.object({ name: z.string().max(500), description: z.string().max(5000) });
export const UpdateTrainingSetSchema = z.object({
  setId: IdSchema, name: z.string().max(500).optional(), description: z.string().max(5000).optional(),
});
export const TrainingSetFilesSchema = z.object({ setId: IdSchema, fileIds: FileIdsSchema });
export const AddTrainingSetFilesResultSchema = z.object({
  items: z.array(z.object({ fileId: IdSchema, error: IpcErrorSchema.nullable() })),
  added: CountSchema,
});
export const TrainingSetExportPreviewSchema = z.object({
  exportable: CountSchema, withoutCaption: CountSchema, unavailable: CountSchema,
  bytes: z.number().int().min(0), withoutCaptionBytes: z.number().int().min(0),
});
export const StartTrainingSetExportSchema = z.object({
  setId: IdSchema, directory: z.string().min(1).max(4096), missingCaption: MissingCaptionSchema,
});
export const TrainingSetExportProgressSchema = z.object({
  jobId: IdSchema, setId: IdSchema, done: CountSchema, total: CountSchema, cancelling: z.boolean(),
}).nullable();
export const TrainingSetExportResultSchema = z.object({
  exported: CountSchema, skippedUnavailable: CountSchema, skippedNoCaption: CountSchema, folderName: z.string(),
});
export type TrainingSetExportResult = z.infer<typeof TrainingSetExportResultSchema>;
// plus the inferred types TrainingSetSummary, TrainingSetDetail, TrainingSetPage, TrainingSetRef, ...
```

The transport bounds are wider than the rules, so core answers the fixed messages, as `prompts.ts` does.

Produces (contracts, `ipc-training-sets.ts`):

```ts
export const trainingSetChannels = {
  'trainingSets:list':          { request: ListTrainingSetsSchema, response: TrainingSetPageSchema },
  'trainingSets:get':           { request: z.object({ setId: IdSchema }), response: TrainingSetDetailSchema },
  'trainingSets:create':        { request: CreateTrainingSetSchema, response: TrainingSetDetailSchema },
  'trainingSets:update':        { request: UpdateTrainingSetSchema, response: TrainingSetDetailSchema },
  'trainingSets:delete':        { request: z.object({ setId: IdSchema }), response: z.object({}) },
  'trainingSets:addFiles':      { request: TrainingSetFilesSchema, response: AddTrainingSetFilesResultSchema },
  'trainingSets:removeFiles':   { request: TrainingSetFilesSchema, response: z.object({ removed: CountSchema }) },
  'trainingSets:forFile':       { request: z.object({ fileId: IdSchema }), response: z.array(TrainingSetRefSchema) },
  'trainingSets:previewExport': { request: z.object({ setId: IdSchema }), response: TrainingSetExportPreviewSchema },
  'trainingSets:export':        { request: StartTrainingSetExportSchema, response: z.object({ jobId: IdSchema }) },
  'trainingSets:exportProgress':{ request: EmptyRequestSchema, response: TrainingSetExportProgressSchema },
} as const satisfies ChannelContracts;
export type TrainingSetChannel = keyof typeof trainingSetChannels;
```

- `ipc-jobs.ts` adds `'jobs:showExportFolder': { request: z.object({ jobId: IdSchema }), response: z.object({}) }`.
- `ipc-dialogs.ts` adds `'dialog:pickExportDirectory': { request: EmptyRequestSchema, response: z.string().nullable() }`.

Produces (contracts, other files):

```ts
// files.ts – one more member of FileScopeSchema's discriminated union
z.object({ kind: z.literal('trainingSet'), setId: IdSchema })

// job-payloads.ts
export const TRAINING_SET_EXPORT_JOB = 'training_set.export';
export const TRAINING_SET_EXPORT_LANE = 'export:training-sets';            // D4
export const trainingSetExportDedupeKey = (setId: string) => `${TRAINING_SET_EXPORT_JOB}:${setId}`;
export const TrainingSetExportPayloadSchema = z.object({
  v: z.literal(1), setId: IdSchema, setName: z.string(), directory: z.string().min(1),
  folderName: z.string().min(1), missingCaption: MissingCaptionSchema,
  withoutCaption: CountSchema,                                               // D3
  members: z.array(z.object({ fileId: IdSchema, number: z.number().int().min(1) })).max(MAX_TRAINING_SET_MEMBERS),
});
export type TrainingSetExportPayload = z.infer<typeof TrainingSetExportPayloadSchema>;

// jobs.ts – on JobViewSchema
trainingSetExport: z.object({
  setName: z.string(), folderName: z.string(),
  exported: CountSchema.nullable(), skippedUnavailable: CountSchema.nullable(), skippedNoCaption: CountSchema.nullable(),
}).nullable(),
```

Produces (core ports):

```ts
// ports/training-set-repository.ts
export interface TrainingSetMemberState {
  fileId: string; position: number; sizeBytes: number; available: boolean; hasCaption: boolean;
}
export interface TrainingSetRepository {
  list(request: { query?: string; offset: number; limit: number }): Promise<{ items: TrainingSetSummary[]; total: number }>;
  get(id: string): Promise<TrainingSetDetail | null>;
  insert(row: { id: string; name: string; nameKey: string; description: string; now: string }): Promise<'inserted' | 'name_taken'>;
  update(id: string, change: { name?: string; nameKey?: string; description?: string; now: string }): Promise<'updated' | 'missing' | 'name_taken'>;
  remove(id: string): Promise<boolean>;
  /** One transaction: skips members already present; 'full' writes nothing. Positions follow fileIds order. */
  addMembers(request: { setId: string; fileIds: readonly string[]; now: string; max: number }): Promise<{ added: string[] } | 'full' | 'missing'>;
  removeMembers(request: { setId: string; fileIds: readonly string[]; now: string }): Promise<number>;
  setsOfFile(fileId: string): Promise<TrainingSetRef[]>;
  /** Every member in position order with what the snapshot and the preview need. */
  memberStates(setId: string): Promise<TrainingSetMemberState[]>;
}

// ports/export-folders.ts – the file system side of an export, outside the workspace
export type ExportWriteOutcome = 'written' | 'mismatch' | 'source_missing';
export interface ExportFolders {
  /** Throws ValidationFailedError with the fixed directory-rule messages. */
  checkDirectory(directory: string): Promise<void>;
  /** Whether `<directory>/<name>` exists (file or folder). */
  exists(directory: string, name: string): Promise<boolean>;
  freeBytes(directory: string): Promise<number | null>;
  /** Creates `<directory>/<folderName>.partial`; false when it exists already. */
  createPartial(directory: string, folderName: string): Promise<boolean>;
  /** Streams `sourcePath` to `<partial>/<name>.tmp`, checks `expectedSha256` when given, renames onto `<name>`. */
  copyInto(target: { directory: string; folderName: string; name: string }, source: { absolutePath: string; expectedSha256: string | null }, signal: AbortSignal): Promise<ExportWriteOutcome>;
  writeTextInto(target: { directory: string; folderName: string; name: string }, text: string): Promise<void>;
  /** Removes the names given, only inside `<folderName>.partial`; missing names are ignored. */
  removeFromPartial(target: { directory: string; folderName: string }, names: readonly string[]): Promise<void>;
  /** The entry names of the `.partial` folder. */
  listPartial(target: { directory: string; folderName: string }): Promise<string[]>;
  /** Renames `.partial` onto `<folderName>`; never replaces; false when the target exists. */
  finish(target: { directory: string; folderName: string }): Promise<boolean>;
  /** Entry names of the final folder; null when it does not exist. */
  listFinal(target: { directory: string; folderName: string }): Promise<string[] | null>;
}
/** The lossless full-size PNG of a raster original; null when none can be made. */
export interface TrainingImageSource {
  fullRendition(request: { sha256: string; absolutePath: string }, signal: AbortSignal): Promise<string | null>;
}

// ports/job-repository.ts
setExportResult(id: string, outcome: { result: TrainingSetExportResult; now: string }): Promise<boolean>;

// job-view.ts
export interface JobViewDetails { fileName: string | null; generation: …; result: JobResult | null; exportResult: TrainingSetExportResult | null }
```

`WorkspaceDatabase` gets `trainingSets: TrainingSetRepository`.

Produces (core stubs, final signatures; filled by Tasks 3 and 4):

```ts
// training-sets.ts
export function trainingSetNameKey(name: string): string;
export function listTrainingSets(session: WorkspaceSession, request: ListTrainingSets): Promise<TrainingSetPage>;
export function getTrainingSet(session: WorkspaceSession, setId: string): Promise<TrainingSetDetail>;
export function createTrainingSet(session: WorkspaceSession, request: CreateTrainingSet): Promise<TrainingSetDetail>;
export function updateTrainingSet(session: WorkspaceSession, request: UpdateTrainingSet): Promise<TrainingSetDetail>;
export function deleteTrainingSet(session: WorkspaceSession, setId: string): Promise<void>;
export function addTrainingSetFiles(session: WorkspaceSession, request: TrainingSetFiles): Promise<AddTrainingSetFilesResult>;
export function removeTrainingSetFiles(session: WorkspaceSession, request: TrainingSetFiles): Promise<{ removed: number }>;
export function trainingSetsOfFile(session: WorkspaceSession, fileId: string): Promise<TrainingSetRef[]>;

// training-set-export.ts
export function previewTrainingSetExport(session: WorkspaceSession, setId: string): Promise<TrainingSetExportPreview>;
export function startTrainingSetExport(session: WorkspaceSession, folders: ExportFolders, request: StartTrainingSetExport): Promise<{ jobId: string }>;
export function exportFolderOf(session: WorkspaceSession, jobId: string): Promise<{ directory: string; folderName: string }>;

// training-set-export-names.ts
export function exportFolderBaseName(setName: string, now: Date): string;   // `<sanitized> yyyy-mm-dd hhmm`, local time
export function withCollisionSuffix(base: string, attempt: number): string;  // attempt 1 → base, 2 → `base (2)`
export function memberFileStem(number: number, memberCount: number): string; // max(4, digits)
export function exportExtensionOf(mimeType: string): '.png' | '.jpg' | '.webp' | null; // null → rendition as .png
export const PARTIAL_SUFFIX = '.partial';
export const TEMPORARY_SUFFIX = '.tmp';

// export-progress.ts
export interface ExportProgressTracker {
  begin(run: { jobId: string; setId: string; total: number }): void;
  step(jobId: string): void;
  markCancelling(jobId: string): void;
  end(jobId: string): void;
  current(): TrainingSetExportProgress;            // null when nothing runs
}
export function createExportProgressTracker(): ExportProgressTracker;

// training-set-export-handler.ts
export interface TrainingSetExportHandlerDependencies {
  session: WorkspaceSession; folders: ExportFolders; images: TrainingImageSource;
  progress: ExportProgressTracker; effects?: JobEffects;
}
export function createTrainingSetExportHandler(dependencies: TrainingSetExportHandlerDependencies): JobHandler;
```

- [ ] **Step 1: Record the lint warning count.** Run `pnpm install` (when the worktree has no `node_modules`), then
  `pnpm lint` and note the warning count in the commit message body.
- [ ] **Step 2: Write the failing contract tests** in `packages/contracts/test/training-sets.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import {
  JobViewSchema, StartTrainingSetExportSchema, TrainingSetExportPayloadSchema, ipcContract, FileScopeSchema,
} from '../src/index';

describe('training set contracts', () => {
  it('accepts the trainingSet file scope', () => {
    expect(FileScopeSchema.parse({ kind: 'trainingSet', setId: crypto.randomUUID() }).kind).toBe('trainingSet');
  });
  it('refuses an unknown missingCaption value', () => {
    expect(() => StartTrainingSetExportSchema.parse({ setId: crypto.randomUUID(), directory: 'D:\\x', missingCaption: 'drop' })).toThrow();
  });
  it('parses payload v1 with withoutCaption', () => {
    const payload = { v: 1, setId: crypto.randomUUID(), setName: 'S', directory: 'D:\\x', folderName: 'S 2026-11-29 0905',
      missingCaption: 'skip', withoutCaption: 2, members: [{ fileId: crypto.randomUUID(), number: 1 }] };
    expect(TrainingSetExportPayloadSchema.parse(payload)).toEqual(payload);
  });
  // [Ruling] no path in the job view
  it('has no directory anywhere in the job view schema', () => {
    const shape = JobViewSchema.shape.trainingSetExport.unwrap().shape;
    expect(Object.keys(shape)).toEqual(['setName', 'folderName', 'exported', 'skippedUnavailable', 'skippedNoCaption']);
    expect(Object.keys(JobViewSchema.shape)).not.toContain('directory');
  });
  it('registers every training set channel', () => {
    for (const name of ['trainingSets:list', 'trainingSets:export', 'trainingSets:exportProgress',
      'jobs:showExportFolder', 'dialog:pickExportDirectory']) expect(ipcContract).toHaveProperty(name);
  });
});
```

  Extend `packages/core/test/job-view.test.ts`. A `training_set.export` job with the payload above:
  - without a result, its `trainingSetExport` is `{ setName, folderName, exported: null, … }`;
  - with an `exportResult`, it carries the counts;
  - `providerId` is null and `fileId` is null;
  - `JSON.stringify(view)` does not contain the payload's `directory` value. **[Ruling]**
- [ ] **Step 3: Run them and see them fail.** Use `pnpm --filter @assetforge/contracts test training-sets` and
  `pnpm --filter @assetforge/core test job-view`.
- [ ] **Step 4: Implement everything above.** Details:
  - `jobViewOf` sets `trainingSetExport` only for `TRAINING_SET_EXPORT_JOB`, parsing the payload with
    `TrainingSetExportPayloadSchema.safeParse`. An unreadable payload gives `{ setName: '', folderName: '', … null }`.
    Every other type gets `trainingSetExport: null`.
  - `providerFieldsOf` treats the export like a download: no provider id.
  - Every existing caller of `jobViewOf` passes `exportResult: null`. Task 2 fills it in in `job-list.ts`.
  - The stubs are `throw new Error('not implemented')` with the doc comments of their final behaviour.
  - Every channel goes into `KNOWN_CHANNELS`.
  - `labels/training-sets.ts` holds every label listed under Global Constraints, plus:
    - `trainingSetCount(n)`, `memberCount(n)`, `exportCounts(...)`;
    - `exportResultText(view)` → `<exported> exported, <n> skipped`;
    - the tooltips `Open the export folder`, `Remove the selected files from this training set`,
      `Delete this training set`.
  - The fake API answers `trainingSets:list` with an empty page, `trainingSets:exportProgress` with null and
    `trainingSets:forFile` with `[]`.
- [ ] **Step 5: Run the tests, `pnpm typecheck` and `pnpm lint`.** All pass. Lint has 0 errors and no new warnings.
- [ ] **Step 6: Commit and push** with `feat(contracts): training set channels, export payload and ports`.

---

## Task 2: Persistence (lane A)

**Files:**
- Create: `packages/persistence/src/schema/training-sets.ts`
- Modify: `packages/persistence/src/schema.ts` (re-export)
- Create: `packages/persistence/migrations/0025_training_sets.sql` (through `pnpm --filter @assetforge/persistence
  db:generate`; check that it only creates the two tables and `training_set_member_file_id_idx`, otherwise cut it down
  by hand following `docs/migrations.md`), plus the updated `migrations/meta`
- Create: `packages/persistence/src/training-set-repository.ts`
- Create: `packages/persistence/src/training-set-members.ts` (`addMembers`, `removeMembers`, `memberStates`; keeps the
  repository file under 300 lines)
- Modify: `packages/persistence/src/file-list.ts` (scope `trainingSet`, order by position)
- Modify: `packages/persistence/src/job-rows.ts` (`exportResultOf`), `packages/persistence/src/job-list.ts`
  (pass `exportResult`), `packages/persistence/src/job-repository.ts` (`setExportResult`)
- Modify: the workspace database factory that builds `WorkspaceDatabase` (`trainingSets`)
- Test: `packages/persistence/test/migration-0025.test.ts`, `packages/persistence/test/training-set-repository.test.ts`,
  `packages/persistence/test/training-set-scope.test.ts`, `packages/persistence/test/job-export-result.test.ts`,
  `packages/persistence/test/query-plans.test.ts` (extend)

**Interfaces:**
- Consumes: `TrainingSetRepository`, `JobRepository.setExportResult`, `FileScope` with `trainingSet` (Task 1), `af_fold`
  (registered function), `assetIsLive`/`fileAssetNotTrashed` (`asset-live.ts`), the caption table
  (`schema/captions.ts`).
- Produces:
  - `createTrainingSetRepository(database): TrainingSetRepository`;
  - `exportResultOf(text: string | null): TrainingSetExportResult | null`;
  - the `trainingSet` scope.

Schema:

```ts
export const trainingSet = sqliteTable('training_set', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  nameKey: text('name_key').notNull(),
  description: text('description').notNull(),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
}, (table) => [uniqueIndex('training_set_name_key_unique').on(table.nameKey)]);

export const trainingSetMember = sqliteTable('training_set_member', {
  setId: text('set_id').notNull().references(() => trainingSet.id, { onDelete: 'cascade' }),
  fileId: text('file_id').notNull().references(() => file.id, { onDelete: 'cascade' }),
  position: integer('position').notNull(),
  addedAt: text('added_at').notNull(),
}, (table) => [
  primaryKey({ columns: [table.setId, table.fileId] }),
  index('training_set_member_file_id_idx').on(table.fileId),
]);
```

- [ ] **Step 1: Write the failing migration test.** `migration-0025.test.ts` follows the pattern of
  `migration-0024.test.ts`:
  - a database at 0024 with a file row migrates to 0025;
  - both tables exist with the columns above;
  - inserting a member for an unknown file fails;
  - purging the file row (`files.purge`) deletes its member rows in the same transaction;
  - deleting a set deletes its members and never a file row.
- [ ] **Step 2: Write the failing repository tests** in `training-set-repository.test.ts`:
  - insert, then a second insert with the same `nameKey` answers `'name_taken'`; update onto a taken key answers
    `'name_taken'`;
  - `list` is ordered by name (`name_key`, then id) and searches every folded word of `query` in the name through
    `instr(af_fold(name), word) > 0`; `memberCount` is correct;
  - `addMembers`:
    - positions follow the order of `fileIds` after the highest existing position;
    - members already present are skipped and not counted in `added`;
    - with `max` exceeded by the new ones it answers `'full'` and writes nothing;
    - an unknown set answers `'missing'`;
    - `updated_at` is touched when something was added;
  - `removeMembers` answers the number removed and touches `updated_at`;
  - `get` answers `withoutCaption` (available members without a `file_caption` row) and `unavailable`;
  - `memberStates` marks the following unavailable:
    - a member in the file trash;
    - a member in a trashed asset;
    - a member that is no longer complete.
  - `setsOfFile` answers `{ id, name }` ordered by name.
- [ ] **Step 3: Write the failing scope test.** `training-set-scope.test.ts`:
  - `files:list` with `{ scope: { kind: 'trainingSet', setId } }` lists the members in `position` order;
  - a member in the file trash is listed with `deletedAt` set, and one in a trashed asset with `assetTrashed: true`;
  - a member of another set is never listed;
  - `caption: 'missing'` narrows to members without a caption;
  - `total` equals the member count;
  - combining the scope with the `asset` filter is refused by `refineFileListFilter` (already asset-with-`all` only).
- [ ] **Step 4: Write the failing job result test.** `job-export-result.test.ts`:
  - `setExportResult` on a running job stores the JSON and answers true; on a job that is not running it answers
    false;
  - `jobs.list` answers `trainingSetExport` with the counts, and `result` null;
  - `retry` clears it;
  - `exportResultOf('already_present')` and `exportResultOf('{bad')` answer null.
  - **[Ruling]** No path in the job view: the view of a job whose payload has `directory: 'D:\\secret'` serialises
    without `secret`.
- [ ] **Step 5: Extend `query-plans.test.ts`** with the plan of the `trainingSet` page query. It uses
  `training_set_member`'s primary key for `set_id` and no full scan of `file`. Pin the plan text, as the existing cases
  do.
- [ ] **Step 6: Run them and see them fail.** Use `pnpm --filter @assetforge/persistence test migration-0025` and the
  other three files.
- [ ] **Step 7: Implement.**
  - `scopeMatches` gets `case 'trainingSet'`:
    `exists (select 1 from training_set_member m where m.set_id = ? and m.file_id = file.id)`.
  - This scope does not apply `live()`, because trashed members are listed. Page order is
    `(select position from training_set_member where set_id = ? and file_id = file.id)`, then id.
  - `available` in `memberStates` = `status = 'complete'` and `deleted_at is null` and asset live and previewable
    raster (the MIME types of `PREVIEWABLE_MIME_TYPES`).
- [ ] **Step 8: Run the tests, `pnpm typecheck`, `pnpm lint` and `pnpm format:check`.**
- [ ] **Step 9: Commit and push** with `feat(persistence): training set tables, repository and file scope`.

---

## Task 3: Core use cases and the export snapshot (lane B)

**Files:**
- Modify (fill the stubs): `packages/core/src/training-sets.ts`, `packages/core/src/training-set-export.ts`,
  `packages/core/src/training-set-export-names.ts`
- Test: `packages/core/test/training-sets.test.ts`, `packages/core/test/training-set-export-start.test.ts`,
  `packages/core/test/training-set-export-names.test.ts`

**Interfaces:**
- Consumes:
  - `TrainingSetRepository`, `ExportFolders` and the `JobRepository` methods `enqueue`, `listByStatus` and `get`
    (Task 1);
  - `canCarryCaption` (contracts), `sanitizeFileName` (`file-names.ts`), `ValidationFailedError`,
    `InvalidOperationError`, `NotFoundError`;
  - `TRASHED_FILE_MESSAGE` (`file-trash.ts`).
- Produces: the stub signatures of Task 1, filled in.

Behaviour:
- **Validation.** `createTrainingSet` and `updateTrainingSet` trim the name and check 1–120 and 0–2000. Otherwise they
  raise `validation_failed` with the fixed messages. `name_taken` → `invalid_operation`,
  `TRAINING_SET_NAME_TAKEN_MESSAGE`. An unknown set → `not_found`, `This training set does not exist`.
- **`addTrainingSetFiles`.**
  - Each file is checked:
    - unknown → `not_found`;
    - not `canCarryCaption` → `TRAINING_SET_FILE_REFUSED_MESSAGE`;
    - `deletedAt` set or `assetTrashed` → `TRASHED_FILE_MESSAGE`.
  - The accepted ids go to `addMembers` with `max: MAX_TRAINING_SET_MEMBERS`. `'full'` raises `invalid_operation`,
    `TRAINING_SET_FULL_MESSAGE`, and nothing is written.
  - Per-item errors are `{ code, message }`; skipped duplicates have `error: null`.
- **`previewTrainingSetExport`.** Counts from `memberStates` (D6).
- **`startTrainingSetExport`.**
  1. Check the set and that `folders.checkDirectory(directory)` passes; it throws the directory-rule messages.
  2. Take the snapshot: available members in position order, under `skip` only those with a caption, numbered 1…n
     without gaps. `withoutCaption` is the number left out.
  3. Choose `folderName`: `exportFolderBaseName(setName, session.now())`, then attempts 1, 2, … until neither
     `<name>` nor `<name>.partial` exists in the directory, and no active `TRAINING_SET_EXPORT_JOB` (queued,
     retry_wait, running) has the same directory and `folderName` (D9). Directories are compared case-insensitively on
     win32 through `path.resolve`.
  4. Enqueue one job: lane `TRAINING_SET_EXPORT_LANE`, dedupe key `trainingSetExportDedupeKey(setId)`,
     `fileId: null`. An empty answer from `enqueue` raises `invalid_operation`, `TRAINING_SET_EXPORT_ACTIVE_MESSAGE`.
  5. A snapshot with no members is still enqueued: the job writes an empty folder and succeeds with 0 exported.
- **`exportFolderOf`** (for `jobs:showExportFolder`):
  - an unknown job → `not_found`;
  - not a succeeded export → `invalid_operation`, `NO_EXPORT_FOLDER_MESSAGE`;
  - otherwise answers `{ directory, folderName }` from the payload. The main process checks that the folder exists.

- [ ] **Step 1: Write the failing name tests** in `training-set-export-names.test.ts`:
  - `exportFolderBaseName('My set', new Date(2026, 10, 29, 9, 5))` is `My_set 2026-11-29 0905` (D10; the date is
    local time because it is built from local components).
  - A 120-character name with 4-byte characters stays at most 255 − 13 UTF-8 bytes after the date part, so
    `<base> (99).partial` fits one path segment.
  - `withCollisionSuffix('x', 1)` is `x` and `withCollisionSuffix('x', 3)` is `x (3)`.
  - `memberFileStem(7, 12)` is `0007` and `memberFileStem(7, 12345)` is `00007`.
  - `exportExtensionOf`: `image/jpeg` → `.jpg`; `image/tiff`, `image/gif` and `image/avif` → null.
- [ ] **Step 2: Write the failing use-case tests** in `training-sets.test.ts`, with an in-memory fake repository in the
  test file:
  - a duplicate name regardless of case;
  - a name of only spaces;
  - every per-item refusal message;
  - `'full'` writes nothing;
  - delete of an unknown set answers `not_found`.
- [ ] **Step 3: Write the failing start tests** in `training-set-export-start.test.ts`, with a fake `ExportFolders` and
  a fake job repository:
  - **[Ruling] Snapshot numbering.**
    - Positions 3, 5 and 9 with the member at 5 trashed give the members `[{ fileId: a, number: 1 },
      { fileId: c, number: 2 }]`.
    - Under `skip` a member without a caption is left out and counted in `withoutCaption`.
    - Under `empty` it is numbered and `withoutCaption` is 0.
    - Removing a member from the set after the enqueue does not change the stored payload.
  - **Folder collisions.**
    - When `My_set 2026-11-29 0905` exists, the name is `… (2)`.
    - When only `….partial` exists, the name is also `… (2)`.
  - **[Review Focus 3]** Two exports queued in the same minute to the same directory, by two sets whose names clean to
    the same text, get `… 0905` and `… 0905 (2)`, although neither folder exists on disk yet.
  - **Refusals.**
    - A second start of the same set while one is active answers `TRAINING_SET_EXPORT_ACTIVE_MESSAGE`.
    - A directory refused by `checkDirectory` answers its `validation_failed` message, and nothing is enqueued.
  - **The payload** carries `setName`, `missingCaption` and `directory`, and no caption text.
- [ ] **Step 4: Run them and see them fail.** Use `pnpm --filter @assetforge/core test training-set`.
- [ ] **Step 5: Implement the three files.** Use the helper `truncateToBytes` (code points, whole characters) inside
  `training-set-export-names.ts`; do not change `file-names.ts`.
- [ ] **Step 6: Run the tests, `pnpm typecheck`, `pnpm lint` and `pnpm format:check`.**
- [ ] **Step 7: Commit and push** with `feat(core): training set use cases and export snapshot`.

---

## Task 4: Core export handler and progress tracker (lane B)

**Files:**
- Modify (fill the stubs): `packages/core/src/training-set-export-handler.ts`, `packages/core/src/export-progress.ts`
- Create: `packages/core/src/training-set-export-member.ts` (writes one member; keeps the handler file small)
- Create: `packages/core/src/training-set-export-recovery.ts` (decides fresh, continue or recovered; recomputes counts)
- Test: `packages/core/test/training-set-export-handler.test.ts`, `packages/core/test/export-progress.test.ts`

**Interfaces:**
- Consumes:
  - `ExportFolders`, `TrainingImageSource`, `TrainingSetExportPayloadSchema`, `JobRepository.setExportResult`,
    `JobError`, `JobHandler` (Task 1);
  - `session.storage.isReachable()` and `session.storage.absolutePath(relativePath)`, `session.database.files.get`,
    `session.database.captions.get` (the caption repository's read of one file);
  - `memberFileStem`, `exportExtensionOf`, `PARTIAL_SUFFIX`, `TEMPORARY_SUFFIX`;
  - `errorLogLine`/`describeError`.
- Produces: `createTrainingSetExportHandler`, which answers
  `{ resourceClass: 'io', onInterrupted: 'requeue', run(job, signal) }`, and `createExportProgressTracker`.

The run, in order:
1. **Payload.** Parse it; an unreadable one is `JobError('invalid_payload')`. Use the existing code for an unreadable
   payload; if there is none, use `internal_error`.
2. **Directory.** `folders.checkDirectory(directory)`; a throw becomes `JobError('export_location_unreachable')`.
3. **Recovery** (`training-set-export-recovery.ts`):
   - `.partial` exists → continue;
   - `.partial` is missing and the final folder exists → recovered. `setExportResult` with the counts of D11, then
     return without writing;
   - neither exists → free-space check (D8: `freeBytes` < sum of the stored sizes of the snapshot →
     `JobError('export_no_space')`; null free bytes skip the check), then `createPartial`.
4. **Progress.** `progress.begin({ jobId, setId, total: members.length })`. A `signal` abort listener calls
   `markCancelling`, and a `finally` calls `progress.end(jobId)`.
5. **Members**, in number order. Before each one, `signal.throwIfAborted()`. Then:
   - Load the file:
     - when the record is missing, not complete, trashed, in a trashed asset or no longer previewable, the member is
       skipped as unavailable;
     - otherwise read its caption; if it has none and `missingCaption` is `skip`, the member is skipped without a
       caption.
   - Before reading the binary, check `session.storage.isReachable()`; false → `JobError('storage_unreachable')`.
   - Write the image:
     - **PNG, JPEG, WebP**: `copyInto` with `expectedSha256: file.sha256`. `'mismatch'` and `'source_missing'` are
       unavailable. When `copyInto` throws, re-check `isReachable()`: if it is unreachable, fail with
       `storage_unreachable`; otherwise skip the member as unavailable.
     - **TIFF, GIF, AVIF**: `images.fullRendition` → null is unavailable. A path goes through `copyInto` with
       `expectedSha256: null` as `<stem>.png`.
   - Write the text: `writeTextInto(<stem>.txt, caption ?? '')`.
   - A skipped member: `removeFromPartial` of its own names, every image extension and `.txt` (D7).
   - `progress.step(jobId)` after each member, whether it was written or skipped.
6. **Final step.**
   - `listPartial`, then remove entries matching `^\d{4,}\.(png|jpg|webp|txt)\.tmp$`. A `.tmp` with another name is
     left alone.
   - `finish`: false means the final folder appeared meanwhile → `JobError('export_location_unreachable')`.
   - Then `setExportResult`.
7. **Log lines.** An unexpected throw from a port writes `errorLogLine('Training set export failed unexpectedly',
   { job: job.id }, describeError(cause))` before it is wrapped. Expected outcomes write nothing.

- [ ] **Step 1: Write the failing tracker tests** in `export-progress.test.ts`:
  - `current()` is null before `begin`;
  - `step` increments `done`;
  - `markCancelling` sets `cancelling`;
  - `end` of another job id changes nothing, and `end` of the job returns null.
- [ ] **Step 2: Write the failing handler tests** in `training-set-export-handler.test.ts`, with an in-memory
  `ExportFolders` fake that models folders, files and `.tmp` names, a fake image source and a fake session:
  - **The happy path.** Members of PNG, JPEG and TIFF types are written as `0001.png`, `0002.jpg` and `0003.png`, each
    with a `.txt`. `finish` is called last, and the result counts are right.
  - **[Ruling] Recovery of the final rename.**
    - Only the final folder exists → no write, no `createPartial`, `setExportResult` with
      `exported` = image files present, `skippedNoCaption` = `withoutCaption`, `skippedUnavailable` = the rest.
    - `.partial` exists → no `createPartial`, no free-space check, every member is rewritten into it.
    - Neither exists → `createPartial`, then members from number 1.
  - **Captions.**
    - The caption is read when the member is written: a caption changed between the enqueue and the run is written
      in its new form.
    - A caption removed meanwhile under `skip` counts in `skippedNoCaption`, and its old files from an earlier run are
      removed (D7).
  - **[Review Focus 1]**
    - A `.partial` holding `0002.png.tmp` from a crash and an unrelated `notes.tmp` ends with `0002.png.tmp` removed
      and `notes.tmp` untouched.
    - The final folder never contains a name ending in `.tmp` that the job produced.
  - **[Review Focus 2]**
    - A missing binary with reachable storage → the member is skipped, and the run succeeds.
    - `isReachable()` false → the run fails with `storage_unreachable`, no `finish` and no `setExportResult`.
    - The retry continues into the same `.partial` folder.
  - **[Review Focus 4]**
    - Aborting the signal while `fullRendition` is waiting stops the run: the signal's reason is thrown, there is no
      `finish`, and the `.partial` folder is left in place.
    - `progress.current()` answers `cancelling: true` during the wait and null afterwards.
    - A port throwing inside a member also leaves `current()` null.
  - **[Review Focus 5]** Under `empty`, a member without a caption gets `writeTextInto(..., '')`, and a caption with
    `\n` is passed through unchanged. The byte level is pinned in Task 5.
  - **Run-time refusals.**
    - `checkDirectory` throwing → `export_location_unreachable`.
    - Free bytes below the snapshot size on a fresh run → `export_no_space`, and `createPartial` is never called.
  - **The hash check.** A checksum mismatch → the member counts as unavailable, and no `<n>.*` file stays.
- [ ] **Step 3: Run them and see them fail.** Use `pnpm --filter @assetforge/core test training-set-export-handler`.
- [ ] **Step 4: Implement the four files.**
- [ ] **Step 5: Run the tests, `pnpm typecheck`, `pnpm lint` and `pnpm format:check`.**
- [ ] **Step 6: Commit and push** with `feat(core): training set export job with recovery and progress`.

---

## Task 5: Main adapters: directory rule, export folder, image source, directory memory (lane C)

**Files:**
- Create: `apps/desktop/src/main/chosen-directory.ts` (the shared rule, extracted from `backup-location.ts`)
- Modify: `apps/desktop/src/main/backup-location.ts` (delegates; no behaviour change)
- Create: `apps/desktop/src/main/export-folder.ts` (Electron-free `ExportFolders`)
- Create: `apps/desktop/src/main/training-image-source.ts` (`TrainingImageSource` on `PreviewService.get({ size: 'full' })`)
- Modify: `apps/desktop/src/main/import-directory.ts` (`rememberDirectory`)
- Test: `apps/desktop/test/chosen-directory.test.ts`, `apps/desktop/test/export-folder.test.ts`,
  `apps/desktop/test/training-image-source.test.ts`, `apps/desktop/test/import-directory.test.ts` (extend);
  `apps/desktop/test/backup-location.test.ts` must pass unchanged

**Interfaces:**
- Consumes: `ExportFolders`, `TrainingImageSource` (Task 1); `ValidationFailedError`; the location messages of
  `contracts/src/backup.ts` (`LOCATION_NOT_WRITABLE_MESSAGE`, `LOCATION_IN_WORKSPACE_MESSAGE`,
  `LOCATION_IN_APP_DATA_MESSAGE`); `NO_SPACE_CODES` and `nearestFreeBytes` (`backup-target.ts`).
- Produces:

```ts
// chosen-directory.ts
export interface ForbiddenRoots { workspaceRoots: readonly string[]; userDataPath: string }
export function validateDirectoryRule(candidate: string, roots: ForbiddenRoots): Promise<string>; // the realpath
export function isSameOrInside(path: string, folder: string): boolean;   // moved here, re-exported by backup-location.ts
// export-folder.ts
export function createExportFolders(options: { roots: () => ForbiddenRoots }): ExportFolders;
// training-image-source.ts
export function createTrainingImageSource(previews: Pick<PreviewService, 'get'>): TrainingImageSource;
// import-directory.ts – on ImportDirectoryMemory
rememberDirectory(directory: string): void;   // best effort, never throws
```

- [ ] **Step 1: Write the failing directory-rule tests. [Ruling]** In `chosen-directory.test.ts`, with temporary
  folders:
  - a missing folder answers `LOCATION_NOT_WRITABLE_MESSAGE`;
  - a folder inside a workspace root, also through a junction or symlink to it, answers `LOCATION_IN_WORKSPACE_MESSAGE`;
  - a folder inside `userData` answers `LOCATION_IN_APP_DATA_MESSAGE`;
  - a writable folder answers its realpath and leaves no `.assetforge-probe-*` file.

  `backup-location.test.ts` runs unchanged as the guard that the backup behaviour did not move.
- [ ] **Step 2: Write the failing export-folder tests** in `export-folder.test.ts`:
  - **[Ruling] Never overwriting.**
    - `createPartial` on an existing `.partial` answers false and leaves its content.
    - `finish` onto an existing final folder answers false and changes neither folder.
    - `copyInto` and `writeTextInto` reject a `name` holding a path separator or `..`, so nothing is written outside
      the `.partial` folder.
    - `removeFromPartial` ignores names with a separator.
  - **Checksum.**
    - `copyInto` with a wrong `expectedSha256` answers `'mismatch'` and leaves neither `<name>` nor `<name>.tmp`.
    - With the right one it answers `'written'`, the bytes are identical, and a second call replaces `<name>`
      (the one allowed replace inside `.partial`).
    - A missing source answers `'source_missing'`.
    - An abort stops the stream and removes the `.tmp`.
  - **[Review Focus 5]** `writeTextInto` with `'a\nb\tü'` writes exactly `Buffer.from('a\nb\tü', 'utf8')`: no BOM and
    no `\r`. With `''` it writes a 0-byte file.
  - **[Review Focus 1]** `listPartial` lists `.tmp` names, so the handler can remove its own.
  - **[Ruling] Directory rule.** `checkDirectory` uses `validateDirectoryRule` with the roots answered at call time,
    so a workspace added after the enqueue is refused at run time.
  - **Free bytes.** `freeBytes` answers null when the folder cannot be measured.
- [ ] **Step 3: Write the failing image-source tests** in `training-image-source.test.ts`:
  - `fullRendition` asks the preview service for `{ sha256, sourcePath, size: 'full' }` and answers its path or null;
  - a throw becomes null;
  - an aborted signal rejects with its reason.
- [ ] **Step 4: Extend `import-directory.test.ts`.** `rememberDirectory('D:\\exports')` followed by `current()` answers
  that folder. A second instance on `export-directory.json` does not see the import memory.
- [ ] **Step 5: Run them and see them fail.** Use `pnpm --filter @assetforge/desktop test chosen-directory` and the
  other files.
- [ ] **Step 6: Implement.**
  - Move `realpathOrNull`, `realpathOrSelf`, `probeWritable` and `isSameOrInside` into `chosen-directory.ts`.
    `validateChosenDirectory` in `backup-location.ts` becomes a call to `validateDirectoryRule` with its
    `LocationContext`, with the same messages and the same order of checks.
  - Every write in `export-folder.ts` goes through `fs/promises`, streams with `pipeline` and a `createHash('sha256')`
    transform, and renames `.tmp` onto its final name. `finish` uses `rename` only after an `lstat` shows no final
    folder; an `EEXIST`/`ENOTEMPTY`/`EPERM` from `rename` answers false.
- [ ] **Step 7: Run the tests, `pnpm typecheck`, `pnpm lint` and `pnpm format:check`.**
- [ ] **Step 8: Commit and push** with `feat(desktop): shared directory rule and export folder adapter`.

---

## Task 6: Main handlers, lane limit and the export folder action (lane C)

**Files:**
- Create: `apps/desktop/src/main/training-set-handlers.ts`
- Modify: `apps/desktop/src/main/lane-limits.ts` (`exportLaneLimit`)
- Modify: `apps/desktop/src/main/host-actions.ts` (`HostActions.openFolder`, `Dialogs.pickExportDirectory`)
- Modify: `apps/desktop/src/main/electron-dialogs.ts` (`pickExportDirectory` with the export memory)
- Create: `apps/desktop/src/main/export-folder-action.ts` (`jobs:showExportFolder`)
- Test: `apps/desktop/test/training-set-handlers.test.ts`, `apps/desktop/test/lane-limits.test.ts` (extend),
  `apps/desktop/test/export-folder-action.test.ts`, `apps/desktop/test/electron-dialogs.test.ts` (extend, if it exists;
  otherwise in `export-folder-action.test.ts` with a fake `showOpenDialog`)

**Interfaces:**
- Consumes:
  - from core: the use cases, `exportFolderOf` and `ExportProgressTracker` (Task 1 stubs, so tests use fakes);
  - `ExportFolders` (Task 5), `WorkspaceManager.read`/`exclusive`, `JobHost` (`wake`);
  - `markJobsChanged` (`job-handlers.ts`).
- Produces:

```ts
export interface TrainingSetHandlerDependencies {
  manager: WorkspaceManager; jobs: JobHost; folders: ExportFolders; progress: ExportProgressTracker;
}
export function createTrainingSetHandlers(dependencies: TrainingSetHandlerDependencies): Pick<IpcHandlers, TrainingSetChannel>;
export function exportLaneLimit(): LaneLimit;            // io + TRAINING_SET_EXPORT_LANE → 1, otherwise undefined
export function createShowExportFolder(dependencies: { manager: WorkspaceManager; host: Pick<HostActions, 'openFolder'>; isDirectory: (path: string) => Promise<boolean> }): IpcHandlers['jobs:showExportFolder'];
// host-actions.ts
openFolder(absolutePath: string): Promise<void>;          // rejects when shell.openPath answers an error text
// Dialogs
pickExportDirectory(): Promise<string | null>;
```

Channel routing:
- Reads through `manager.read`: `list`, `get`, `forFile` and `previewExport`.
- Writes through `manager.exclusive`: `create`, `update`, `delete`, `addFiles`, `removeFiles` and `export`. After
  `export`, call `jobs.wake()` and `markJobsChanged`, as `caption-handlers.ts` does.
- `trainingSets:exportProgress` answers `progress.current()` without the queue, also without a workspace.

- [ ] **Step 1: Write the failing handler tests** in `training-set-handlers.test.ts`, with a fake manager that records
  which of `read`/`exclusive` ran and with fake core functions injected through the dependencies:
  - every channel goes through the right queue;
  - `exportProgress` answers null without an open workspace and never calls the manager;
  - `export` wakes the job host once.
- [ ] **Step 2: Write the failing lane test.** `exportLaneLimit()('io', TRAINING_SET_EXPORT_LANE)` is 1, while
  `('io', 'example.com')` and `('local_gpu', TRAINING_SET_EXPORT_LANE)` are undefined.
- [ ] **Step 3: Write the failing show-folder tests** in `export-folder-action.test.ts`:
  - a job whose folder exists → `openFolder(join(directory, folderName))`;
  - a folder that is gone → `invalid_operation`, `EXPORT_FOLDER_GONE_MESSAGE`, and `openFolder` is never called;
  - `openFolder` rejecting → `invalid_operation`, `EXPORT_FOLDER_GONE_MESSAGE`;
  - the request carries only `jobId`.
- [ ] **Step 4: Write the failing picker test.** `pickExportDirectory` passes the remembered folder as `defaultPath`
  and remembers the chosen folder; on a cancel it remembers nothing.
- [ ] **Step 5: Run them and see them fail.** Use `pnpm --filter @assetforge/desktop test training-set-handlers` and
  the other files.
- [ ] **Step 6: Implement.** `openFolder` in the Electron host actions in `composition.ts` calls `shell.openPath` and
  rejects on a non-empty answer. That is the only Electron line; the wiring itself is Task 9.
- [ ] **Step 7: Run the tests, `pnpm typecheck`, `pnpm lint` and `pnpm format:check`.**
- [ ] **Step 8: Commit and push** with `feat(desktop): training set channels and export folder action`.

---

## Task 7: Renderer: Training sets screen and export dialog (lane D)

**Files:**
- Modify: `apps/desktop/src/renderer/src/nav.ts` (`{ name: 'trainingSets'; id?: string }`)
- Modify: `apps/desktop/src/renderer/src/components/AppShell.tsx` (section `trainingSets` after `prompts`, icon from
  `lucide-react`, for example `Images`)
- Modify: `apps/desktop/src/renderer/src/components/WorkspaceShell.tsx` (renders the screen; navigation asks the leave
  guard)
- Create: `apps/desktop/src/renderer/src/screens/TrainingSetsScreen.tsx` (list with search and `New`)
- Create: `apps/desktop/src/renderer/src/components/TrainingSetView.tsx` (name and description through `CommitInput`,
  counts, `Export`, `Delete` through `ConfirmDialog`, `FileBrowser` over the scope `trainingSet` with the caption
  filter, selection bar with `Remove from set`, progress through `CountProgressView` with `Cancel` → `jobs:cancel`)
- Create: `apps/desktop/src/renderer/src/components/NewTrainingSetDialog.tsx`
- Create: `apps/desktop/src/renderer/src/components/ExportTrainingSetDialog.tsx`
- Create: `apps/desktop/src/renderer/src/use-training-set-export.ts` (polls `trainingSets:exportProgress` every
  500 ms while the view is shown, one request at a time, a failed poll keeps the last value; like `import-progress.ts`)
- Test: `apps/desktop/test/renderer/training-sets-screen.test.tsx`, `apps/desktop/test/renderer/export-training-set-dialog.test.tsx`

**Interfaces:**
- Consumes: the channels of Task 1 through the preload API; `FileBrowser` (scope `trainingSet`), `SearchField`,
  `usePagedList`, `PageFailure`, `ConfirmDialog`, `CountProgressView`, `CommitInput`, `isReadOnlyFile`,
  `FileDetailDialog`, `labels/training-sets.ts`.
- Produces:

```ts
export function TrainingSetsScreen(props: { setId?: string; onOpenSet(id: string | null): void }): JSX.Element;
export function ExportTrainingSetDialog(props: { setId: string; onClose(): void; onStarted(jobId: string): void }): JSX.Element;
export function useTrainingSetExport(setId: string, active: boolean): TrainingSetExportProgress;
```

Behaviour:
- The dialog:
  - `Choose folder` calls `dialog:pickExportDirectory` and shows the chosen path read-only. The path is displayed
    only; it is never stored in the renderer beyond the dialog.
  - `Files without a caption` is a radio pair, `Skip` (default) and `Export with an empty text`.
  - The counts come from `trainingSets:previewExport`; under `empty`, exportable is `exportable + withoutCaption`.
  - `Export` is disabled without a folder or with 0 files to export.
  - A refusal shows its message in the dialog.
- In the set view:
  - `Export` is disabled while the progress shows this set.
  - Unavailable members are read-only through `isReadOnlyFile`, and their menu offers only Details.
  - `Remove from set` sends `trainingSets:removeFiles` and reloads through the key.

- [ ] **Step 1: Write the failing screen tests** in `training-sets-screen.test.tsx`, against `fake-api.ts`:
  - the list shows name and member count, and the search sends `query` after the debounce;
  - `New` creates a set and opens it, and a duplicate name shows `A training set with this name already exists`;
  - renaming in place sends `trainingSets:update`;
  - `Delete` asks through `ConfirmDialog` and then returns to the list;
  - `Remove from set` sends the selected ids;
  - while `exportProgress` answers this set, the view shows `<done> of <total>` and `Cancel`, which sends
    `jobs:cancel` with the job id;
  - the screen has no explanatory paragraph: every text node is a label from `labels/training-sets.ts` or data.
- [ ] **Step 2: Write the failing dialog tests** in `export-training-set-dialog.test.tsx`:
  - a cancelled picker keeps `Export` disabled;
  - the chosen folder enables `Export`;
  - the counts switch with the `Files without a caption` choice;
  - the start sends `{ setId, directory, missingCaption }`;
  - `This training set is already being exported` is shown in the dialog.
- [ ] **Step 3: Run them and see them fail.** Use `pnpm --filter @assetforge/desktop test training-sets-screen`.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run the tests, `pnpm typecheck`, `pnpm lint` and `pnpm format:check`.** `test/theme.test.ts` must pass.
- [ ] **Step 6: Commit and push** with `feat(renderer): training sets screen and export dialog`.

---

## Task 8: Renderer integrations: add picker, detail dialog, Jobs row (lane E)

**Files:**
- Create: `apps/desktop/src/renderer/src/components/AddToTrainingSetDialog.tsx` (`SearchPicker` over
  `trainingSets:list`, `New training set` inline, result through `ResultStrip`)
- Create: `apps/desktop/src/renderer/src/use-add-to-training-set.ts`
- Modify: `apps/desktop/src/renderer/src/file-actions.ts` (`onAddToTrainingSet` in `FileActionContext`; offered when
  `canCarryCaption(file)` and not `isReadOnlyFile(file)`)
- Modify: `apps/desktop/src/renderer/src/components/AssetFilesTab.tsx`,
  `apps/desktop/src/renderer/src/screens/InboxScreen.tsx` and `apps/desktop/src/renderer/src/screens/GalleryFiles.tsx`
  (a selection-bar button and the menu item)
- Modify: `apps/desktop/src/renderer/src/components/FileDetailDialog.tsx` (action in the More menu)
- Create: `apps/desktop/src/renderer/src/components/FileTrainingSets.tsx` (the sets of a file as links, in the details
  column)
- Modify: `apps/desktop/src/renderer/src/components/JobTable.tsx` (type label `Export training set`, set name, counts
  from `trainingSetExport`, `Show in folder` for a succeeded export)
- Test: `apps/desktop/test/renderer/add-to-training-set.test.tsx`, `apps/desktop/test/renderer/file-training-sets.test.tsx`,
  `apps/desktop/test/renderer/jobs-screen.test.tsx` (extend)

**Interfaces:**
- Consumes: `trainingSets:list`, `create`, `addFiles` and `forFile`, `jobs:showExportFolder` (Task 1); `SearchPicker`,
  `ResultStrip`, `isReadOnlyFile`, `canCarryCaption`; navigation to `{ name: 'trainingSets', id }` through a callback
  prop, so this lane never edits `WorkspaceShell.tsx` (Task 7 owns it).
- Produces:

```ts
export function AddToTrainingSetDialog(props: { fileIds: readonly string[]; onClose(): void; onAdded?(result: AddTrainingSetFilesResult): void }): JSX.Element;
export function FileTrainingSets(props: { fileId: string; onOpenSet?(setId: string): void }): JSX.Element | null;
// FileActionContext
onAddToTrainingSet?(): void;
```

- [ ] **Step 1: Write the failing picker tests** in `add-to-training-set.test.tsx`:
  - choosing a set sends `addFiles` with the given ids;
  - `New training set` with a name creates the set and adds the files to it;
  - refused items are listed in the result strip with their messages;
  - `This training set cannot take more files` is shown in the dialog, and the dialog stays open.
- [ ] **Step 2: Write the failing menu tests.**
  - The file menu offers `Add to training set` for a complete PNG.
  - It does not offer it for a video, an SVG, a pending file, a file in the trash or a file of a trashed asset.
  - The selection bars of the inbox, the Files tab and the gallery file view show the button.
- [ ] **Step 3: Write the failing detail-dialog test** in `file-training-sets.test.tsx`:
  - the details column lists the names from `trainingSets:forFile`;
  - a click calls `onOpenSet`;
  - with no sets it renders nothing.
- [ ] **Step 4: Extend `jobs-screen.test.tsx`.**
  - A `training_set.export` row shows `Export training set` and the set name.
  - Once succeeded, it shows the counts and `Show in folder`, which sends `jobs:showExportFolder { jobId }` and
    nothing else.
  - A failed `Show in folder` shows `The export folder no longer exists`.
  - **[Ruling] No path in the job view.** The row renders no text from outside `trainingSetExport` and the shared
    fields; the fixture's `directory` never appears in the DOM.
- [ ] **Step 5: Run them and see them fail.** Use `pnpm --filter @assetforge/desktop test add-to-training-set` and the
  other files.
- [ ] **Step 6: Implement.**
- [ ] **Step 7: Run the tests, `pnpm typecheck`, `pnpm lint` and `pnpm format:check`.**
- [ ] **Step 8: Commit and push** with `feat(renderer): add to training set, sets of a file, export job row`.

---

## Task 9: Integration: wiring, end-to-end tests, ReadMe and backlog

Runs after lanes A–E are merged into the branch, resolving conflicts in `index.ts` files only.

**Files:**
- Modify: `apps/desktop/src/main/job-host.ts`:
  - register `[TRAINING_SET_EXPORT_JOB]: createTrainingSetExportHandler({ session, folders, images, progress, effects:
    feed })` in `workspaceHandlers`;
  - add `exportFolders`, `trainingImages` and `exportProgress` to `JobHostDependencies`.
- Modify: `apps/desktop/src/main/composition.ts`:
  - one `createExportProgressTracker()`, `createExportFolders({ roots })` with the roots of `forbiddenRootsOf`,
    `createTrainingImageSource(previews)`;
  - the export memory on `export-directory.json`;
  - `exportLaneLimit` combined with the existing lane limits.
- Modify: `apps/desktop/src/main/workspace-handlers.ts`: `createTrainingSetHandlers`, `jobs:showExportFolder` and
  `dialog:pickExportDirectory`.
- Modify: `apps/desktop/src/renderer/src/components/WorkspaceShell.tsx`, only when Task 7 and Task 8 left the
  `onOpenSet` callbacks unconnected.
- Modify: `ReadMe.md`:
  - a training-set passage after the image captions in §6.1;
  - the "Implemented so far" paragraph: replace "the training-set export that uses them is not built" with the built
    state;
  - the "Not built" lines: what the design's Non-goals list.
- Modify: `docs/backlog.md`:
  - replace the "Training-set export" bullet with a section "Training sets" holding the leftovers and the manual
    checks (below);
  - update the order note of the duplicate check, which now comes next.
- Test: `apps/desktop/test/training-set-export-flow.test.ts`, `apps/desktop/test/jobs-ipc.test.ts` (extend),
  `apps/desktop/test/preload.test.ts` (unchanged, must pass)

**Interfaces:**
- Consumes: everything above.
- Produces: no new interface.

- [ ] **Step 1: Write the failing end-to-end test** in `training-set-export-flow.test.ts`. It uses a real workspace in
  a temporary folder, the real persistence, the scheduler and the real `export-folder.ts`, and a fake image source
  that copies a fixture PNG:
  - import three files (PNG, JPEG, TIFF), add them to a set, give two a caption, export under `skip`;
  - once the job succeeds, the final folder has `0001.png` + `.txt` and `0002.jpg` + `.txt`, and no `.partial` or
    `.tmp` remains;
  - the result is `{ exported: 2, skippedUnavailable: 0, skippedNoCaption: 1 }`.
  - **[Ruling] Recovery of the final rename.** Stop the scheduler after the final rename but before the job is
    finished: the handler throws from a test hook in `setExportResult`, and the job row is set back to `running`.
    On the next open the requeued job succeeds without writing, with the same counts.
  - **The trash.** A member trashed after the enqueue is counted in `skippedUnavailable`.
  - **The pause gate.** An export failing three times with `storage_unreachable` never appears in
    `jobs:summary.pausedHosts` and is not listed under `providerRemoved: true` of `jobs:list`.
  - **Concurrency.** Two exports of different sets run one after the other: never two `running` at the same time.
  - **The dedupe key.** A second `trainingSets:export` of the same set while the first is queued answers
    `This training set is already being exported`.
- [ ] **Step 2: Extend `jobs-ipc.test.ts`.**
  - `jobs:showExportFolder` on a succeeded export calls the fake `openFolder` with the joined path.
  - On a download job it answers `This job has no export folder`.
  - **[Ruling]** The `jobs:list` answer for the export contains no `directory` value.
- [ ] **Step 3: Run them and see them fail.**
- [ ] **Step 4: Wire everything up** as listed under Files.
- [ ] **Step 5: Update `ReadMe.md` and `docs/backlog.md`.** The new section "Training sets" in the backlog holds:
  - **Leftovers:**
    - reordering members;
    - captions per set;
    - a trigger word;
    - other trainer layouts;
    - ZIP output;
    - export of videos;
    - continuing an export without rewriting the members already written;
    - a size check of converted members against the 8192 px cap.
  - **Manual checks:**
    - export a set to a NAS folder and train once with ai-toolkit;
    - cancel an export and retry it;
    - quit during an export and start again;
    - `Show in folder` after the folder was moved;
    - an export target on a USB drive that is unplugged during the run.
- [ ] **Step 6: Run all four checks.** `pnpm typecheck`, `pnpm lint` (0 errors, no new warnings), `pnpm format:check`
  and `pnpm test`.
- [ ] **Step 7: Commit and push** with `feat: wire training sets and their export; sync ReadMe and backlog`.

---

## Self-review

- **Spec coverage.** Each part of the design maps to a task:

| Design part | Tasks |
| --- | --- |
| Tables and migration `0025` | 2 |
| Membership rules (raster, live, duplicates skipped, 5000 and 1000, several sets, trashed members kept, purge cascade, delete without trash) | 2, 3 |
| Every channel | 1, 6 |
| The `trainingSet` scope with the caption filter | 2 |
| `previewExport` | 3 |
| Job type, class, lane and limit | 1, 6, 9 |
| Dedupe and requeue | 3, 4 |
| Payload snapshot | 3 |
| `folderName` with suffixes | 3 |
| Directory rule at enqueue and at run time | 3, 4, 5 |
| `.partial` and the final rename | 4, 5 |
| Numbering, streaming with the checksum, renditions, `.txt` without BOM, `.tmp` and rename | 3, 4, 5 |
| Gaps after the snapshot | 4 |
| Free space | 4 |
| `storage_unreachable` with retry | 1, 4 |
| The result | 1, 2, 4 |
| Jobs row with `Show in folder` | 8 |
| Progress and cancel | 4, 6, 7 |
| Log lines | 4 |
| Navigation entry, screen and set view | 7 |
| `Add to training set` everywhere | 8 |
| Export dialog with the remembered folder | 5, 6, 7 |
| The sets of a file in the detail dialog | 8 |
| Labels | 1 |

  Every ruling has a test: size cap (4, via rendition), byte count (3, 4), recovery (4, 5, 9), caption at write time
  (4), concurrency (6, 9), changes during the export (4, 9), the progress channel (4, 6), paths over IPC (1, 2, 8, 9),
  the directory rule (5), overwriting (5), the order of members (2).
- **Step scan.** Every task opens with a failing test and ends with a commit and push. No step says "add tests later"
  or "handle edge cases" without naming them.
- **Type consistency.**
  - `TrainingSetExportResult` is defined once in contracts and used by `setExportResult`, `exportResultOf`,
    `JobViewDetails` and the handler.
  - The lane and dedupe helpers live in `job-payloads.ts` only.
  - `ExportFolders` targets are always `{ directory, folderName, name? }`.
  - `FileScope` `trainingSet` carries `setId` everywhere.
  - The progress shape is `TrainingSetExportProgressSchema` in the contract, the tracker and the hook.
- **Review focus.** Each of the five failure modes has a marked test: 1 in Tasks 4 and 5, 2 in Task 4, 3 in Task 3,
  4 in Task 4, 5 in Tasks 4 and 5.
- **Proportion.** Nine tasks for two tables, eleven channels, one job type and three screens. The handler is split
  into member, recovery and handler files so each stays under the size guide. No new dependency, no new adapter kind,
  no change to existing behaviour beyond the extracted directory rule, which the unchanged backup tests guard.

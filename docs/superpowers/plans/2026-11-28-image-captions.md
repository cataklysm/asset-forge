# Image captions — implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan. Read
> "Rulings" first: they settle where the spec leaves a choice or where the code and the spec disagree.

**Goal:** Store one prose caption per raster image file, let a vision provider write captions for many files through the
job queue without ever touching a hand-written caption (a proposal instead), and let the owner write, review and
correct captions by hand.

**Architecture:** Persistence owns two tables (caption, caption proposal) and decides every write in one transaction
through a new `CaptionRepository` port; a `CaptionTargetReader` mirrors the analysis target reader. Core owns the job
type `vision.caption_file` (handler, enqueue, preview, use cases) and widens the vision lane helpers to both vision job
types. Desktop main exposes the `captions:*` channels, seeds the third prompt purpose and keeps the last Image to
prompt answer in memory; the renderer adds the caption section, review dialog, start dialog, marker, filter and
settings list.

**Spec:** `docs/superpowers/specs/2026-11-28-image-captions-design.md`

## Global Constraints

Copied verbatim from the task:

- Everything in the repository is English. No attribution lines in commits. One commit per task.
- Tests never call the network except the in-process mock provider (docker/mock-provider); never anything on host port
  11434, never a real provider; test keys are the literals `test-key-not-real` and `test-key-not-real-2`. Never launch
  the app or open a real dialog/browser.
- Error messages forwarded to the renderer are fixed texts without cause, path, URL, file name or credential; no
  caption text in a log line, job payload or job error.
- Renderer: no explanatory text in the layout (tooltips only), buttons only through the constants in `ui.ts`, colours
  only through tokens, labels in `labels/`; `test/theme.test.ts` must stay green.
- Checks that must pass at the end of every lane: `pnpm typecheck`, `pnpm lint` (0 errors, at most 783 warnings),
  `pnpm format:check`, `pnpm -r --no-bail test`, `pnpm --filter @assetforge/desktop build`.
- A job must never replace or remove a caption whose origin is `manual`.
- `DERIVED_DATA_VERSION` stays 3; the search index is unchanged.

Spec values used below (verbatim from the spec):

- `CAPTION_TEXT_MAX` 8000; text 1–8000 after the trim; control characters other than line feed and tab removed.
- Origins `ai` | `manual`; an empty save removes the caption.
- Job type `vision.caption_file`, resource class `local_gpu`, payload v1; job result `already_captioned`; an answer
  empty after cleaning fails as `invalid_response`; trashed or purged fails as `file_unavailable`.
- Preview counts `toCaption`, `toReplace`, `toPropose`, `alreadyCaptioned`, `alreadyQueued`, `notAnalysable`.
- Messages `This caption was changed in the meantime`, `Run Image to prompt again`, `Discard the unsaved changes?`.
- Renderer labels `Caption`, `Save`, `AI`, `Manual`, `Generate`, `Review caption`, `Accept`, `Discard`,
  `Replace existing captions`, `Caption all`, `Any`, `Missing`, `Present`, `Proposal`, `Describe image`,
  `Save as caption`.
- Built-in caption prompt: `Describe this image in one paragraph of plain prose: the subject, what it is doing,
  clothing, setting, lighting and composition. Do not use lists, headings or quotation marks, and do not start with
  "This image".`

Repository rules: `docs/code-style.md` (one purpose per function, about 40 lines; about 300 code lines per file; a doc
comment with `@param`/`@returns` on every function; names written out; `index.ts` only re-exports; no nested async
function); `pnpm format` before every commit; hand-written migrations follow `docs/migrations.md`.

## Review Focus

1. **A job never touches a manual caption.** Pinned by `caption-repository.test.ts` "applyJobResult with force on a
   manual caption writes only the proposal" (P2) and core `caption-handler.test.ts` "a manual caption that appears
   while the job waits is kept" (C2).
2. **Lost update in the editor.** `saveManual` with a stale `baseUpdatedAt` writes nothing and answers `changed`, and a
   save in the same millisecond still yields a strictly newer `updatedAt`. Pinned by `caption-repository.test.ts`
   "saveManual refuses a stale base" and "two saves in one millisecond get distinct updatedAt" (P2).
3. **Proposal invariant.** A proposal exists only while the caption is `manual`: remove, accept and `saveAi` delete it
   in the same transaction; an edit of the manual caption keeps it. Pinned by `caption-repository.test.ts` "every write
   that leaves no manual caption deletes the proposal" (P2) and `captions-ipc.test.ts` in Integration (I1).
4. **Both vision job types in the lane helpers.** `jobs:waitingByProvider` counts both, `jobs:reroute` moves both in one
   transaction and puts the chosen model into both payloads, `providers:delete` is refused for either. Pinned by
   `job-repository.test.ts` "rerouteWaiting moves several types in one transaction" (T0) and core `job-lanes.test.ts`
   "reroute rewrites analysis and caption payloads" (C4).
5. **No caption text where it must not be.** The payload carries no caption text; a failing job's error is a fixed
   code; the kept Image to prompt text never crosses back from the renderer. Pinned by `caption-handler.test.ts`
   "the stored payload and the job error hold no answer text" (C2) and main `kept-description.test.ts` "saveDescribed
   stores only the kept text" (M2).

## Rulings

1. **Migration number.** The newest migration is `0021_workspace_lineage`. The contract step uses the next free number
   on `origin/main` at build time (`0022` unless another session merged one; then the next). Run `db:generate`, then
   cut the SQL down by hand to the two `CREATE TABLE` statements and their indexes if Drizzle also wants to rebuild
   other tables (`docs/migrations.md`); the meta snapshot stays as generated.
2. **Job repository takes several types.** `waitingByLane`, `latestPayloadOfLane`, `countActiveInLane`,
   `rerouteWaiting` and `assignLane` change `type: string` to `types: readonly string[]`, and `rewrite` becomes
   `(payload: unknown, type: string) => unknown` (`| null` for `assignLane`). One reroute of both vision types stays one
   transaction. The contract step changes the port, the SQLite implementation (`inArray`), the in-memory fake and the
   core callers (still passing `[ANALYZE_FILE_JOB]`); the core lane widens the callers to both types.
3. **Shared caption rules live in contracts.** `packages/contracts/src/captions.ts` holds `CAPTION_TEXT_MAX`,
   `cleanCaptionText`, `canCarryCaption`, the schemas and the fixed messages, fully implemented and tested in the
   contract step, because persistence, core, main and renderer all need them.
4. **Caption filter `missing`** matches files with a previewable MIME type, status `complete` and no caption row;
   `present` matches files with a caption row. Scope (live or trash) is decided by the existing scope rule, not by the
   caption filter.
5. **Preview takes `providerId` without using it for counts.** It is resolved like `analysis:preview` (none at all
   `provider_not_configured`, unknown `not_found`) so the dialog gate and errors match; the counts depend only on the
   target and `force` (no fingerprint).
6. **The handler checks before the request.** Besides the decision in the storing transaction (spec), the handler reads
   the caption before reading the image: without `force` and with a caption present it succeeds with
   `already_captioned` and sends nothing (anti-goal: never repeat a request for a file that already has what the start
   asked for). With `force` it always sends.
7. **`updatedAt` is strictly increasing per file.** A write whose `now` is not after the stored `updatedAt` stores the
   stored value plus 1 ms, so `baseUpdatedAt` (string equality) can never accept a second save of the same
   millisecond.
8. **Kept Image to prompt text.** One slot in main (`kept-description.ts`): the last successful `analysis:describe`
   answer with file id, provider name, model and prompt name. A new describe request empties it when it starts;
   `cancelAll` and `block` (every workspace lifecycle step) empty it; `captions:saveDescribed` does not consume it.
   `DescribeRequest` gains `providerName` and `promptName`. The describe cut at `MAX_PROMPT_TEXT` 4000 stays; the saved
   text is cleaned with `cleanCaptionText`, and an empty result answers `Run Image to prompt again`.
9. **`lastUsed.caption`.** The stored file and the `analysisPrompts:list` schema take `caption` as optional and
   nullable (spec: optional); the store always answers it (`null` when nothing was used). The file version stays.
10. **Start dialog is a sibling.** `CaptionStartDialog.tsx` shares `PreviewFailure` and the gates with
    `AnalysisStartDialog.tsx` (exported from there) instead of growing that file past the size guide. It preselects
    the entry's Image to prompt model (`useProviderChoice('image_prompt', ...)`).
11. **Fixed messages added by this plan.** `This file cannot carry a caption` (`invalid_operation`, not previewable or
    not complete), `The file has no caption proposal` (`not_found`), `The caption proposal is out of date`
    (`invalid_operation`, `createdAt` mismatch); the trash reuses `TRASHED_FILE_MESSAGE` (`The file is in the trash`).
12. **Acceptance tests over real persistence belong to Integration**, because they need the persistence, core and main
    lanes together; each lane tests against fakes or its own layer.
13. **`readModelImage` moves** from `analysis-handler.ts` to a new core file `model-image.ts` (exported inside core
    only, not from `index.ts`), so the caption handler reuses the 1024 px JPEG path unchanged.

## Contract step

One worker on branch `captions-contract`, merged before the lanes start. Everything here is a shared file; no lane edits
any of them afterwards except where a lane's file list says so explicitly.

### Task 0.1 — Caption contracts

**Files**
- Create `packages/contracts/src/captions.ts`, `packages/contracts/src/ipc-captions.ts`,
  `packages/contracts/test/captions.test.ts`.
- Modify `packages/contracts/src/index.ts`, `packages/contracts/src/ipc.ts`, `packages/contracts/src/files.ts`,
  `packages/contracts/src/analysis.ts`, `packages/contracts/src/ipc-files.ts`, `packages/contracts/src/jobs.ts`,
  `packages/contracts/src/job-payloads.ts`, `packages/contracts/src/analysis-prompts.ts`,
  `packages/contracts/test/schemas.test.ts`, `packages/contracts/test/analysis.test.ts`.

**Produces** (exact):

```ts
// captions.ts
export const CAPTION_TEXT_MAX = 8000;
export const CaptionOriginSchema = z.enum(['ai', 'manual']);
export type CaptionOrigin = z.infer<typeof CaptionOriginSchema>;
export function cleanCaptionText(text: string): string;
export function canCarryCaption(file: Pick<FileRecord, 'previewable' | 'status'>): boolean;
export const CaptionTextSchema: z.ZodString; // 0..CAPTION_TEXT_MAX as sent; empty means remove
export const CaptionViewSchema; // { text, origin, providerName: string|null, model: string|null,
                                //   promptName: string|null, updatedAt: string }
export const CaptionProposalViewSchema; // { text, providerName, model, promptName, createdAt }
export const FileCaptionSchema; // { caption: CaptionView | null, proposal: CaptionProposalView | null }
export const CaptionPreviewSchema; // { toCaption, toReplace, toPropose, alreadyCaptioned, alreadyQueued,
                                   //   notAnalysable }
export const EnqueueCaptionResultSchema; // { enqueued, skipped: { notFound, notAnalysable, alreadyQueued,
                                         //   alreadyCaptioned } }
export const CAPTION_CHANGED_MESSAGE = 'This caption was changed in the meantime';
export const CAPTION_DESCRIBE_AGAIN_MESSAGE = 'Run Image to prompt again';
export const CAPTION_NOT_SUPPORTED_MESSAGE = 'This file cannot carry a caption';
export const CAPTION_NO_PROPOSAL_MESSAGE = 'The file has no caption proposal';
export const CAPTION_PROPOSAL_STALE_MESSAGE = 'The caption proposal is out of date';
// types CaptionView, CaptionProposalView, FileCaption, CaptionPreview, EnqueueCaptionResult

// job-payloads.ts
export const CAPTION_FILE_JOB = 'vision.caption_file';
export const VISION_JOB_TYPES = [ANALYZE_FILE_JOB, CAPTION_FILE_JOB] as const;
export const CaptionFilePayloadSchema; // { v: 1, providerId, providerName, model, prompt: { name, text }, force }
export type CaptionFilePayload = z.infer<typeof CaptionFilePayloadSchema>;
export function captionJobFields(payload: unknown): { providerName: string | null; model: string | null };

// ipc-captions.ts: captionChannels satisfies ChannelContracts
'captions:get'             { fileId }                                   -> FileCaption
'captions:save'            { fileId, text: CaptionTextSchema, baseUpdatedAt: string | null } -> FileCaption
'captions:saveDescribed'   { fileId }                                   -> FileCaption
'captions:acceptProposal'  { fileId, createdAt: string }                -> FileCaption
'captions:discardProposal' { fileId }                                   -> FileCaption
'captions:preview'         { target: AnalysisTarget, providerId?, force: boolean } -> CaptionPreview
'captions:enqueue'         { target, providerId?, model, promptId?, force } -> EnqueueCaptionResult
```

- `FileRecordSchema` gains `captionOrigin: CaptionOriginSchema.nullable()` and `hasCaptionProposal: z.boolean()` after
  `hasProposal`.
- `FileListFilterSchema` gains `caption: z.enum(['missing', 'present']).optional()`; the `files:list` request gains
  `hasCaptionProposal: z.literal(true).optional()` beside `hasProposal`.
- `JobResultSchema` gains `already_captioned`.
- `AnalysisPromptPurposeSchema` becomes `['tagging', 'image_prompt', 'caption']`; `AnalysisPromptSchema` and
  `SaveAnalysisPromptSchema` gain a `caption` branch without `maxTags`; `AnalysisPromptListSchema.lastUsed` gains
  `caption: IdSchema.nullable().optional()`.

**Steps**
1. Test `captions.test.ts` "cleanCaptionText trims and keeps line feed and tab": `'  a\u0000b\r\n\tc\u0007 '` →
   `'ab\n\tc'`; carriage return and other `\p{Cc}` removed. Test "CaptionTextSchema refuses 8001 characters" and
   accepts `''` and 8000. Test "canCarryCaption": `previewable: true` and `complete` → true; `previewable: false`
   (SVG, video) or a `pending` previewable file → false. Test "CaptionFilePayloadSchema refuses an unknown version
   and a missing force". Test "captionJobFields answers nulls for a foreign payload".
2. Extend `schemas.test.ts`: a `FileRecord` without `captionOrigin` is refused; `files:list` refuses
   `hasCaptionProposal: false`; `already_captioned` parses; a `caption` prompt with `maxTags` is refused.
3. Implement; `pnpm --filter @assetforge/contracts test captions.test.ts`.

### Task 0.2 — Ports, job repository widening, persistence stubs, migration

**Files**
- Create `packages/core/src/ports/caption-repositories.ts`, `packages/persistence/src/schema/captions.ts`,
  `packages/persistence/src/caption-repository.ts` (stub), `packages/persistence/src/caption-target-reader.ts` (stub),
  `packages/persistence/migrations/00NN_image_captions.sql` with its meta snapshot and journal entry,
  `packages/core/test/memory-captions.ts` (skeleton).
- Modify `packages/core/src/ports/workspace-database.ts`, `packages/core/src/index.ts` (re-export of the new
  port types), `packages/core/src/ports/job-repository.ts`, `packages/core/src/ports/file-repositories.ts`,
  `packages/core/src/job-lanes.ts` (call sites only), `packages/core/src/import-file.ts`, `packages/core/test/fakes.ts`,
  `packages/core/test/memory-jobs.ts`, `packages/core/test/analysis-setup.ts`, `packages/persistence/src/schema.ts`,
  `packages/persistence/src/job-repository.ts`, `packages/persistence/src/open-database.ts`,
  `packages/persistence/src/file-records.ts` (constant `captionOrigin: null, hasCaptionProposal: false` only),
  `packages/persistence/test/job-repository.test.ts`, every test that builds a `FileRecord` literal (grep
  `hasProposal:`).

**Produces** (exact, `caption-repositories.ts`):

```ts
export interface CaptionRecord { providerName: string; model: string; promptName: string }
export interface StoredCaption {
  fileId: string; text: string; origin: CaptionOrigin;
  providerName: string | null; model: string | null; promptName: string | null; updatedAt: string;
}
export interface StoredCaptionProposal extends CaptionRecord { fileId: string; text: string; createdAt: string }
export interface FileCaptionRows { caption: StoredCaption | null; proposal: StoredCaptionProposal | null }
export type ManualSaveOutcome = 'saved' | 'changed' | 'trashed' | 'missing';
export type JobCaptionOutcome = 'captioned' | 'replaced' | 'proposed' | 'already_captioned' | 'trashed' | 'missing';
export type CaptionProposalOutcome = 'accepted' | 'missing' | 'stale' | 'trashed';
export interface CaptionRepository {
  get(fileId: string): Promise<FileCaptionRows>;
  /** `text` null removes the caption and its proposal; otherwise origin `manual`, the proposal kept. */
  saveManual(input: { fileId: string; text: string | null; baseUpdatedAt: string | null; now: string }):
    Promise<ManualSaveOutcome>;
  /** Origin `ai` with the record, whatever was there; deletes the proposal. */
  saveAi(input: { fileId: string; text: string; record: CaptionRecord; now: string }):
    Promise<'saved' | 'trashed' | 'missing'>;
  /** The decision table of the spec, in one transaction. */
  applyJobResult(input: { fileId: string; text: string; record: CaptionRecord; force: boolean; now: string }):
    Promise<JobCaptionOutcome>;
  acceptProposal(input: { fileId: string; createdAt: string; now: string }): Promise<CaptionProposalOutcome>;
  discardProposal(fileId: string): Promise<void>;
}
export interface CaptionTargetEntry {
  fileId: string; captionable: boolean; origin: CaptionOrigin | null; queued: boolean;
}
export interface CaptionTargetCounts {
  notAnalysable: number; alreadyQueued: number; missing: number; ai: number; manual: number;
}
export interface CaptionTargetReader {
  page(input: { target: AnalysisTarget; mimeTypes: readonly string[]; afterId: string | null; limit: number }):
    Promise<CaptionTargetEntry[]>;
  count(input: { target: AnalysisTarget; mimeTypes: readonly string[] }): Promise<CaptionTargetCounts>;
}
```

- `WorkspaceDatabase` gains `captions: CaptionRepository` and `captionTargets: CaptionTargetReader`.
- `FileQuery` gains `caption?: 'missing' | 'present'` and `hasCaptionProposal?: boolean`.
- Drizzle `schema/captions.ts`: `fileCaption` (`file_id` text primary key references `file.id` on delete cascade,
  `text`, `origin`, `provider_name`, `model`, `prompt_name` nullable, `updated_at`) and `fileCaptionProposal`
  (`file_id` text primary key references `file.id` on delete cascade, `text`, `provider_name`, `model`, `prompt_name`
  not null, `created_at`). No index beyond the primary keys.
- Persistence stubs: `createCaptionRepository(database)` answers `{ caption: null, proposal: null }` and throws
  `InvalidOperationError(CAPTION_NOT_SUPPORTED_MESSAGE)` on writes; `createCaptionTargetReader(database)` answers `[]`
  and zero counts. Memory fake skeleton `InMemoryCaptions` with the same stub behaviour, wired in `fakes.ts` and its
  `onPurge` hook.

**Steps**
1. Test `job-repository.test.ts` "rerouteWaiting moves several types in one transaction": one waiting job of each of
   two types in lane A; `rerouteWaiting({ types: [t1, t2], fromLane: 'A', toLane: 'B', rewrite, now })` moves both,
   `rewrite` sees `(payload, type)` per job; a throwing `rewrite` on the second leaves both in A. Test
   "waitingByLane and countActiveInLane count several types". Existing single-type tests pass `[type]`.
2. Test `migration-00NN.test.ts` (create) "image captions tables": both tables exist after migrating a 0021 database;
   deleting a `file` row cascades both; no other table changed (`sqlite_master` sql of `file` and `generation`
   unchanged).
3. Implement; `pnpm --filter @assetforge/persistence test job-repository.test.ts` and
   `pnpm --filter @assetforge/persistence test migration-00NN.test.ts`.

### Task 0.3 — Core prompt purpose, desktop and renderer stubs

**Files**
- Modify `packages/core/src/analysis.ts` (add `CAPTION_PROMPT` with the spec text and the `caption` branch of
  `builtInAnalysisPrompt`, `maxTags: null`), `packages/core/test/analysis.test.ts`,
  `apps/desktop/src/preload/channels.ts` (`KNOWN_CHANNELS` gains the seven `captions:*` channels),
  `apps/desktop/src/main/workspace-handlers.ts` (spread `createCaptionHandlers(...)`),
  `apps/desktop/src/main/caption-handlers.ts` (create, every channel throws `InvalidOperationError` stub after
  `manager.read` so `no_workspace_open` wins), `apps/desktop/src/main/describe-controller.ts` (only the two new
  `DescribeRequest` fields, ignored), `apps/desktop/src/main/analysis-handlers.ts` (passes `providerName: entry.name`,
  `promptName: prompt.name`), `apps/desktop/src/renderer/src/labels/analysis-prompts.ts` (`caption: 'Caption'` in
  both records), `apps/desktop/src/renderer/src/labels/jobs.ts` (`already_captioned: 'Already captioned'`,
  `'vision.caption_file': 'Describe image'`), `apps/desktop/test/renderer/fake-api.ts`,
  `apps/desktop/test/renderer/fixtures.ts`, `apps/desktop/test/preload.test.ts`.

**Produces**

```ts
// caption-handlers.ts
export interface CaptionHandlerDependencies {
  manager: WorkspaceManager; jobs: JobHost; describe: DescribeController;
  prompts: AnalysisPromptStore; providers: ProviderStore;
}
export function createCaptionHandlers(dependencies: CaptionHandlerDependencies):
  Pick<IpcHandlers, CaptionChannel>;
// describe-controller.ts
export interface DescribeRequest {
  requestId; fileId; model; prompt; providerId; providerName: string; promptName: string;
}
export interface DescribeController { /* existing */ kept(fileId: string): KeptDescription | null }
export interface KeptDescription {
  fileId: string; text: string; providerName: string; model: string; promptName: string;
}
```

The contract step adds `kept()` answering `null`; lane main fills it.

The contract step also creates the core files `packages/core/src/captions.ts`, `caption-enqueue.ts`,
`caption-handler.ts` and `caption-payload.ts` as stubs with the exact exported signatures listed under "Lane core"
(every function throws `InvalidOperationError(CAPTION_NOT_SUPPORTED_MESSAGE)`; `createCaptionFileHandler` answers a
handler of the resource class `local_gpu` whose run throws `JobError('internal_error')`) and re-exports them from
`packages/core/src/index.ts`, so lane main compiles against them. Lane core replaces the bodies. Lane main's own
tests mock these core functions (`vi.mock('@assetforge/core', ...)` keeping the real module for everything else);
their real behaviour through the channels is pinned in I1.

**Steps**
1. Test `analysis.test.ts` "the built-in caption prompt is the spec text without a tag limit".
2. Test `preload.test.ts`: the seven `captions:*` channels are forwarded.
3. `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm -r --no-bail test`, desktop build — all green. Merge.

## Lane persistence

Branch `captions-persistence`. Owns only these files:

- Modify `packages/persistence/src/caption-repository.ts`, `packages/persistence/src/caption-target-reader.ts`,
  `packages/persistence/src/analysis-target-reader.ts` (export `targetWhere` and `analysableSql`),
  `packages/persistence/src/file-records.ts`, `packages/persistence/src/file-list.ts`,
  `packages/persistence/src/file-repository.ts` (purge).
- Create `packages/persistence/test/caption-repository.test.ts`,
  `packages/persistence/test/caption-target-reader.test.ts`, `packages/persistence/test/caption-file-list.test.ts`.
- Modify `packages/persistence/test/file-trash-repository.test.ts`, `packages/persistence/test/query-plans.test.ts`.

**Consumes:** the ports of Task 0.2, `cleanCaptionText` is not used here (core cleans), `isPreviewable` mime list is
passed in. **Produces:** the real `CaptionRepository` and `CaptionTargetReader`; records with `captionOrigin` and
`hasCaptionProposal`; the `caption` and `hasCaptionProposal` filters.

### P1 — Record fields and list filters

**Files:** `file-records.ts`, `file-list.ts`, test `caption-file-list.test.ts`.

1. Test "records carry captionOrigin and hasCaptionProposal": a file with an `ai` caption → `'ai'`, `false`; with a
   manual caption and a proposal → `'manual'`, `true`; none → `null`, `false`. Read in one batch query per page (no
   query per row; assert with a statement counter like the existing origin-name test).
2. Test "caption missing matches only files that can carry one": a PNG without a caption, a PNG with one, an SVG and a
   pending PNG → only the first; `present` → only the second; in the trash scope a trashed PNG without a caption
   matches `missing`.
3. Test "hasCaptionProposal narrows to files with a proposal" and combines with `ids` and `caption`.
4. Implement `captionMatches(caption)` and `captionProposalMatches(hasCaptionProposal)` inside `fileListWhere` as
   `exists` subqueries; `pnpm --filter @assetforge/persistence test caption-file-list.test.ts`.

### P2 — Caption repository

**Files:** `caption-repository.ts`, test `caption-repository.test.ts`.

**Signature:** `export function createCaptionRepository(database: SqliteDatabase): CaptionRepository`.

1. "saveManual writes origin manual and clears the record": over an `ai` caption, the stored row has origin `manual`,
   provider, model and prompt name null.
2. "saveManual refuses a stale base": base `null` over an existing caption → `changed`, nothing written; base equal
   to the stored `updatedAt` → `saved`.
3. "two saves in one millisecond get distinct updatedAt" (Ruling 7): same `now` twice → second `updatedAt` is 1 ms
   later.
4. "saveManual with null removes caption and proposal"; "saveManual keeps the proposal of a manual caption".
5. "a trashed or unknown file answers trashed or missing and writes nothing" for `saveManual`, `saveAi`,
   `applyJobResult`, `acceptProposal`.
6. "applyJobResult follows the decision table": none → `captioned` (origin `ai`, record); `ai` without force →
   `already_captioned`, text unchanged; `ai` with force → `replaced`; `manual` without force → `already_captioned`;
   **"applyJobResult with force on a manual caption writes only the proposal"** → `proposed`, caption row byte-equal
   before and after, a second proposal replaces the first (`createdAt` = the new `now`).
7. "every write that leaves no manual caption deletes the proposal": `saveAi`, `saveManual(null)`, `acceptProposal`.
8. "acceptProposal": matching `createdAt` → `accepted`, caption = proposal text with origin `ai` and the proposal's
   record, proposal gone; mismatch → `stale`, proposal kept; none → `missing`.
9. Implement each method as one `transaction(...)`;
   `pnpm --filter @assetforge/persistence test caption-repository.test.ts`.

### P3 — Caption target reader

**Files:** `caption-target-reader.ts`, `analysis-target-reader.ts` (exports only), test `caption-target-reader.test.ts`.

**Signature:** `export function createCaptionTargetReader(database: SqliteDatabase): CaptionTargetReader`.

1. "page answers the targets in id order with origin and queued": `files`, `fileFilter` (with `caption: 'missing'`),
   `asset` and `assetFilter` targets; `afterId` and `limit` page; a trashed file is not captionable.
2. "queued means an active vision.caption_file job": a queued caption job → `queued: true`; an active analysis job
   alone → `false`; a failed caption job → `false`.
3. "count matches the sum of the pages" for each target kind: `notAnalysable`, `alreadyQueued` (whatever the origin),
   `missing`, `ai`, `manual` disjoint.
4. Implement with `targetWhere` and `analysableSql`; `queuedSql` keyed on `` `${CAPTION_FILE_JOB}:` || file id ``;
   `pnpm --filter @assetforge/persistence test caption-target-reader.test.ts`.

### P4 — Purge and query plans

**Files:** `file-repository.ts`, tests `file-trash-repository.test.ts`, `query-plans.test.ts`.

1. "purge deletes the caption and the proposal" (explicit delete in the purge transaction, beside `fileAnalysis`);
   "trash and restore keep the caption and the proposal".
2. `query-plans.test.ts`: the caption filters and the record batch reads use the primary keys (no `SCAN file_caption`).
3. `pnpm --filter @assetforge/persistence test file-trash-repository.test.ts`; run the lane checks.

## Lane core

Branch `captions-core`. Owns only these files:

- Create `packages/core/src/model-image.ts`, `packages/core/src/caption-handler.ts`,
  `packages/core/src/caption-enqueue.ts`, `packages/core/src/captions.ts`, `packages/core/src/caption-payload.ts`.
- Modify `packages/core/src/analysis-handler.ts` (import `readModelImage` from `model-image.ts`),
  `packages/core/src/job-lanes.ts`, `packages/core/src/job-view.ts`, `packages/core/src/index.ts`,
  `packages/core/test/memory-captions.ts`, `packages/core/test/memory-jobs.ts`.
- Create `packages/core/test/caption-handler.test.ts`, `packages/core/test/caption-enqueue.test.ts`,
  `packages/core/test/captions.test.ts`, `packages/core/test/caption-payload.test.ts`.
- Modify `packages/core/test/job-lanes.test.ts`, `packages/core/test/job-view.test.ts`.

**Consumes:** `CaptionRepository`, `CaptionTargetReader`, `JobRepository` (widened), `VisionProvider.describeImage`,
`ModelImageSource`, `JobEffects`, `isAnalysable`, `PREVIEWABLE_MIME_TYPES`, contracts of Task 0.1.

**Produces** (exported from `index.ts`, consumed by lane main):

```ts
export function createCaptionFileHandler(dependencies: CaptionFileHandlerDependencies): JobHandler;
export interface CaptionFileHandlerDependencies {
  session: WorkspaceSession; vision: (lane: string) => VisionProvider | null;
  images: ModelImageSource; effects?: JobEffects;
}
export function previewCaptions(session: WorkspaceSession, request: { target: AnalysisTarget; force: boolean }):
  Promise<CaptionPreview>;
export function enqueueCaptions(session: WorkspaceSession, request: EnqueueCaptionRequest):
  Promise<EnqueueCaptionResult>;
export interface EnqueueCaptionRequest {
  target: AnalysisTarget; force: boolean; model: string;
  provider: { id: string; name: string }; prompt: { name: string; text: string };
}
export function getCaption(session: WorkspaceSession, fileId: string): Promise<FileCaption>;
export function saveCaption(session: WorkspaceSession, request: { fileId: string; text: string;
  baseUpdatedAt: string | null }): Promise<FileCaption>;
export function saveDescribedCaption(session: WorkspaceSession, kept: KeptCaptionText): Promise<FileCaption>;
export interface KeptCaptionText { fileId: string; text: string; record: CaptionRecord }
export function acceptCaptionProposal(session: WorkspaceSession, request: { fileId: string; createdAt: string }):
  Promise<FileCaption>;
export function discardCaptionProposal(session: WorkspaceSession, fileId: string): Promise<FileCaption>;
```

Names of `job-lanes.ts` stay (`rerouteJobs`, `listWaitingLanes`, `laneName`, `countActiveAnalysisJobs`,
`assignUnroutedJobs`) with the meaning widened to `VISION_JOB_TYPES`; signatures unchanged, so main needs no change.

### C1 — Caption use cases and the in-memory fake

**Files:** `captions.ts`, `memory-captions.ts`, test `captions.test.ts`.

1. "saveCaption cleans the text and stores origin manual": `' a\u0007b '` → `'ab'`; text of 8001 characters after
   cleaning → `validation_failed`.
2. "an empty text after cleaning removes the caption" (`'\u0000 '` → removed, answer `caption: null`).
3. "a changed caption answers invalid_operation with CAPTION_CHANGED_MESSAGE and keeps the stored text".
4. "a file that cannot carry a caption answers CAPTION_NOT_SUPPORTED_MESSAGE": SVG, video, pending PNG; a trashed PNG
   answers `TRASHED_FILE_MESSAGE`; an unknown id answers `not_found`. `getCaption` answers for a trashed file.
5. "saveDescribedCaption stores origin ai with the record and deletes the proposal"; an empty kept text after cleaning
   answers `CAPTION_DESCRIBE_AGAIN_MESSAGE`.
6. "acceptCaptionProposal": none → `not_found` `CAPTION_NO_PROPOSAL_MESSAGE`; stale → `invalid_operation`
   `CAPTION_PROPOSAL_STALE_MESSAGE`, proposal kept; accepted → origin `ai`.
7. "use cases report nothing to JobEffects": the owner's own writes reload through the list key.
8. The fake mirrors P2's decision table (same outcomes); `pnpm --filter @assetforge/core test captions.test.ts`.

### C2 — The caption job handler

**Files:** `model-image.ts`, `analysis-handler.ts`, `caption-handler.ts`, `caption-payload.ts`, tests
`caption-handler.test.ts`, `caption-payload.test.ts`.

**Signatures:**

```ts
// moved unchanged
export function readModelImage(session, images, fileId, signal): Promise<{ image: Uint8Array; sha256: string }>;
// throws JobError('internal_error') for a broken payload or a job without a file, as the analysis does
export function parseCaptionPayload(payload: unknown): CaptionFilePayload;
export function rewriteCaptionForProvider(payload: unknown, to: { name: string; model: string }): CaptionFilePayload;
```

No vision adapter for the lane throws `JobError('provider_not_configured')`, as the analysis does.

1. "the handler sends the 1024 px JPEG with the prompt text and nothing appended": the fake vision provider receives
   `prompt === payload.prompt.text` and the image of `readModelImage`; resource class `local_gpu`,
   `onInterrupted: 'requeue'`.
2. "the answer is cleaned and cut at CAPTION_TEXT_MAX": a 9000-character answer is stored with 8000; an answer of
   `'\u0000  '` fails with `JobError('invalid_response')`.
3. "without force a present caption succeeds with already_captioned and sends nothing" (Ruling 6); the job outcome is
   `already_captioned` through `jobs.setOutcome`.
4. **"a manual caption that appears while the job waits is kept"**: the caption is written as `manual` between the
   provider request and the store; with `force: false` the result is `already_captioned`, with `force: true` a
   proposal; the manual text is unchanged in both.
5. "a trashed or purged file fails as file_unavailable" (before the request and after it).
6. "the stored payload and the job error hold no answer text": after a run with an answer `SECRET-CAPTION`, neither
   `job.payload` nor `job.error` contains it.
7. "the handler reports the file through JobEffects.fileChanged"; a throwing report does not fail the job.
8. Analysis tests stay green after the move; `pnpm --filter @assetforge/core test caption-handler.test.ts`.

### C3 — Preview and enqueue

**Files:** `caption-enqueue.ts`, test `caption-enqueue.test.ts`.

1. "preview without force": counts from `captionTargets.count` → `toCaption = missing`, `toReplace = 0`,
   `toPropose = 0`, `alreadyCaptioned = ai + manual`, `alreadyQueued`, `notAnalysable`; "preview with force":
   `toReplace = ai`, `toPropose = manual`, `alreadyCaptioned = 0`.
2. "a file with an active caption job counts as alreadyQueued whatever its caption" (also with force).
3. "enqueue builds one job per file": `type: CAPTION_FILE_JOB`, `resourceClass: 'local_gpu'`, `lane: provider.id`,
   `dedupeKey: 'vision.caption_file:<fileId>'`, payload v1 `{ v: 1, providerId, providerName, model, prompt: { name,
   text }, force }`; paging with `ENQUEUE_CHUNK` 500 over 1201 files gives three pages.
4. "deduped jobs count as alreadyQueued"; "a files target counts unknown ids as notFound".
5. "the payload is a copy": editing the prompt object after the enqueue does not change the stored payload.
6. `pnpm --filter @assetforge/core test caption-enqueue.test.ts`.

### C4 — Both vision job types in the lane helpers and the job view

**Files:** `job-lanes.ts`, `job-view.ts`, `memory-jobs.ts`, tests `job-lanes.test.ts`, `job-view.test.ts`.

1. **"reroute rewrites analysis and caption payloads"**: one waiting job of each type in lane A; `rerouteJobs(session,
   { fromLane: 'A', to: { id: 'B', name: 'Beta' }, model: 'm2' })` → `moved: 2`, the analysis payload via
   `rewriteForProvider`, the caption payload via `rewriteCaptionForProvider`, both with model `m2` and provider name
   `Beta`; running jobs stay.
2. "listWaitingLanes counts both types"; "countActiveAnalysisJobs counts both types"; "laneName reads the latest
   payload of either type".
3. "assignUnroutedJobs leaves caption jobs alone" (they always have a lane; `rewrite` answers null for them).
4. "jobViewOf shows provider and model of a caption job" (`captionJobFields`), `mode: null`.
5. `pnpm --filter @assetforge/core test job-lanes.test.ts`; run the lane checks.

## Lane main

Branch `captions-main`. Owns only these files:

- Modify `apps/desktop/src/main/caption-handlers.ts`, `apps/desktop/src/main/describe-controller.ts`,
  `apps/desktop/src/main/analysis-prompts.ts`, `apps/desktop/src/main/job-host.ts` (register the handler).
- Create `apps/desktop/src/main/kept-description.ts`.
- Create `apps/desktop/test/kept-description.test.ts`, `apps/desktop/test/caption-handlers.test.ts`.
- Modify `apps/desktop/test/analysis-prompts.test.ts`, `apps/desktop/test/describe.test.ts`.

**Consumes:** the core exports of lane core (stubbed signatures from Task 0.2/0.3 suffice to compile; tests here use
fake sessions or fake core functions injected through `CaptionHandlerDependencies`), `ProviderStore`,
`AnalysisPromptStore`, `JobHost`.

**Produces:** working `captions:*` channels, the third prompt purpose in the store, the kept describe text, the
registered `vision.caption_file` handler.

### M1 — Prompt store purpose `caption`

**Files:** `analysis-prompts.ts`, test `analysis-prompts.test.ts`.

1. "an existing file without the caption purpose gets Default seeded": a stored file with only `tagging` and
   `image_prompt` reads with a `caption` prompt named `Default` and the spec text; the file version stays.
2. "lastUsed.caption is optional in the file and answered as null"; `markUsed` of a caption prompt stores
   `lastUsed.caption`; a file without the key reads as nothing used last.
3. "Reset restores the built-in caption text"; "the last caption prompt cannot be deleted"; "maxTags is refused on a
   caption prompt".
4. `lastUsedKey` maps `caption` → `caption`; `pnpm --filter @assetforge/desktop test analysis-prompts.test.ts`.

### M2 — Kept Image to prompt text

**Files:** `kept-description.ts`, `describe-controller.ts`, tests `kept-description.test.ts`, `describe.test.ts`.

**Signature:** `export function createKeptDescription(): KeptDescriptionSlot` with
`{ keep(entry: KeptDescription): void; clear(): void; kept(fileId: string): KeptDescription | null }`.

1. "a successful describe keeps text, file, provider name, model and prompt name"; "a failed, cancelled or busy
   describe keeps nothing"; "a new request empties the slot when it starts".
2. "cancelAll and block empty the slot"; "kept answers null for another file".
3. **"saveDescribed stores only the kept text"**: the `captions:saveDescribed` request schema has no `text` field (an
   extra `text` is refused by the contract), and the handler passes `kept(fileId)` to `saveDescribedCaption`.
4. `pnpm --filter @assetforge/desktop test kept-description.test.ts`.

### M3 — Caption channels and handler registration

**Files:** `caption-handlers.ts`, `job-host.ts`, test `caption-handlers.test.ts`.

1. "every channel needs an open workspace" (`no_workspace_open` without one, also before provider resolution).
2. "captions:enqueue resolves provider, model and prompt like analysis:enqueue": no vision entry →
   `provider_not_configured`; unknown id → `not_found`; a `venice` entry → `invalid_operation`; unknown or tagging
   `promptId` → `not_found`; without `promptId` the caption prompt used last; on success `prompts.markUsed`,
   `providers.markUsed` and `markJobsChanged`.
3. "captions:preview resolves the provider and ignores it for the counts" (Ruling 5).
4. "captions:saveDescribed without a kept text answers CAPTION_DESCRIBE_AGAIN_MESSAGE".
5. "reads go through manager.read, writes through manager.exclusive".
6. "the workspace handlers include vision.caption_file with local_gpu" (`job-host.ts` registers
   `createCaptionFileHandler({ session, vision, images, effects: feed })` beside the analysis handler).
7. `pnpm --filter @assetforge/desktop test caption-handlers.test.ts`; run the lane checks.

## Lane renderer

Branch `captions-renderer`. Owns only these files (all under `apps/desktop/src/renderer/src/`):

- Create `components/CaptionSection.tsx`, `components/CaptionReviewDialog.tsx`, `components/CaptionStartDialog.tsx`,
  `components/CaptionMarker.tsx`, `components/CaptionFilter.tsx`, `hooks/useCaptionPreview.ts`,
  `hooks/useCaptionEditor.ts`, `caption-editor-state.ts`, `labels/captions.ts`.
- Modify `labels.ts` (re-export), `components/AnalysisStartDialog.tsx` (export `PreviewFailure`),
  `components/AnalysisDialogs.tsx`, `components/FileDetailsPanel.tsx`, `components/FileDetailDialog.tsx`,
  `components/PromptDialog.tsx`, `components/PromptSettings.tsx`, `analysis-prompts-context.tsx`,
  `components/FileGridView.tsx`, `components/FileTable.tsx`, `components/FileBrowser.tsx`,
  `components/FileBrowserToolbar.tsx`, `components/AssetToolbar.tsx`, `components/AssetFilesTab.tsx`,
  `components/AssetHeader.tsx`, `components/AssetSelection.tsx`, `components/JobTable.tsx`, `file-actions.ts`,
  `screens/AssetsScreen.tsx`, `screens/InboxScreen.tsx`, `screens/AssetScreen.tsx`.
- Create tests in `apps/desktop/test/renderer/`: `caption-section.test.tsx`, `caption-review-dialog.test.tsx`,
  `caption-start-dialog.test.tsx`, `caption-filter.test.tsx`; modify `file-dialog.test.tsx`, `prompt-dialog.test.tsx`,
  `prompt-settings.test.tsx`, `jobs-screen.test.tsx`, `file-browser.test.tsx`, `fake-api.ts`, `fixtures.ts`.

**Consumes:** the `captions:*` channels (fake-api), `FileRecord.captionOrigin`/`hasCaptionProposal`, the shared gates
in `provider-gate.ts`, `useProviderChoice`, `PromptSelect`, `ConfirmDialog`, `useChanges`.

### R1 — Labels, marker and filter

**Files:** `labels/captions.ts`, `labels.ts`, `CaptionMarker.tsx`, `CaptionFilter.tsx`, `FileGridView.tsx`,
`FileTable.tsx`, `FileBrowser.tsx`, `FileBrowserToolbar.tsx`, tests `caption-filter.test.tsx`, `file-browser.test.tsx`.

1. "the caption marker shows on tiles and rows with hasCaptionProposal and differs from the tag proposal marker"
   (other icon and accessible name).
2. "the Caption filter offers Any, Missing, Present, Proposal": `Missing` sends `caption: 'missing'`, `Present`
   `caption: 'present'`, `Proposal` `hasCaptionProposal: true`; the same keys go into the `ids` patch request of the
   in-place update.
3. "Caption all over a filtered list uses the fileFilter target including caption" (not `hasCaptionProposal`).
4. `pnpm --filter @assetforge/desktop test caption-filter.test.tsx`.

### R2 — Caption section in the file detail dialog

**Files:** `CaptionSection.tsx`, `hooks/useCaptionEditor.ts`, `caption-editor-state.ts`, `FileDetailsPanel.tsx`,
`FileDetailDialog.tsx`, tests `caption-section.test.tsx`, `file-dialog.test.tsx`.

**Signature:** `export function useCaptionEditor(file: FileRecord): CaptionEditor` with
`{ text, setText, dirty, saving, error, caption, proposal, save(), reload() }`.

1. "the section shows only for files that can carry a caption" (`canCarryCaption`); read-only for a trashed file.
2. "Save is enabled only when the text changed"; the request carries `baseUpdatedAt` of the loaded caption (`null`
   for none); an empty text removes.
3. "a save refused as changed keeps the text and shows CAPTION_CHANGED_MESSAGE".
4. "the origin mark": `AI` in the AI tag colour token with provider, model and prompt in the tooltip; `Manual`.
5. "copy writes the text to the clipboard"; "Generate opens the caption start dialog for this one file"; "Review
   caption shows while a proposal waits".
6. "an in-place update never replaces unsaved text" (a `useChanges` file entry reloads only while not dirty).
7. "Previous, Next, the film strip and closing ask Discard the unsaved changes? through ConfirmDialog"; "deleting the
   file does not ask".
8. `pnpm --filter @assetforge/desktop test caption-section.test.tsx`.

### R3 — Review dialog and start dialog

**Files:** `CaptionReviewDialog.tsx`, `CaptionStartDialog.tsx`, `hooks/useCaptionPreview.ts`,
`AnalysisStartDialog.tsx`, `AnalysisDialogs.tsx`, tests `caption-review-dialog.test.tsx`,
`caption-start-dialog.test.tsx`.

1. "review shows caption and proposal read-only with the proposal's model and prompt"; "Accept sends
   `captions:acceptProposal` with the proposal's createdAt"; "Discard sends `captions:discardProposal`"; a stale
   answer shows its message.
2. "the start dialog preselects the entry's Image to prompt model and the caption prompt used last".
3. "the counts follow Replace existing captions": the preview is asked with `force` and shows the six counts; Start
   is disabled while nothing would be enqueued (`toCaption + toReplace + toPropose === 0`).
4. "the Replace existing captions tooltip says hand-written ones get a proposal" (title attribute only).
5. "Start sends captions:enqueue with target, providerId, model, promptId and force, notes the prompt with purpose
   caption and refreshes the jobs".
6. "the provider and prompt gates block the start" (shared `providerGate`, `promptGate(…, 'caption')`).
7. `pnpm --filter @assetforge/desktop test caption-start-dialog.test.tsx`.

### R4 — Entry points, Image to prompt, settings, jobs

**Files:** `file-actions.ts`, `AssetToolbar.tsx`, `AssetFilesTab.tsx`, `AssetHeader.tsx`, `AssetSelection.tsx`,
`screens/AssetsScreen.tsx`, `screens/InboxScreen.tsx`, `screens/AssetScreen.tsx`, `PromptDialog.tsx`,
`PromptSettings.tsx`, `analysis-prompts-context.tsx`, `JobTable.tsx`, tests `prompt-dialog.test.tsx`,
`prompt-settings.test.tsx`, `jobs-screen.test.tsx`.

1. "Caption sits next to Analyse in the file menu, the detail dialog, the selection bars and the asset header";
   "Caption all next to Analyse all over the file list and the gallery filter".
2. "Save as caption sends captions:saveDescribed with only the file id"; "it asks through ConfirmDialog when the file
   already has a caption"; `Run Image to prompt again` is shown as an alert.
3. "Settings lists a third Caption list"; `noteUsed('caption', id)` maps to `lastUsed.caption`.
4. "the Jobs screen shows Describe image with provider and model".
5. `pnpm --filter @assetforge/desktop test prompt-dialog.test.tsx`; run the lane checks (with `test/theme.test.ts`).

## Lane file-disjointness

Every file appears in exactly one of: contract step, persistence, core, main, renderer. Shared files
(`packages/contracts/**`, `packages/core/src/ports/**`, `packages/core/test/fakes.ts`, `analysis-setup.ts`,
`packages/persistence/src/schema*.ts`, `open-database.ts`, `job-repository.ts`, the migration, `preload/channels.ts`,
`workspace-handlers.ts`, `analysis-handlers.ts`, `labels/analysis-prompts.ts`, `labels/jobs.ts`, `preload.test.ts`)
are in the contract step only. `memory-jobs.ts` and `memory-captions.ts` are created or touched in the contract step
and afterwards only by lane core; `caption-handlers.ts` and `describe-controller.ts` afterwards only by lane main;
`fake-api.ts`/`fixtures.ts` afterwards only by lane renderer; `file-records.ts` afterwards only by lane persistence.

## Integration

Controller on `captions-integration`: cherry-pick contract, persistence, core, main, renderer in that order.

### I1 — Acceptance over real persistence

**Files:** create `apps/desktop/test/captions-acceptance.test.ts` (uses `analysis-harness.ts` and the in-process mock
provider).

1. "a batch writes AI captions, skips present ones and proposes for manual ones with force": three PNGs (none, `ai`,
   `manual`); without force one job; with force three jobs, the manual caption unchanged and a proposal stored.
2. "every write that leaves no manual caption deletes the proposal" through the channels (save empty, accept,
   saveDescribed).
3. "reroute moves analysis and caption jobs to another provider and model"; "providers:delete is refused while a
   caption job is active".
4. "trashing cancels a waiting caption job; restore keeps the caption; purge deletes caption and proposal".
5. "Image to prompt then Save as caption stores origin ai with the dialog's provider, model and prompt".
6. `pnpm --filter @assetforge/desktop test captions-acceptance.test.ts`.

### I2 — Full checks and documents

1. `pnpm typecheck`, `pnpm lint` (0 errors, at most 783 warnings), `pnpm format:check`, `pnpm -r --no-bail test`,
   `pnpm --filter @assetforge/desktop build`.
2. `ReadMe.md`: the AI analysis section (third prompt purpose, the caption job type), the data model section (two
   tables, `FileRecord` fields), the jobs section (both vision job types share lanes, reroute and delete rules) and
   the renderer screens (caption section, review dialog, filter, marker). `CLAUDE.md` project state gains one
   paragraph like the others.
3. `docs/backlog.md`: replace the image captions feature bullet with what is left open — the training-set export
   (unit, folder layout, file naming, files without a caption), several captions per file, a caption history or
   undo, a word-level comparison of caption and proposal, a way back after `Save as caption` over a manual caption —
   and a "Manual checks" list: a real vision provider writes captions for a batch; `Replace existing captions` over a
   manual caption shows a proposal; the unsaved-text guard on Previous/Next, film strip and close; Save as caption
   after Image to prompt; reroute of mixed waiting jobs on the Jobs screen.

## Self-review against the spec

- Caption on previewable files only, one per file, 1–8000 after trim and control removal: Task 0.1, P1, C1.
- Origins, manual on owner save, record only on AI, empty removes: P2, C1.
- Trash, restore, purge, trash cancels jobs (existing `cancelJobsOnTrash`), no inheritance (no copy code is added): P4,
  I1.
- Proposal: one per file, replaced, only while manual, deleted on every write that leaves no manual caption, kept
  through an edit, `createdAt` match, `not_found` without one: P2, C1, R3.
- Job type, lane, retry, pause and limit rules (unchanged `local_gpu` lane machinery), reroute and delete across both
  types: Ruling 2, C4, I1.
- Same JPEG, prompt text without anything appended, cleaned and cut, empty `invalid_response`: C2.
- Payload v1 with copies, retry with the stored payload: Task 0.1, C2, C3.
- Decision table and `already_captioned`; never repeating a request: P2, C2, Ruling 6.
- Start selection with and without force, `alreadyQueued` wins, no fingerprint, four target kinds: P3, C3.
- `JobEffects.fileChanged`: C2. Prompt purpose with seed, last used, Reset, no tag limit, no third default model:
  Task 0.3, M1, R3.
- Contracts (`FileRecord` fields, filters, the seven channels, errors, open workspace, `JobView`): Task 0.1, M3, C4.
- Persistence (two tables, cascade, purge, no search change, `DERIVED_DATA_VERSION` 3): Task 0.2, P4.
- Renderer (section, guard, review, start dialog, entry points, marker, filter, Jobs label, Save as caption with
  confirmation, settings list): R1–R4.
- Deviations from the spec text: Ruling 5 (unused `providerId` on preview), Ruling 6 (check before the request),
  Ruling 7 (forced increasing `updatedAt`), Ruling 9 (`lastUsed.caption` always answered); none changes behaviour the
  spec fixes.

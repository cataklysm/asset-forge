# Gallery discovery queue implementation

Branch: `feat/gallery-import-queue`. Initially delivered unmerged; the owner subsequently authorized integration into `main`, commit and push on 2026-11-28.

Starting base: `8ed6bc7`. During implementation `main` advanced independently to `354d127`. The initial feature validation below predates integration; the final section records validation of the combined feature and safety changes.

## Scope and acceptance

Use the existing implementation and the decisions in `scraping-review-and-backlog.md`. The original `gallery-import-konzept.md` is not the implementation specification. Reuse SQLite, the persistent job scheduler, browser profile sessions and the existing download/import pipeline.

- Queue several galleries, close the dialog and continue working without cancelling discovery.
- Keep each crawl's captured asset/workspace/profile context, progress and review results separately across navigation and restart.
- Resolve independent detail pages with bounded parallel browser views and shared request pacing.
- Wait for usable URLs and stable results rather than merely matching DOM nodes.
- Review and select candidates before explicitly enqueueing downloads.
- Optionally exclude obvious existing filenames within the captured asset, rechecking live state before import; unknown names retain the normal download/hash path.
- Reuse login/browser checks and make cancellation and profile deletion explicit.
- Preserve streaming import, integrity, URL/session validation and existing application behavior.

## Agent ownership

| Work item | Owner | State | Validation gate |
| --- | --- | --- | --- |
| Contracts and background discovery orchestration | discovery_backend | Review | Contract and service tests, lifecycle checks passed |
| Durable crawl repository and migration | discovery_persistence | Review | SQLite repository, atomicity and migration tests passed |
| Parallel crawl and native page readiness/pool | crawl_parallel | Review | Core concurrency, cancellation and native page checks passed |
| Queue, review and profile UI | discovery_ui | Review | Renderer interaction tests and native rendered smoke passed |
| Integration, review and branch handoff | root | Review | Typecheck, lint, full tests, isolated build and diff review passed |

All agents shared the feature branch with explicit file ownership. Local commits were coordinated by root. The original implementation scope stopped before merge/push; the owner's subsequent explicit instruction authorized those steps.

## TDD evidence

The following tests were added and executed before production edits. Each failed for the missing behavior rather than test setup:

| Journey | RED command | Observed failure |
| --- | --- | --- |
| Parallel detail extraction | `pnpm --filter @assetforge/core test test/site-crawl-concurrency.test.ts` | Expected three detail loads to start; only one started. |
| Usable, stable extracted URLs | `pnpm --filter @assetforge/desktop test test/site-page-readiness.test.ts` | Empty URL results accepted; changing URL values considered stable based only on node count. |
| Close dialog without cancelling | `pnpm --filter @assetforge/desktop test test/renderer/site-import-queue.test.tsx` | Unmount sent `sites:cancelCrawl`. |
| Queue/review IPC and parser settings | `pnpm --filter @assetforge/contracts test site-discovery.test.ts` | Queue/review channels absent and parser settings stripped. |

## GREEN and integration evidence

The agents implemented their owned sections after the RED checkpoints. An independent read-only reviewer identified additional regressions; root integrated and verified their fixes. Later agent turns hit an account usage limit, so root completed the remaining integration and validation after the owner resumed the task.

| Guarantee | Evidence | Result |
| --- | --- | --- |
| Five queued galleries retain separate review results and do not download automatically | `apps/desktop/test/site-discovery.test.ts` | PASS |
| Workspace close/reopen preserves captured context and saved results | Discovery integration tests and SQLite repository reopen/upgrade tests | PASS |
| Crawl and technical job are created atomically | `packages/persistence/test/site-crawl-repository.test.ts` | PASS |
| Clearing job history neither promotes partial results to ready nor prevents retry | Discovery completion-marker and missing-job retry regressions | PASS |
| Site refusal pauses the affected source; HTTP 429 holds its queue with the shared delay | Discovery integration and pause-gate tests | PASS |
| Detail workers overlap without sharing a navigated browser view, retain pacing and respect cancellation | `packages/core/test/site-crawl-concurrency.test.ts`, desktop page-pool tests | PASS |
| Empty hrefs and changing post-load URL batches do not count as ready | `apps/desktop/test/site-page-readiness.test.ts` | PASS |
| Filename filtering reads all current asset files and preserves unknown names, explicit overrides and raw results | `packages/core/test/site-candidate-filter.test.ts` and live-state discovery integration | PASS |
| Closing/reopening the dialog does not cancel extraction; imported subsets remain reviewable | Renderer queue tests and native rendered smoke | PASS |
| Job completion refreshes the selected result even when its persisted timestamp is unchanged | Renderer running-to-ready revision regression | PASS |
| Asset/inbox entry points enqueue the intended destination; selected-result imports use the captured target | Renderer asset/inbox integration and malicious-target backend regression | PASS |

Final full suite: **4,515 tests passed**, with one pre-existing conditional seed test skipped (`apps/desktop/test/seed-e2e.test.ts`, requires an E2E user-data path). Per package: contracts 310, media 149, core 911, jobs 126, providers 252, storage 220, persistence 431 and desktop 2,116.

- `pnpm typecheck`: passed across all workspace packages.
- `pnpm lint`: zero errors; repository rule warnings remain, including component/function length and label documentation. The polling teardown warning was removed without changing its generation guard; its renderer tests passed again.
- `pnpm audit --prod --json`: zero known vulnerabilities reported.
- `git diff --check`: passed.
- `electron-vite build --outDir <owned temporary directory>`: main, media worker, preload and renderer built successfully, including copied migrations. Existing `apps/desktop/out` was not rebuilt.
- Formatting checked with the repository's Prettier version.
- `pnpm --filter @assetforge/persistence db:generate`: no schema changes; migration 0019 and its snapshot match the final schema.

## Native and rendered validation

Run the committed native test from the desktop package:

```powershell
node test/native/run-site-discovery-smoke.mjs
```

It bundles only its test entry into a fresh temporary directory and uses temporary user data. Synthetic HTTPS responses test three real, independent Electron browser pages and delayed href assignment, without requesting a website or touching existing login/asset data. The test passed with the renderer sandbox enabled.

On this managed Windows host the execution sandbox's runtime ACL prevents Chromium child-process access. The check passed from the normal execution context with `--copy-runtime`, which copies Electron and grants Chromium read access only to that owned temporary copy. Installed runtime permissions and production sandbox settings remain unchanged. Cleanup verifies the temporary path before recursive removal.

Rendered flow checked: open saved extraction -> review 70 candidates and captured destination -> select an existing-name override -> import selection -> close/reopen without cancellation. The isolated fixture used the actual renderer components and theme, with a fake IPC bridge. A screenshot was inspected outside the repository. There were no application console errors; the development fixture emitted Electron's expected development CSP warning.

Browser plugin was unavailable. The Playwright connector also failed because its Chrome extension was not installed. Native Electron provided the rendered fallback; no browser extension was installed or existing browser profile modified.

## Operational scope and limits

- One discovery job runs at a time in the existing scheduler; independent detail pages within it default to three workers (configurable 1–6). Request starts share a default 500 ms gap, and page timeout defaults to 30 seconds. Downloads keep the existing independent queue.
- Work continues while the dialog is closed, provided the application and workspace remain open. Workspace close stops and checkpoints the scheduler; reopening resumes it. There is no separate worker after application exit.
- Profiles are app-level; deletion refuses active discovery/download references in the open workspace. Saved results retain their profile snapshot. Removing a profile can leave tasks in another, closed workspace without a usable login profile; those tasks report the existing missing-profile error rather than silently substituting another profile.
- The user's actual 70-image gallery has not been timed after this change. Native tests prove independent concurrent navigation, not a specific speedup on that website.
- Coverage percentages were not instrumented: no coverage provider is configured or installed. No 80% coverage claim is made. The guarantees above are backed by executed behavioral and integration tests.
- Review-stage requests, results and checkpoints contain URL metadata; they do not contain copied session cookies or API credentials. The existing streaming, integrity and public-address checks remain active.
- The original untracked `gallery-import-konzept.md` was preserved. The implementation follows the current code and the later agreed scope, rather than adding its proposed external queue/database stack.

## Authorized main integration

The owner explicitly authorized merge, commit and push after reviewing the initial feature handoff. Integration incorporates `main` at `354d127` and preserves its data-safety work.

- Resolved the `job-host.ts` conflict by registering discovery through the new `workspaceHandlers` helper while retaining safe scheduler logging and recovery reports. Discovery keeps its existing concurrency/pause configuration.
- Verified the automatic merge of pre-migration backups, atomic asset/workflow changes, safe diagnostics, recovery handling and the new crawl repository wiring.
- Extended migration 0019's upgrade test to open the backup read-only, verify its integrity, confirm it precedes the crawl table, and check the original queued download job survives in both backup and upgraded database.
- Updated the existing backup test to compare the migrated database against the shipped journal rather than a fixed count of 19 migrations.
- Combined full suite: **4,594 tests passed**, one pre-existing conditional E2E seed test skipped. Counts: contracts 310, media 149, core 965, jobs 129, providers 252, storage 220, persistence 443, desktop 2,126.
- Combined typecheck and lint passed (zero lint errors; rule warnings remain), production dependency audit reported zero known vulnerabilities, and main/preload/renderer/media-worker production bundles built in a temporary directory.
- Repeated the native Electron smoke with three independent pages and delayed URL attributes: passed.

The merge history and remote `main` identify the final integration commits; no force push or history rewrite is part of this integration.

## Dialog overflow regression

The owner reported that eligible-file results expand the dialog indefinitely. A native layout check reproduced this at a 1280 × 800 content viewport with 70 candidates: the file-list wrapper measured 2671 px high, dialog scroll content reached 3857 px, and the Close button began at y=3820, outside the viewport. The check failed the requirement that the file list leave room for controls and scroll internally.

This visual regression is verified with real browser geometry, not jsdom class-name assertions. The isolated fixture and screenshots stay outside the repository and reuse the committed native smoke runner.

The fix uses a viewport-height workspace dialog with independently scrolling profile/content columns and a non-shrinking Close footer. The candidate table has its own keyboard-focusable scroll region, capped at the smaller of 40 dvh and 20 rem, with a sticky header. Existing form/wide dialog sizing is unchanged.

Native GREEN measurements: at 1280 × 800, both 70 and 5,000 candidates keep the dialog at 752 px and the file viewport at 320 px. At 1024 × 640, they measure 592 px and 256 px. The dialog has no outer overflow, Close stays inside the viewport, and Import selected remains reachable after scrolling the content pane. All 1,059 renderer tests across 55 files passed, as did workspace typechecking and lint (zero errors).

## Cancelled partial imports, history cleanup and profile editing

The owner clarified that downloads run normally: after cancelling discovery and explicitly importing its partial result, the saved extraction stays at `Import queued`. The remaining issue was managing that saved result and editing its source profile.

- Added `Remove extraction` with confirmation that only the saved review/checkpoint is removed. The repository checks active discovery jobs and removes metadata in one transaction; download jobs, files, profiles and sessions are untouched. Active extractions must be cancelled first.
- Added `Edit profile`, which reloads and selects the task's current live profile, focuses the form and preserves existing unsaved edits. Profile selection and Save/Delete/Login stay at the top of the profile pane.
- Removed the unnecessary profile-save lock while its login window or a legacy crawl is open. Site identity stays immutable, deletion guards remain, and existing crawls/downloads keep captured settings.
- Added `Extract again` to create a new task using the saved profile, original gallery URL and captured target. Unsaved profile edits must first be saved. Old partial results are retained until explicitly removed, with no automatic retry or requeue.
- The exact backend sequence cancellation -> partial import -> profile edit -> removal is covered, including preservation of queued downloads and their original filter payloads.
- Runtime RED checkpoints: `eb73b73` (missing UI actions), `3ed9cf3` (missing removal and profile-save lock), `80eb521` (cancelled-partial sequence). Backend GREEN checkpoint: `8b86f1d`.
- Final combined suite: **4,606 tests passed**, one pre-existing conditional E2E seed skipped. Typecheck, formatting, lint (zero errors), production dependency audit and isolated Electron build passed.
- Native rendered validation with fake IPC passed cancelled partial import -> edit/save live profile -> new extraction with the captured target -> remove original review, with no cancellation request. Existing snapshots were displayed separately from the edited live profile.

## Direct Extractions navigation

The owner requested a separate `Extractions` entry immediately below `Jobs`, without first opening an asset. The navigation opens a standard workspace page using the existing `Page` component.

- Extracted the existing dialog's presentation boundary into shared `SiteImportWorkspace`; profiles, polling, queue submission, saved results and review actions still have one implementation. `SiteImportDialog` retains its existing caller interface and modal behavior.
- New submissions from the page target the Inbox. Existing tasks retain their captured asset/role, including when imported from this page; no asset detail lookup or target override is needed.
- Navigation away stops the view's polling without cancelling background extraction. Returning reloads persisted task summaries and review data.
- RED checkpoint `f2b894d`: the navigation entry and standalone screen were missing. The root navigation regression and the new screen tests then passed alongside the existing modal tests.
- Validation: **1,071 renderer tests passed across 56 files**; workspace typechecking, formatting, lint (zero errors), production dependency audit and the isolated Electron build passed. No backend contract, database or migration changed.
- Native rendered validation passed navigation order, page opening without a main modal, captured asset review, no asset lookup and Jobs -> Extractions return without cancellation. At a 1280 × 800 viewport the shell's main area measured 724 px for both its client and scroll height, so the page retains the bounded scrolling layout.

## Jobs IPC regression with persisted extractions

The owner reported `IPC response violates the contract: channel=jobs:list issues=9`. Gallery extraction jobs store their website host in the scheduler lane. The shared `jobViewOf` mapper only excluded download lanes from `providerId`, so it exposed extraction hosts as provider IDs, which the UUID/environment provider contract correctly rejected. Each persisted extraction contributed one issue and the entire Jobs page failed to load.

- RED checkpoint `aec0f6d`: a unit test detects the host incorrectly exposed as a provider; a real SQLite/application-wiring test queues nine extractions and one download, then reproduces the exact nine-issue failure through validated `jobs:list` IPC.
- The mapper now gives extraction jobs a null provider ID, like downloads. The strict IPC contract and stored scheduler lanes remain unchanged. Existing jobs require no migration or deletion.
- The integration regression covers the mixed Jobs list, status and ID filters, unchanged persisted lanes, and reopening the workspace with existing extraction history. Earlier discovery tests read the repository directly and renderer fixtures supplied already-valid views, so they missed this contract boundary.
- GREEN: **242 targeted tests passed** (28 core job tests, 41 discovery/jobs IPC tests, 80 persistence tests, 93 Jobs/context/shell renderer tests). Workspace typechecking, changed-source lint, formatting and diff checks passed; the production dependency audit reported zero vulnerabilities. No renderer layout or running application data was changed.

## Extraction cards, selected details and restarting in place

The owner requested a simpler Extractions page: remove the page heading and background hint, list extraction cards on the left, and show only the selected task's details on the right. Each card exposes Extract again, Remove extraction and Cancel in its context menu; ready tasks also expose Import.

- The page now has independent card-list and detail scroll areas. Full candidate data is still fetched only for the selected extraction. New extraction setup and live profile editing open separately, reusing the existing profile form and batch URL composer without embedding a second queue or review panel.
- Right-click, Shift+F10 and a visible three-dot button share the existing menu keyboard behavior. The menu is rendered outside the scrolling card list and clamped to the viewport. Actions capture the requested task ID, with active-task guards and removal confirmation.
- Context Import uses live filename matches and the current explicit selection where available; otherwise it automatically selects eligible candidates. It preserves the saved asset/role and keeps unknown filenames eligible for the normal download-time checks.
- Extract again now calls the validated `sites:restartCrawl` channel in both the page and the existing dialog. It atomically clears recovery/result/import markers and requeues the same technical job ID with the current saved profile. URL, target, creation time and list identity remain; queued downloads and imported files remain independent. Active extractions must be cancelled first. A removed technical job is recreated with the same ID. No migration is required.
- RED checkpoint `6a3a89d`: eight card/page tests failed on the absent design and two real IPC tests failed on the missing restart channel. GREEN covers selection, late detail responses, keyboard/context actions, filename defaults and explicit choices, correct live-profile editing, missing profiles, active restart rejection, restart after history cleanup and unchanged download jobs.
- Validation: the full **1,076-test renderer suite passed**, then two additional profile-editing tests and the final extracted action helpers passed in the targeted page/dialog/shell suites. Main IPC tests (85), persistence tests (85), contracts tests (57) and core crawl/view tests (66) passed. Workspace typecheck, lint (zero errors), formatting, dependency audit and an isolated Electron build passed; the stable `out/` application was not overwritten.
- Native Electron QA used synthetic IPC and temporary user data because the Browser plugin is unavailable and the prior Playwright connection required an absent Chrome extension. At 1280 × 800 and 1024 × 640, document height matched the viewport and the shell had no outer overflow; context menus stayed inside the window after painting. The rendered flow imported 65 of 70 candidates, excluding five existing names, then restarted the same card without creating a copy or reporting renderer errors. Screenshots and the temporary fixture remain outside the repository.

## Import lifecycle, visual hierarchy and direct cleanup

The owner rejected the page's overall usability and dated appearance, and pointed out that `Import queued` never reaches a visible completion state. The review -> import -> finish -> cleanup workflow now has distinct presentations.

- Cards use a recognizable gallery title, compact target/profile metadata, a phase badge and tracked download progress. The selected detail has one primary action, a result list that owns its scrolling, and diagnostics behind disclosure. Importing replaces the selection form with progress; completion exposes Clear entry. Failed imports expose their issue count and Open Jobs. Inactive tasks no longer offer a misleading Cancel action.
- Added workspace-local download lineage in migration `0020_tranquil_nightshade`. Download insertion, shared-pending-job association and import markers are atomic. SQL triggers mirror terminal/retry/cancellation states and retain outcomes when job history is cleared. Known source URLs count as processed without a new job. Restart clears only that extraction's lineage; older downloads remain independent.
- `completed` and `import_failed` derive from actual tracked download outcomes. No separate background processor or network scan is needed. Lightweight task polling includes these counters, and only a selected review loads its candidates.
- Clear entry removes review metadata directly in both the page and the legacy dialog. `sites:clearCompletedCrawls` clears successful completed imports across the workspace in one action, preserving active tasks, failures, unreviewed results, files, jobs, profiles and logins.
- Imports created before tracking was introduced honestly show Import submitted with unavailable detailed progress; they can be cleared directly. Their original selected URL subset was not stored, so a completed state is not invented. Fully refused import requests stay ready instead of becoming an untrackable queued import.
- RED checkpoint `efb60f6`: missing completion counters, missing completed/failed transitions, and confirmation friction. Additional legacy-dialog removal tests failed before removing its redundant confirmation.
- The complete suite passed with packages run sequentially: **4,634 tests passed**, one pre-existing conditional seed test skipped. An existing 120 ms storage timeout test failed under concurrent package load, then passed alone and in the sequential full suite. The final legacy-dialog/page tests (41) and discovery IPC tests (17) passed after the remaining narrow changes. Typecheck, lint (zero errors), formatting, dependency audit and isolated Electron build complete the validation.
- Fresh native Electron captures and interaction checks covered review -> import progress -> completed -> one-click bulk cleanup without a confirmation or cancellation request, preserving another running extraction. Captures use synthetic IPC; real SQLite/IPC tests cover shared downloads, retries, job-history clearing, reopening, known URLs, rollback on invalid input and legacy entries. Visual evidence and design-review notes remain in the owned temporary QA directory.

## Large imports and globally existing URLs

The owner reported that imports of 1,246 and 1,774 selected URLs immediately showed Completed without adding download jobs, while batches of 700 and 800 had worked. Read-only inspection of the affected workspace showed that every selected URL already belonged to a complete file in another asset. The saved lineage rows had no download job ID because global URL deduplication intentionally skipped them. The outcome presentation incorrectly described those skips as completed downloads.

- The owner chose to keep global skipping and explicitly show where the files already exist. Existing files are not reassigned, copied or downloaded again.
- Added a distinct Already present status and outcome for imports composed entirely of known URLs. Existing tracked imports are reclassified when read; this correction requires no database migration or live-data rewrite. Mixed imports show the skipped count separately from completed download jobs.
- Review candidates include the existing file's asset name, Inbox or Trash location. URL identity follows the normal download normalization rule. The repository reads locations in batches of 500, with no query per URL, and uses the same oldest-complete-file rule as download deduplication.
- Known URLs start unselected and cannot be selected by changing the optional filename rule or Select all. This applies to both the Extractions page and the existing import dialog. Existing filename matches remain a separate optional rule.
- Already present entries can be cleared directly or through Clear completed, preserving files, jobs, profiles and other extraction tasks. They show neither a fictitious download progress bar nor an Open Jobs action when no download jobs were created.
- RED checkpoint `37038c0`: exact-size known-URL regressions failed on the incorrect Completed status and missing asset-location presentation. Real SQLite/validated IPC regressions prove that fresh batches of 1,001 and 5,000 URLs queue completely and cannot be prematurely cleared. The 1,246/1,774 known-URL cases queue no downloads, preserve the empty target asset and identify the original owning asset.
- Additional tests cover normalized URL provenance independently of target filename matches, pending/failed/trash/Inbox repository results, and selection with filename skipping disabled. Native Electron QA with synthetic 1,774-file data verified the outcome, paginated locations, disabled selection, direct cleanup and bounded layout at 1280 × 800 and 1024 × 640, with no renderer errors or download/cancellation requests.
- Integrated `main` at `7c5b96e`, preserving its backup, caption and gallery file-view work. The complete combined suite passed: **5,201 tests**, one pre-existing conditional seed skipped. Typecheck, formatting, lint (zero errors), production dependency audit (zero vulnerabilities), and the isolated Electron build passed. The 5,000-URL regression uses a 15-second test timeout to accommodate the full suite's worker load; the stable `out/` main bundle was verified unchanged.

## Nonblocking queue insertion

The owner requested that adding extracted files to Jobs run in a thread. Synchronous SQLite insertion in the Electron main process blocked its event loop; the new 5,000-job regression reproduced this (about 1.2 seconds in the initial run). The asynchronous IPC handler alone did not prevent it.

- Queue batches of at least 100 jobs/known URLs now use a worker thread and a separate SQLite connection. Smaller submissions retain the short local path. Both ordinary URL imports and extraction imports reuse their existing transactional repository logic, including global URL deduplication, shared active jobs and extraction lineage.
- A write coordinator makes main-connection mutations wait asynchronously while the worker owns the SQLite writer lock. WAL reads continue. Synchronous generation settlement remains inside its guarded job transition. New mutation methods are guarded by default; explicitly identified read methods bypass the writer queue.
- The worker obtains an immediate write transaction before reading duplicate keys, preventing a deferred transaction upgrade from failing under a competing writer. Validation/insertion failures roll back the entire transaction, and no failed worker operation silently falls back to blocking main-process insertion.
- Worker answers are validated and contain job IDs or fixed error codes, never raw native errors or database paths. Callers wait for worker exit before releasing its operation; database close drains accepted writes. Backup change detection also includes commits through the worker connection using SQLite's data version.
- Production wiring builds and loads `queue-worker.js` alongside the main bundle. Tests use a real bundled worker and native SQLite; generated test bundles are excluded from source linting. No migration, download-handler change or additional queue service is required.
- RED checkpoint `5bc5c2c` proves the calling event loop could not run before a large insertion completed. GREEN checkpoint `1e9f5b8` introduces the worker and coordination. Additional contention RED `64d0322` exposed the deferred transaction upgrade; GREEN `086b220` takes the writer lock before duplicate reads.
- Seven worker integration tests cover responsive reads/event-loop turns, competing locks and main writes, backup change detection, closing during insertion, atomic lineage/deduplication, rollback and startup failure. The real desktop IPC regressions also exercise 1,001/5,000 new URLs and 1,246/1,774 known URLs with the worker enabled.
- The complete suite passed: **5,209 tests**, one pre-existing conditional seed skipped. Workspace typecheck, lint (zero errors), and the isolated Electron build passed. All seven worker integration tests also passed against the production worker and its shared chunks under the desktop application's dependency layout. The existing stable `out/` main bundle was verified unchanged. Coverage percentages remain uninstrumented; no percentage claim or timing guarantee for the owner's particular filesystem is made.

## Extraction selection and review performance

The owner reported repeated freezes when selecting Extractions. Read-only profiling found a query-plan problem in addition to unnecessary data loading. Bulk origin checks started at `file_status_idx`, then probed requested URLs for every complete file. The measured workspace contained 42,340 file rows. The same inefficient path affected both review locations and import-time known-URL checks.

The bounded comparison used three samples per variant, with unchanged filtering rules and repository/renderer regression tests as the correctness gate. One stable 492-candidate extraction targeted an asset with 515 files; the serialized candidate size stayed at 200,245 bytes throughout.

| Variant | Median candidate-build time | SQL queries | Full file records loaded |
| --- | ---: | ---: | ---: |
| Original read path | 2,712 ms | 15 | 515 |
| Start origin lookup at the URL index | 16.3 ms | 15 | 515 |
| URL index plus filename-only projection | 5.0 ms | 2 | 0 |

An earlier repeat of the final variant measured a 5.7 ms median. A 1,255-candidate read initially took 6,962–7,353 ms and measured 9.9–12.6 ms after correction. A larger live extraction grew from 4,043 to 4,259 candidates between runs: its earlier reads took 23,225–25,727 ms, while the later corrected reads took 20–29.3 ms. That changing case is not an exact paired speedup measurement. These timings cover candidate construction, not total click-to-paint latency.

- Origin lookups retain exact URL matching, oldest-complete-file ordering, chunking and global skipping, including Trash. A non-indexable status filter lets SQLite start at the selective `file_origin_url_idx`; actual `EXPLAIN QUERY PLAN` regressions pin this access path for 500-URL batches.
- Filename checks read only original names through the asset/status index, without loading tags, captions, proposals, browser sorting or repeated total counts. Complete/live-file scope, Unicode normalization, explicit filename overrides and the integrated asset-trash rules remain covered.
- The Extractions page opens import outcomes directly from lightweight summaries. Candidate data loads on explicit Review extracted files. Download counters, completion and failure update the selected header without invalidating its saved review contents. The existing import dialog shares this separation while retaining its file-review presentation.
- Candidate selection serialization and known-file counting are memoized by the candidate array and actual selection. Polling a new header no longer serializes the entire candidate list again. Explicit review can be refreshed repeatedly, and Import with an existing selection avoids a redundant full `sites:getCrawl`; the backend still rechecks live state before queueing.
- RED checkpoint `da4dce3` reproduced both bad query plans, full-record filename hydration and automatic full-detail reads on outcome/progress updates. GREEN `d15e6c4` corrected them. Follow-up RED `33933c3` covered repeated explicit review and redundant pre-import reads; GREEN `88001c8` corrected both.
- Integrated `main` at `93e41f9`, preserving its asset/project trash and gallery selection work. All **5,492 tests passed**, with one pre-existing conditional seed skipped. Typecheck and lint passed with zero errors. Live profiling never migrated or wrote the owner's database; it used the earlier read schema. The final integrated schema, including trashed-asset filename filtering and origin placement, is verified through temporary SQLite/application fixtures.
- Native Electron QA with synthetic data verified zero detail requests when opening a 1,774-file import outcome, one request on explicit review, 50 rendered rows, bounded layout, direct cleanup, and progress -> completion without an additional detail read. The initial cold fixture exceeded its short UI-start deadline during the full suite; a warmed rerun with a longer deadline passed, with no application renderer errors. Coverage percentages remain uninstrumented.
- Final formatting, production dependency audit (zero vulnerabilities), and the isolated Electron production build passed; the stable `out/` main bundle was verified unchanged.

## Higher profile page and file limits

The owner chose upper bounds of **1,000 gallery pages and 20,000 file URLs per extraction**, replacing 200 pages and 5,000 URLs. The shared contract constants now govern profile validation, saved results, review candidates and extraction import selections at these bounds. Profile tooltips display the accepted ranges.

- Defaults remain 20 pages and 1,000 URLs; existing saved profiles and running extraction snapshots are not rewritten. The separate ordinary pasted-URL import limit is unchanged. No database migration or user-data write is needed.
- RED checkpoint `fc40daf` captured failing contract, rendered profile-save and real application IPC tests at the requested limits. GREEN checkpoint `ddc89ca` raises the two shared limits and passes those tests.
- Additional tests read exactly 1,000 gallery pages and 20,000 direct image URLs without opening page 1,001; truncate a larger gallery at 20,000 URLs; and serialize/restore a checkpoint with all 20,000 URLs and their source pages. A temporary profile store reopens maximum-size profiles while preserving an existing profile unchanged.
- The real SQLite/application-wiring test sends 20,000 selected URLs through validated `sites:import`, the actual queue worker and lineage tracking. It verifies all 20,000 queued downloads, the final Jobs entry and the guard against prematurely clearing the extraction. The first run exceeded the former 30-second test deadline; the larger integration fixture passes with a 120-second deadline. This is a correctness check, not a download-throughput guarantee.
- Targeted checks passed: 60 contract tests, 10 extraction/concurrency tests, 45 desktop profile/IPC/renderer tests and 20 persistence tests. Typecheck, formatting and lint passed with zero errors; existing lint warnings remain. The production dependency audit reported zero vulnerabilities, and an isolated Electron production build passed without changing the stable `out/` main bundle. Coverage percentages remain uninstrumented.
- The complete workspace suite passed: **5,497 tests**, with one pre-existing conditional seed skipped. Remote `main` remained at `16f584a` during final integration review, so no competing source changes required resolution.

## Website import from an asset source

User journey: open a saved asset source in the existing website import dialog, with the gallery address,
matching saved profile, current asset and selected import role already set. Opening the dialog queues no work.
No separate plan was supplied for this small addition.

- Each source row has an accessible **Import from site** download button. It is disabled during a local import;
  opening and copying source links remain available.
- Profile matching uses the existing site/subdomain rule and prefers the most specific saved site. An explicitly
  requested profile keeps precedence. Without a matching profile, the new-profile form receives the source's
  site address. URL edits remain intact when switching profiles, and the ordinary import entry reopens empty.
- RED checkpoint `2a8d7c9`: the focused renderer run executed eight tests, with six expected failures for the
  absent source button and URL/profile prefilling. The source-list, dialog and asset-screen tests cover button
  actions, disabled state, profile selection, fallback configuration, no automatic enqueue, and captured target/role.
- GREEN: `pnpm --filter @assetforge/desktop test -- test/renderer/source-list.test.tsx test/renderer/site-import-dialog.test.tsx test/renderer/asset-screen.test.tsx test/renderer/site-import-queue.test.tsx test/renderer/extractions-screen.test.tsx test/renderer/import-preferences.test.tsx`
  passed **153 tests**. After extracting the initial-profile helper, the dialog file passed all **17 tests** again.
- `pnpm typecheck` passed across the workspace; the final desktop-only `tsc --noEmit` check also passed.
  ESLint reported zero errors for the changed production files; existing style warnings remain.
  `pnpm audit --prod --json` reported zero vulnerabilities. Formatting and whitespace checks passed.
- The extended `test/native/run-unified-import-smoke.mjs` passed against a Vite development fixture and the
  existing sandboxed preload. Native Electron verified the prefilled source URL, matching profile, asset/role,
  no automatic crawl or external-source opening, and a bounded dialog at 1024 × 640. Existing import geometry
  checks also cover 1280 × 800. Screenshots were inspected locally under `.test-build/source-site-import/`.
- Native IPC responses are synthetic; no live source was fetched and no user workspace was modified.
  Coverage percentages remain uninstrumented; the complete workspace test suite was not rerun for this UI addition.

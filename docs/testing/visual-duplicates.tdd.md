# Visual duplicates — verification

Date: 2026-11-29. Branch: `feature/visual-duplicates`, based on main `1770752`. Implementation checkpoint:
`5140a14`. The feature verification preceded integration into main, recorded below. No owner's workspace database
was opened or migrated for testing.

## RED/GREEN evidence

These checkpoints were run before the corresponding implementation; failures were inspected rather than
inferred from a nonzero command status.

| Behavior | RED | GREEN |
| --- | --- | --- |
| Normalized perceptual fingerprints | `226a92c`: four missing-function failures | `eaf5215`: 39 media tests passed |
| Exact/visual grouping and actual worker request | `daca565`: six grouping and one worker failure | `34be3b8`: six grouping and 25 worker tests passed |
| Durable cache, exclusion and worker search | `a0bb4cb`: three missing-repository failures | `ed361ed`: three real SQLite/worker tests passed |
| Paused and aborted fingerprint jobs | `b8458e0`: two missing-handler failures | `799313a`: two handler tests passed |
| Safe selection and review actions | `b830194`: two missing-interaction failures | `2ae0ec6`: renderer tests, IPC integration and migration test passed |
| 20,000-file catalog scaling | `7e5ddcb`: approximately 27,825 ms, over the 5 s limit | `915a52a`: approximately 109 ms with segmented indexing |
| Dismissed pair after reference changes | `a3134ad`: ignored contents incorrectly grouped together | `5140a14`: regression passes, including content-pair restoration metadata |
| Native bounded layout | `31622b9`: page overflow at 1024 × 640 | `5140a14`: containing block fix and compact layout pass |
| Prompt next-batch scheduling | `7f0f621`: idle poll delayed the next batch | `5140a14`: completion notification advances scheduling; stop cancels timers |

The scaling measurement is matching over a synthetic in-memory catalog of 10,000 distinct hashes with two
locations each. It excludes image decoding and disk I/O and is not a promise about complete-library scan time.
An independent exhaustive Hamming oracle verifies the index at all three sensitivity radii.

## Final checks

- Full workspace run: `pnpm -r --workspace-concurrency=1 test` — 5,728 passed, one pre-existing skipped test.
- After that run: targeted desktop checks — 46 passed, including the additional coordinator test; targeted
  media checks — 66 passed, including two additional transparency/composition tests. No failed tests remain.
- SQLite integration covers a 12,001-file group: the summary payload stays below 8,000 characters, the details
  page contains only 50 records, and the main event loop continues while the read worker searches.
- Migration 0026 preserves an existing library; paused/pending state survives reopening. Trash exclusion,
  shared SHA caching, unavailable retry, asset-scoped results and ignored-pair restoration are covered.
- Production IPC routing validates duplicate pages and existing job responses. Oversized page requests and
  decisions about a trashed file are rejected.
- `pnpm typecheck`, `pnpm format:check`, `git diff --check` — passed.
- `pnpm lint` — zero errors; the repository warning inventory is not cleared by this feature (951 warnings).
- `pnpm audit --prod --json` — zero vulnerabilities; no dependencies were added.
- Isolated Electron production build in a unique TEMP directory — passed, including the new read worker and
  migration copy. The ten pre-existing `apps/desktop/out` files retain their original SHA-256 checksums.

## Native UI and safety review

`apps/desktop/test/native/run-duplicates-smoke.mjs` renders actual application components with the production
sandboxed preload in a temporary Electron runtime/profile. Synthetic IPC fixtures provide review data and
images. Real SQLite/job/storage behavior is tested separately; the native fixture does not prove that behavior.

Verified: group selection, no default deletion selection, image zoom stage, arrow navigation, pause, dismissal,
and bounded layouts at 1440 × 900 and 1024 × 640. Actual offscreen paint screenshots were inspected. Temporary
runtime ACL adjustment is needed in this Windows environment; installed runtime permissions are not changed.

The security review checked schema validation, UUID/hash/page bounds, parameterized SQL, live file/asset checks,
validated storage paths, bounded decoders, read-only matching and React-escaped names. Existing sender checks,
CSP, file trash rules and sandbox configuration remain in place. No credentials or network service were added.

## Coverage boundaries

The repository has no configured coverage provider for this workflow. The runs above are behavioral evidence;
no line/branch percentage or 80% coverage claim is made. Validation uses generated fixtures, not the owner's
complete image corpus. Perceptual matches remain heuristic and require explicit review.

## Main integration — 2026-11-29

The owner authorized merge, commit and push. Fetched `origin/main` and local main both pointed to `1770752`;
feature tip `e85e640` contained the verified implementation. Integration required no conflict resolution and
preserved the implementation unchanged. Only the documentation's integration status was updated.

On main, reran typechecking and 128 targeted tests: 11 core, 66 media, five persistence and 46 desktop tests.
The production dependency audit again reported zero vulnerabilities. Formatting, lint and the staged diff
were checked before the merge commit. The existing untracked root concept document was preserved unchanged.

## Background refresh correction — 2026-11-29

The initial hook cleared detail data at each index revision, unmounting the comparison and viewer before the
next response. It also queued overlapping reads and unnecessarily reloaded the catalog after a pause. This
was a client data-lifecycle error; the UI did not need to clear its successful data to update counters.

- RED `3453c7e`: six executed renderer tests reproduced the Refresh button, detached cards/viewer, overlapping
  reads, lost comparison after failure and unnecessary catalog reads after pausing.
- GREEN `4ac71f3`: the same six tests plus the two existing screen tests passed. A query-owned reader retains
  successful bounded values, coalesces invalidations, ignores obsolete responses and retries failed reads.
  Status polling is independent; pause/resume requests fresh counters. The manual Refresh button was removed.
- Added two regressions for an initially failed read and changing selection during a slow response.
- All renderer tests: 1,397 passed across 87 files. Targeted screen/shell/IPC run: 53 passed. Typechecking passed.
- Native Electron smoke holds a background detail response open and checks the actual DOM identities of
  cards, selection, scroll container, dialog and image. It confirms the current image and 100% zoom survive
  without another file hydration request. The existing navigation, pause and viewport checks also passed.
- Isolated Electron build passed; stable output and owner data were not used for the native test.

The coverage instrumentation boundary above still applies; no numeric coverage claim is inferred from these
behavioral tests. No backend schema, IPC contract or matching algorithm changed in this correction.

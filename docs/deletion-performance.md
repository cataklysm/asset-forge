# Deletion performance

Work branch: `perf/large-dataset-operations`. Baseline: `c7c60c74`.

## First iteration: permanent asset deletion

Previously, permanently deleting a trashed asset moved each attached file to the
file trash first, committing a move journal and hydrating the display record,
then ran the ordinary file purge. The asset itself was already in the trash.

Complete attached files now use a guarded direct purge. One SQLite transaction
rechecks the asset's deleted state, file ownership and path, refuses pending
moves and running generations, deletes dependent rows and records the exact
binary path in `file_purge`. Filesystem removal follows the commit. Failed
removal or a dropped share leaves the journal for startup recovery. Pending
generation cancellation and the per-file cancellation boundary remain intact.

Deletion reads use only lifecycle fields. Pending move recovery now reads the
requested journal entry by primary key instead of listing the entire journal.
The persistence purge implementation lives in `file-purge-repository.ts` for
subsequent transaction and batching work.

Migration `0030_file_purge_paths` adds a nullable path column. Legacy tombstones
retain their existing trash-directory recovery behavior. Migration tests cover
upgrades with existing tombstones; integration tests cover committed deletion,
database reopen and cleanup of a real leftover binary. Before downgrading to an
older recovery implementation, drain exact-path tombstones with the new recovery
code. A code rollback can restore the former move-then-purge routing while
retaining this migration and recovery support.

## Measurements, 2026-11-30

Opt-in benchmark: `packages/persistence/test/deletion-throughput.test.ts`.
Windows, Electron's SQLite runtime, real temporary SQLite databases and real
32-byte files on the local temporary disk. Each operation starts with a fresh
fixture. Setup is outside the timer. Operations include filesystem work and
cleanup; assertions check outcomes, foreign keys, remaining binaries and empty
move/purge journals. No existing workspace is opened or modified.

| Variant                            |  Files | Trash files | Purge loose files | Purge one asset |
| ---------------------------------- | -----: | ----------: | ----------------: | --------------: |
| Baseline                           |  1,000 |     4.291 s |           2.115 s |         5.009 s |
| Baseline repeat                    |  1,000 |     4.038 s |           2.214 s |         5.111 s |
| Minimal lifecycle reads            |  1,000 |     3.889 s |           1.932 s |         4.688 s |
| Direct asset purge                 |  1,000 |     3.731 s |           2.136 s |         2.086 s |
| Final implementation, repeat 1     |  1,000 |     4.088 s |           2.243 s |         2.040 s |
| Final implementation, repeat 2     |  1,000 |     5.438 s |           1.785 s |         1.974 s |
| Larger input, final implementation | 10,000 |           — |                 — |        19.336 s |

The repeat-1 process overlapped a typecheck during its initial operations.
Filesystem timings vary, particularly trashing files; there is no reliable
speedup claim for trashing or loose-file purging in this iteration. Asset purge
consistently takes about 59–61% less time, roughly 2.5 times the throughput.
Top-level repository calls fall from 13,003 to 7,003 for 1,000 attached files.
These are repository calls, **not** SQL statement counts. The 10,000-file run
maintains about 517 files/second; it has no matched 10,000-file baseline.

The raw runs are retained in `deletion-performance-results.jsonl`. This is a
metadata-heavy synthetic workload, not a measurement of a user's library,
network share, large binaries, rich tags or renderer responsiveness. SQLite
durability settings and foreign-key enforcement were not weakened.

Reproduce from the repository root in PowerShell:

```powershell
$env:AF_DELETE_BENCHMARK = '1'
$env:AF_DELETE_BENCHMARK_FILES = '1000'
$env:AF_DELETE_BENCHMARK_VARIANT = 'candidate-name'
$env:AF_DELETE_BENCHMARK_OUTPUT = Join-Path $env:TEMP 'assetforge-deletion-benchmark.jsonl'
pnpm --filter @assetforge/persistence test test/deletion-throughput.test.ts
```

For the larger asset-only case, use `AF_DELETE_BENCHMARK_FILES='10000'` and
append `-t purge-asset`. Remove these environment variables before running the
ordinary test suite. The benchmark is skipped without explicit opt-in.

Validation: full workspace tests and typecheck passed. After extracting the
purge repository, the complete core and persistence suites passed again,
including additional share-drop and real-reopen recovery cases. Changed source
files have no ESLint errors; three existing JSDoc warnings remain in
`database-writes.ts`.

## Second iteration: responsive database operations

The Electron app now opens persistent database workers on demand: one serialized
writer and one independent, query-only WAL reader. File-browser and asset
queries, tag operations, move journals, permanent file purges, queue insertion
and derived-data rebuilds use an explicit typed operation table. Worker startup
does not run migrations or recovery against an arbitrary renderer-supplied path.
The runtime bundle includes `database-worker.js`; integration tests also run
against that production bundle, not just the test bundle.

`DatabaseWrites` still serializes **every** mutation across the main connection
and the writer. Synchronous generation-settlement callbacks remain inside their
original transactions on the main connection. Other small repository operations,
snapshots and initial migrations also retain the main connection. This is an
incremental extraction, not a claim that all application work runs off-thread.

Closing drains accepted writes and worker requests before releasing connections.
Transport failure or an invalid response poisons the worker client until reopen;
an operation with an unknown commit outcome is never retried automatically.
Interactive readers use a separate connection so a long writer transaction does
not put them behind that worker's command queue. Pure file/asset listing and
trash browsing also hold a stable workspace session while bypassing the
workspace mutation queue. Closing refuses new stable reads and waits for the
ones that already captured the session.

Trash moves now commit metadata in groups of at most 50 distinct files. Each
binary still has its individual durable move journal before moving. The commit
updates each affected asset's search document once and hydrates the returned
files together. An invalid member rolls the metadata batch back; the existing
individual commit/recovery path then reports per-file outcomes. Duplicate input
ids flush earlier pending moves before being processed, preserving sequential
semantics. Asset-purge cancellation still stops before the next file.

Fingerprint control queries now select matching active **ids** instead of
loading and deserializing every job. Profile-download checks narrow candidates
in SQL, validate their complete payload schema, and read at most 100 candidates
at once. Migration `0031_job_activity_index` supplies a covering type/status
index; a query-plan test checks that the targeted id lookup uses it.

### Responsiveness measurements

`database-responsiveness.test.ts` creates 2,000 assets, 10,000 file rows and tag
assignments in a disposable database. A 10ms timer measures event-loop delay;
the measurement samples after a synchronous operation returns so its stall is
not accidentally hidden. Worker startup is warmed outside the timer. Both runs
check final search results and foreign keys.

| Operation | Main wall time | Worker wall time | Main maximum timer delay | Worker maximum timer delay |
| --- | ---: | ---: | ---: | ---: |
| Rename tag, run 1 | 346 ms | 346 ms | 362 ms | 9 ms |
| Rename tag, run 2 | 344 ms | 336 ms | 349 ms | 13 ms |
| Rebuild index, run 1 | 384 ms | 491 ms | 95 ms | 15 ms |
| Rebuild index, run 2 | 427 ms | 499 ms | 131 ms | 8 ms |

Offloading improves responsiveness; it does not make every operation finish
sooner. The rebuild has extra overhead, while its longest main-loop delays
shrink substantially. Raw results: `database-responsiveness-results.jsonl`.

For the complete delete paths, with the persistent workers already started as
they are after workspace preparation and initial browsing:

| Operation, 1,000 real files | Final run 1 | Final run 2 | Maximum timer delay |
| --- | ---: | ---: | ---: |
| Trash files | 2.891 s | 2.617 s | 11–15 ms |
| Purge loose files | 2.099 s | 2.114 s | 7–11 ms |
| Purge asset | 2.692 s | 2.503 s | 9–13 ms |

This supersedes the first iteration's timings for the app's final worker path.
Asset purge remains roughly twice as fast as the original baseline, but is
slower than the first iteration's purely local 2-second path. The chosen tradeoff
keeps durable deletion writes and their possible disk stalls out of the main
event loop. A variant retaining local per-file purges had one 266ms timer-delay
outlier and was not retained. Cold-worker candidates, intermediate variants and
both final runs remain in `deletion-performance-results.jsonl`.

Reproduce maintenance measurements:

```powershell
$env:AF_DB_BENCHMARK = '1'
$env:AF_DB_BENCHMARK_VARIANT = 'candidate-name'
$env:AF_DB_BENCHMARK_OUTPUT = Join-Path $env:TEMP 'assetforge-database-benchmark.jsonl'
pnpm --filter @assetforge/persistence test test/database-responsiveness.test.ts
```

For deletion measurements, add `AF_DELETE_BENCHMARK_WORKERS='1'` and
`AF_DELETE_BENCHMARK_WARM='1'` to the earlier command. Omitting `WARM` measures
first-use worker startup too. Disable both benchmark opt-ins before normal tests.
These timer delays are synthetic main-event-loop measurements, not renderer
frame-rate guarantees or production p95 latency.

Final validation: 5,828 workspace tests passed (8 skipped, including 7 opt-in
benchmark cases), typecheck passed, and the Electron/Vite app bundle built.
Seven worker integration tests also passed against
`apps/desktop/out/main/database-worker.js`, including separate reader behavior,
native writer coordination, graceful drain, crash rollback and malformed-response
handling. The full suite initially exposed an outdated duplicate-reset test
double; it now supplies the targeted job-id method. A provider-dialog timing
assertion failed once and passed in both its targeted rerun and the final full
suite; no renderer production code was changed.

## Next measurements on this branch

- Batch database work for loose-file purges, including job cancellation and
  journal cleanup, with bounded transactions and preserved partial-failure and
  cancellation semantics.
- Apply the same bounded commit/index strategy to large relocate and restore
  operations after profiling their workloads. Trash batching is now implemented;
  already-trashed assets do not rebuild their full search document.
- Profile renderer refreshes and progress updates independently of the worker
  extraction before choosing additional throttling or bounded I/O concurrency.
- Add representative tag/job counts and network-storage measurements before
  extrapolating the synthetic results to large production libraries.

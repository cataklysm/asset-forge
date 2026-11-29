# Jobs grouped by operation

The requested journey is one collapsed row per user-started operation, with progress and failures visible,
and individual job details/actions available on expansion. The user selected grouping by operation.

## Behavior

- Each enqueue call gets a durable identity. Analyses and captions explicitly carry that identity across
  500-job insertion chunks. Ordinary URL submissions share one identity per submission. Website discovery
  and downloads share the extraction identity, including repeated imports from the same saved extraction.
- Retries and provider rerouting preserve operation membership. Deduplication still creates each job once;
  a job shared by extractions belongs to its original operation rather than being counted repeatedly.
- Operation summaries are aggregated in SQLite before pagination. Active operations sort first. Status
  and provider filters select operations containing matching jobs; the summary always counts all members.
- Opening a row mounts the existing virtualized job table with an indexed operation filter. The normal
  individual cancel/retry/file actions remain available. Global job actions retain their original scope.
- Background changes update counts while preserving the expanded row. Summary-read errors have Retry;
  clearing the last page returns to a valid page.

## Migration

- `0028_job_operations` adds nullable identity/name columns and an index. Existing job execution fields
  and payloads are untouched. `0029_backfill_gallery_operations` recovers historical gallery membership
  only from explicit persisted lineage. A historical shared download uses its oldest recorded extraction.
- Legacy jobs without reliable lineage remain singletons; no timestamps or asset/type heuristics merge them.
- Test fixtures exercise upgrade from the previous schema, unchanged job data, SQLite integrity, automatic
  backup behavior and reopen. Recovery uses the existing pre-migration backup/restore flow; there is no
  automatic destructive down-migration. No live user workspace was migrated during this task.

## Evidence

RED checkpoint `ccd05a1`: three SQLite tests executed and failed because operation columns/queries were
absent. RED checkpoint `a6a50f2`: two renderer tests executed and failed against the flat overview.

Passing checks:

| Check | Result |
| --- | --- |
| `pnpm --filter @assetforge/core test` | 1,246 tests |
| `pnpm --filter @assetforge/persistence test` | 711 tests |
| `pnpm --filter @assetforge/contracts test` | 356 tests |
| Desktop job operations, individual job screen, job IPC, shell and site-discovery test files | 153 tests |
| `pnpm typecheck` | All workspace packages passed |
| Targeted ESLint | Zero errors; style warnings remain |
| `pnpm audit --prod --json` | Zero vulnerabilities |

The full persistence run initially exposed a historical migration fixture using the current writer against
its old schema. It now seeds historical SQL directly and verifies every original column survives upgrade;
the complete persistence rerun passed. A concurrently loaded native smoke timed out once while waiting
for the overview; its isolated rerun passed.

`node apps/desktop/test/native/run-unified-import-smoke.mjs` passed with an isolated test preload built
from current source, Vite development rendering and synthetic IPC. It verified compact operation counts,
no eager member request, expansion scoped to the operation, a virtualized 1,000-job detail table and zero
renderer errors. Screenshots under `.test-build/job-operations/` were inspected at 1024 × 640. Existing
import/popover checks also cover 1280 × 800. Native responses are synthetic; real validated SQLite IPC
is separately covered in `jobs-ipc.test.ts`.

Formatting/whitespace checks passed. Coverage percentages were not instrumented; no percentage claim is made.
The entire desktop suite was not rerun; the affected desktop flows were tested. No Next.js build was run.

## Asset names before the first download

The operation query also resolves a discovery-only job's target through its saved `site_crawl` record.
The current asset name takes precedence; the captured target name is a fallback when that asset is gone.
Inbox crawls keep a null asset name. No payload rewrite or migration is required.

RED checkpoint `0269aa1` demonstrated null asset names for queued and running crawl-only operations;
the inbox control passed. After the query correction,
`pnpm --filter @assetforge/persistence test -- test/site-crawl-repository.test.ts test/job-repository.test.ts`
passed all **97 tests**. Persistence typechecking, formatting and whitespace checks passed; targeted lint
reported zero errors with existing JSDoc warnings. The production dependency audit reported zero vulnerabilities.

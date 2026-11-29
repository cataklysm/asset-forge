# Unified asset import: implementation and verification

Source plan: [Unified asset import](../superpowers/plans/2026-11-29-unified-asset-import.md).

Implementation branch: `feature/unified-asset-import`. Integrated into main on 2026-11-29 after the owner's approval.

## Implemented journeys

- One Import button opens an anchored chooser with the captured destination, an asset role and the three
  existing sources. Assets and Inbox share the entry point; an empty file list opens the same chooser.
- Asset import roles are remembered per asset within one workspace session. Another asset starts with its own
  role, and opening another workspace resets this memory. File-list role filters remain independent.
- Disk files can be dropped onto the asset's Files panel or Inbox, including populated grid and table views.
  Hover names the destination and role; normal text/link drops retain their behavior.
- Picker and drop share one guarded local-import controller. Asset and role are captured before asynchronous
  work. ZIP-containing batches wait for one explicit Unpack / Import as file / Cancel decision; cancellation
  imports none of the batch, including its ordinary files.
- The existing import progress, cancellation, result strips and refresh rules remain in use. Local imports keep
  the existing navigation guard. URL downloads and gallery extractions retain their background job lifecycles.
- Successful imports hidden by active filters offer Show imported files, which clears the filters. URL outcomes
  link to Jobs, and the gallery dialog offers Extractions through the workspace's existing guarded navigation.
- Storage availability applies to header actions, empty-list actions and drops. Repeated drops report the busy
  state without sending a second import. Oversized source batches are refused before any file is submitted.

## TDD checkpoints

| Stage | Commit | Runtime evidence |
| --- | --- | --- |
| RED: source chooser, ZIP drop and disk-file bridge | `50b9fdd` | Five selected tests failed: the chooser/drop surface and preload method did not exist |
| GREEN: common local flow and sources | `31f1c38` | The selected five tests and all 184 preload/asset/Inbox/ZIP/shell tests passed; native bridge smoke passed |
| RED: hover, availability, filter recovery and Jobs link | `c0f19b5` | Four selected runtime tests failed on these missing behaviors |
| GREEN: explicit outcomes and guards | `cbbee26` | Those four tests passed |
| Refactor and boundary coverage | `df3aa78` | Local asynchronous orchestration moved to module-level functions; edge tests and native UI smoke passed |
| RED: unavailable empty-list action | `581c960` | The header was disabled but the empty-list action still appeared enabled |
| GREEN: shared empty-list action | `12525fa` | All 129 asset and Inbox renderer tests passed, including the strengthened availability regression |

## Guarantees and tests

| Guarantee | Evidence |
| --- | --- |
| One chooser retains the three sources, shared role and Escape focus restoration | `test/renderer/asset-screen.test.tsx`, existing source and shell regressions |
| A mixed ZIP/file drop waits for one decision and sends the captured asset/role | Asset screen renderer tests and native UI smoke |
| Grid and table drops work with existing files already displayed | Parameterized populated-view asset screen tests |
| Cancelled ZIP batches import no ordinary files, and rapid drops send once | Asset screen renderer tests |
| Inbox drops omit an asset target and never open the file picker | `test/renderer/inbox.test.tsx` |
| Per-asset role memory resets with another workspace | `test/renderer/import-preferences.test.tsx` |
| Synthetic Files and source batches over 1,000 are refused with fixed errors | `test/preload.test.ts`, asset screen renderer tests |
| A late picker response cannot import after its asset changes | Asset screen renderer test |
| Child drag transitions do not flicker; Escape, blur and dragend reset hover | `test/renderer/file-drop-zone.test.tsx` |
| Unavailable storage blocks both visible entry points and drops | Asset screen renderer regression with the actual AppShell storage state |
| Active filters can be cleared after successful import | Asset screen renderer test |
| Queued URL outcomes close and navigate to Jobs | Asset screen renderer test with workspace navigation context |
| Real disk-backed File objects cross the sandboxed preload correctly | `test/native/unified-import-bridge-smoke.mjs` |
| Popover geometry, ZIP target/role and confirmation work in native Electron | `test/native/unified-import-ui-smoke.mjs` at 1280 x 800 and 1024 x 640 |

Test paths above are relative to `apps/desktop`. Real ZIP expansion, streaming, file placement, cancellation and
existing duplicate rules continue to run through the unchanged core/storage implementation and integration suite.

## Commands and results

- Initial RED: `pnpm --filter @assetforge/desktop test test/preload.test.ts test/renderer/asset-screen.test.tsx -t
  'unifies import|drops a mixed|cancelling a dropped|rapid drops|resolves native dropped'`: five failed as intended.
- Core feature regression runs include preload, asset screen, Inbox, ZIP choice, shell, drop-zone and preference
  tests. The five additional edge tests and the populated grid/table cases passed independently.
- After integrating main at `863ef25` into the feature branch, `pnpm -r --workspace-concurrency=1 test` passed:
  **5,528 tests**, one pre-existing conditional seed skipped. The final empty-list correction was then checked
  with all **129 asset and Inbox tests** and a complete renderer rerun: **1,350 tests passed across 80 files**.
- Workspace typechecking and formatting passed. Lint passed with zero errors and 800 style warnings, including
  existing warnings and remaining length/documentation warnings in the new UI components.
- `pnpm audit --prod --json` reported zero vulnerabilities. No dependency was installed.
- The isolated `electron-vite build` passed. A shared pure import-limit subpath keeps the sandboxed preload
  small (about 5.45 kB) without bundling the contract validation library. The stable `apps/desktop/out` main
  bundle was checked before and after the isolated build and remained unchanged.

## Native validation scope

Both native smoke runners use a separate temporary Electron profile, temporary disk fixtures and a copied
runtime. They never open or migrate the owner's workspace or change saved import profiles.

The bridge smoke uses Chromium's file-input protocol to create real disk-backed File objects, then calls the
production contextBridge method. It also checks that a synthetic JavaScript File is refused.

The UI smoke runs actual AppShell and AssetScreen components with the production sandboxed preload.
Disk-backed files are added to a browser DataTransfer and dispatched as drag events. IPC import outcomes are
synthetic: this test proves the native/UI handoff and exact import request, not actual archive expansion or a
physical Explorer mouse gesture. The existing core/storage tests provide the archive and persistence evidence.

Native UI checks cover viewport-bounded popovers, captured Texture role, a mixed file/ZIP drop, Cancel before
submission, Unpack followed by exactly one correctly targeted import request, no picker call and no browser file
navigation. Screenshots were taken from fresh offscreen paint frames and visually inspected. An early capture
attempt used an unsupported timing/path and was replaced by synchronized native paint evidence before passing.

## Preserved boundaries

- Local imports accept at most 1,000 source paths; archive budgets remain 5,000 entries and 20 GiB across one
  call. Gallery profile limits of 1,000 pages / 20,000 URLs are separate.
- Existing local content-duplicate reporting and global URL skipping are preserved.
- Local imports retain the navigation guard; recursive folder imports, per-archive choices and background local
  import sessions remain follow-ups from the source plan.
- No schema migration or change to live files, profile settings, secrets or the stable build is required.
- Coverage instrumentation is not configured and `@vitest/coverage-v8` is not installed. No coverage percentage
  is claimed; validation consists of the executed regression/integration tests and native evidence above.

## Main integration

The owner approved merging after review. A fresh fetch confirmed that local and remote main were still at
`863ef25`, already an ancestor of the tested feature head `3441851`. The clean main worktree advanced by
fast-forward, without source conflicts or further application changes. The existing suite, renderer, native,
typecheck, lint, formatting and isolated-build evidence therefore applies to the integrated code unchanged.

The production dependency audit was repeated before the documentation commit and reported zero vulnerabilities.
The stable `apps/desktop/out` build and the owner's untracked `gallery-import-konzept.md` were left untouched.

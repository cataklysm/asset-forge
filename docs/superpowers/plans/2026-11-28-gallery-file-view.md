# Gallery File View Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** With a file kind chosen, the asset gallery lists the matching files of all assets instead of asset tiles.

**Architecture:** `files:list` learns an optional `asset` filter (properties of the file's asset) and every file
record names its asset. The gallery screen renders the existing `FileBrowser` over the scope `all` with that filter
while its kind filter is set.

**Tech Stack:** TypeScript, Zod, Drizzle on better-sqlite3 (FTS5 `asset_search`), React, Vitest.

**Spec:** `docs/superpowers/specs/2026-11-28-gallery-file-view-design.md`

## Global Constraints

- `docs/code-style.md` is binding; `pnpm lint` ends with 0 errors and at most 766 warnings; `pnpm format:check` and
  `pnpm typecheck` pass.
- No migration, no change to the search index, `DERIVED_DATA_VERSION` unchanged.
- No explanatory text in the layout; labels in `labels/`, buttons and chips from `ui.ts`, no colour literals.
- An asset is linked through the `Link` component.
- Tests never launch the app, never open a real dialog or browser and never call the network.
- Repository content is English. No attribution lines in commit messages.

## Review Focus

- A file filter with `asset` and a scope other than `all` is refused as `invalid_request`.
- A tag carried only by the asset (not the file) matches in file view; a tag carried only by a sibling file does not.
- A trashed, pending or failed file and an inbox file never appear with `asset` set, also not for `asset: {}`.
- A requested tag or search that matches nothing yields an empty page, not an error.
- Switching the kind back to `Any` returns to the asset tiles at their kept position; the file view's position
  survives opening an asset through the asset link and coming back.

---

### Task 1: Contract

**Files:**
- Modify: `packages/contracts/src/analysis.ts`, `packages/contracts/src/files.ts`
- Test: the contracts test file that covers `files:list` and `FileRecordSchema`

**Interfaces (produces):**

```ts
/** Properties the asset of a listed file must have; an empty object means any asset. */
export const FileAssetFilterSchema = z.object({
  typeId: IdSchema.optional(),
  status: AssetStatusSchema.optional(),
  projectId: IdSchema.optional(),
  query: z.string().max(200).optional(),
  tagNames: z.array(TagNameSchema).max(10).optional(),
});
export type FileAssetFilter = z.infer<typeof FileAssetFilterSchema>;
```

- `FileListFilterSchema` gains `asset: FileAssetFilterSchema.optional()` and a refinement: `asset` present with a
  scope other than `all` fails parsing (the IPC layer answers `invalid_request`). `files:list` extends the shape, so
  check that the request schema of `ipc-files.ts` keeps the refinement.
- `FileRecordSchema` gains `assetName: z.string().nullable()` directly after `assetId`.

- [ ] Tests: `asset` with scope `inbox`, `asset` and `trash` is refused; with `all` accepted; `asset: {}` accepted;
  a record without `assetName` is refused.
- [ ] Implement, fix every fixture and builder of `FileRecord` across the workspace (`assetName: null` or the
  asset's name where the fixture has an asset) so `pnpm typecheck` passes.
- [ ] `pnpm typecheck`, contracts tests, commit.

### Task 2: Persistence and core

**Files:**
- Modify: `packages/core/src/file-list.ts`, `packages/core/src/ports/file-repositories.ts` (the `FileQuery` type),
  `packages/persistence/src/file-list.ts`, `packages/persistence/src/file-records.ts`,
  `packages/persistence/src/file-repository.ts`, `packages/persistence/src/analysis-target-reader.ts` and the
  caption target reader where they build a file filter
- Test: the persistence file list tests, `query-plans.test.ts`, target reader tests

**Rules (from the spec):**
- With `asset` present a file matches only when it is complete, outside the trash, has an asset, and that asset has
  `typeId`, `status`, membership in `projectId`, and matches `asset.query` by the gallery's full-text rule (reuse
  `matchingAssetIds` / the helpers of `asset-search.ts` and `asset-filters.ts`; do not copy the rule).
- With `asset` present every name in the file filter's `tagNames` is satisfied by the file itself or by its asset
  (`hasAssetTag`); `asset.tagNames` are tags the asset itself must carry. Without `asset` the meaning of `tagNames`
  is unchanged.
- An unknown tag or a search without words that can match yields the empty list.
- Every record carries `assetName` (the asset's name, null without an asset), also the records answered by the
  single-file channels and batches.
- The list still pages by `imported_at desc, id desc`; add a query plan test for the `asset` condition that pins
  that no full scan of `asset` or `file_tag` appears per row.
- A `fileFilter` target of `analysis:preview`/`enqueue` and `captions:preview`/`enqueue` honours `asset`.

- [ ] Failing tests for each rule above and each Review Focus line that concerns the list.
- [ ] Implement; run `pnpm --filter @assetforge/persistence test` and `pnpm --filter @assetforge/core test`.
- [ ] Commit.

### Task 3: Renderer

**Files:**
- Modify: `apps/desktop/src/renderer/src/list-state.ts`, `hooks/useShellState.ts`, `screens/AssetsScreen.tsx`,
  `components/AssetToolbar.tsx`, `components/FileBrowser.tsx` and its tile, table and toolbar parts,
  `components/FileDetailsPanel.tsx`
- Create: files for the gallery's file view as the code style asks (one subject per file)
- Test: `apps/desktop/test/renderer/`

**Rules (from the spec):**
- File view exactly while `filters.fileKind !== ''`. The body is `FileBrowser` with scope `{ kind: 'all' }` and the
  filter `{ kind, role: fileRole, tagNames, asset: { typeId, status, projectId, query } , caption, proposals }`
  (the debounced, trimmed query; empty choices left out; `asset` always sent, at least `{}`).
- One filter bar: the gallery toolbar. The file browser's own filter controls are not shown in this view; the
  toolbar shows the `Caption` and `Proposals` filters only in file view, and they are cleared when the kind goes
  back to `Any`.
- `Analyse all` / `Caption all` send `{ kind: 'fileFilter', filter }` with the same filter (`Caption all` disabled
  while `Proposal` is on); in asset view they are unchanged.
- No Selection column in file view.
- A prop of `FileBrowser` (for example `showAsset`) adds the asset name as a `Link` on tiles, an `Asset` column in
  the table and an asset row in the file detail dialog; the Files tab, inbox and trash do not set it. Activating
  the link opens the asset through the screen's `onOpen` and does not open the viewer or change the selection.
- The shell state keeps the file view's state (view, scroll position, opened file, selection — the same shape the
  inbox keeps) beside the asset list state; both survive navigation; a filter change starts the file list at the
  top.
- A tag rename rewrites the filter as it does today; the file list reloads on `renameToken` like the other lists.
- Empty text `No matching files`.

- [ ] Failing DOM tests: kind chosen shows file tiles and no asset tiles; `Any` shows asset tiles again; the request
  of `files:list` carries the mapped filter; asset link calls `onOpen` with the asset id and does not open the
  viewer; `Analyse all` sends a `fileFilter` target; Caption filter visible only in file view; file view state
  survives a remount of the screen.
- [ ] Implement; run `pnpm --filter @assetforge/desktop test`.
- [ ] `pnpm lint`, `pnpm format`, commit.

### Task 4: Integration

- [ ] Merge both lanes, run `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm -r --no-bail test`,
  `pnpm --filter @assetforge/desktop build`.
- [ ] Whole-branch review, one fix wave.
- [ ] Update `ReadMe.md`, `docs/backlog.md` (manual checks, deferred items) and the project notes.

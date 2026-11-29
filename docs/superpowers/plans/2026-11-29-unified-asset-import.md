# Unified asset import plan

Status: implemented on `feature/unified-asset-import` and merged into main on 2026-11-29 after the owner's approval.

## Capability

An asset has one visible Import entry point. File selection, dropped files, direct download URLs and gallery
extraction share the same destination and role controls. Dropping files is a shortcut into the existing local
import flow. ZIP files ask for an explicit unpacking decision before any file in that batch is imported.

## Current implementation

| Surface | Current behavior | Reuse or change |
| --- | --- | --- |
| `components/AssetHeader.tsx`, `ImportControls` | Role select followed by Import files, Import from URLs and Import from site | Replace the three buttons with one compact import popover; keep analysis actions separate |
| `screens/AssetScreen.tsx`, `importFiles` | File picker, ZIP question, local import, progress and result | Extract one shared local-import controller used by picker and drop |
| `components/ZipChoiceDialog.tsx` | Unpack, Import as file, Cancel; one decision for all ZIPs in a selection | Reuse the behavior and improve context and action hierarchy |
| `components/UrlImportDialog.tsx` | Validates direct URL lists and queues downloads | Reuse the form and existing Jobs integration |
| `components/SiteImportDialog.tsx` | Profiles, gallery extraction and explicit import of its results | Keep existing extraction lifecycle and Extractions page |
| `components/SourceList.tsx` | Stores source references on the asset | Keep source metadata distinct from actually starting an import |
| `src/preload/index.ts` | Generic validated-channel invocation bridge | Add a narrow bridge for resolving real dropped disk files |
| `packages/core/src/workspace-import.ts` | Imports local sources sequentially with a fixed asset/role and shared archive budget | Keep storage, placement, cancellation and result semantics |

Component paths above are relative to `apps/desktop/src/renderer/src`, except the explicitly named preload/core
paths. There is no existing file-drop handler in the application source.

## Proposed interaction

### One entry point

Use one `Import` button with a chevron, in the asset header. Clicking it opens a small anchored popover:

```text
Import                                      [x]
Destination    Current asset
Import as      Reference                   [v]
------------------------------------------------
Files…                      Choose local files
File URLs…                  Direct downloads
Website / gallery…          Extract with a profile
```

- Destination is the current asset, displayed for context rather than another asset selector.
- The role control lives inside this shared entry point. Initially use Reference, then remember the last
  explicitly chosen role per asset for the current workspace session. This does not change file-role filters.
- Source descriptions can be tooltips; there is no permanent introductory paragraph or new row of large cards.
- Choosing a source closes the popover before opening the picker or source form. Do not stack dialogs.
- The resulting URL/gallery form shows the captured destination and role so the user can check them before
  submitting. Cancel returns focus to Import. Gallery profile management stays in its existing flow.
- Keep existing source forms initially. Extract their body components only where needed for consistent target
  presentation; do not build a universal form that mixes XPath, file picking and URL text areas.
- Reuse existing tokens, icons, button styles and focus behavior. Product labels remain English to match the app.
- The empty Files view offers the same Import action and a short drop hint, without reproducing three buttons.

### Drag and drop

- The Files panel is a drop target in both grid and table view, including populated and filtered lists. The
  import popover can also expose the same drop target. Other asset tabs do not silently accept a file import.
- Only external disk-file drags activate the overlay. Internal selections, dragged text and browser links do not.
- While hovering, show a restrained overlay with `Add files to <asset>` and the current import role. Remove it
  reliably on drop, leaving the panel, Escape or losing the window drag session; child elements must not flicker.
- On drop, capture workspace, asset ID and role before the first asynchronous operation. A later selection,
  navigation attempt or role change must not redirect this batch.
- Normal files start through the existing import flow without a second confirmation or picker. The role is
  visible before releasing the files, and can be changed in Import before dragging.
- A ZIP-containing drop enters the same ZIP-choice step as picked files. Do not auto-unpack merely because
  the ZIP came from a drop.
- Unsupported folders or non-disk File objects receive a concise result. Recursive folder import is a separate
  feature; do not mistake `import-directory.ts` for a folder importer: it only remembers the picker's directory.
- Prevent the browser from navigating to dropped files outside an accepted target. Do not globally consume
  ordinary text/URL drops in editable fields.

### ZIP choice

Use one compact dialog for the complete batch, not one prompt per archive:

```text
Import ZIP archives
2 archives + 14 files
Destination    Current asset · Reference

[Cancel]       [Import archives as files]       [Unpack and import]
```

- Primary: Unpack and import. Import each eligible entry as an individual file with the captured asset/role.
- Secondary: Import archives as files. Keep each original ZIP as a single imported file.
- Cancel, Escape or closing the dialog imports nothing from the batch, including its ordinary files.
- The choice applies only to this batch. No sticky auto-unpack setting in this first change.
- Mixed batches preserve their order and the existing shared archive budget. Ordinary files import normally
  after confirmation, whichever archive treatment was chosen.
- Preserve existing flat archive import: entry folders are not reconstructed, nested archives are not unpacked,
  and source archives are not deleted or modified.
- Show a single archive name or an archive count; a long list stays bounded and scrollable. Detailed archive
  inspection/counting before confirmation would require additional work and is not implied by this design.

### Progress and outcomes

- Use one consistent status strip for the active operation; do not add a blocking progress dialog.
- Local files: show progress, cancellation and the existing imported/failed/duplicate information.
- Direct URLs: report queued, already present, already queued and invalid inputs; link to Jobs when applicable.
- Gallery: report that extraction was queued, link to Extractions, retain review before downloads are queued.
- Preserve the distinction between queued, extracted and imported. Opening or closing a source form must not
  start, cancel or complete an extraction implicitly.
- If an active filter hides new files, offer Clear filters in the outcome rather than reporting an empty success.
- Keep lists and errors bounded. Large imports must not turn the popover or results into a full-height file list.

## Constraints and implementation contract

### Shared target and local controller

Introduce a renderer import context containing the captured workspace identity, asset ID/name and role. Pass
the same `FileTarget` to existing `files:import`, `files:importUrls` and gallery enqueue operations. Reset drafts
when their workspace changes and refuse stale targets at submission.

Extract local orchestration from AssetScreen into a focused controller or hook: choose/receive sources, reject
repeated activation, resolve the ZIP decision, call the existing import, observe progress and refresh outcomes.
Picker and drop both call this controller. Mirror the single entry point in Inbox with a null target when this
shared component is adopted there; avoid maintaining a second copy of the local-import orchestration.

Keep one accepted local batch at a time. A repeated activation while picking, deciding or importing must not
submit twice. A second drop while busy reports that an import is running; it is neither silently ignored nor
silently scheduled. Separate per-file archive choices or multiple simultaneous local batches would require a
different request contract and are outside this first implementation.

### Electron bridge

Use Electron's documented `webUtils.getPathForFile` in the sandboxed preload for real dropped File objects.
Do not use the removed nonstandard `File.path`, read every file into renderer memory, or expose Node/FS access.
Add a narrowly typed helper to `src/preload/api.d.ts` and the renderer's existing global API type. Return only
the data the existing import flow needs; catch invalid/non-disk inputs and do not leak paths in error messages.

The main process still validates requests and verifies sources through the existing file-opening boundary.
Check the real Electron drag path early in a native smoke test, not only a jsdom test with synthetic File objects.

Reference: [Electron webUtils](https://www.electronjs.org/docs/latest/api/web-utils), verified against the official
Electron documentation through Context7 while preparing this plan.

### Existing limits and policies

- Local `files:import`: at most 1,000 source paths per call. Refuse oversized batches with a clear count before
  starting; do not silently truncate them or split them into calls that reset the archive budget.
- ZIP expansion: at most 5,000 archive entries, directories included, and 20 GiB declared uncompressed data
  across all archives in one call. Keep these bounds for this UI change and surface an understandable refusal.
- Gallery profiles: up to 1,000 pages and 20,000 discovered file URLs. These do not raise ZIP limits.
- Preserve streaming, staging, hashes, metadata, cancellation and archive-entry validation in core/storage.
- Preserve current duplicate rules: local imports report content duplicates; URL/gallery import keeps its
  existing global URL skipping and location reporting. A unified entry point does not silently unify policies.
- Preserve existing IPC channel names, requests, job types and persistence. The first implementation needs no
  database migration, new queue service or universal import table.
- Trashed/read-only assets, a closed workspace or unavailable storage must not accept an import through drop
  while the equivalent button is unavailable.

### Navigation and background work

Local imports currently keep `onBusyChange` active and block navigation. URL downloads and gallery extractions
already run through their respective background job flows. Moving their buttons does not remove this difference.

Keep the local navigation guard in this scoped implementation. If navigating during a local/ZIP import is also
wanted, handle it as a separate capability: workspace-owned operation IDs/status/results, progress observers
independent of AssetScreen mounting, explicit workspace-close behavior, and recovery expectations. Do not simply
remove the guard and lose cancellation/results when the asset unmounts.

## States

```mermaid
flowchart TD
  Button[Import button] --> Choose[Choose source and role]
  Choose --> Picker[File picker]
  Choose --> URLs[Direct URL form]
  Choose --> Gallery[Gallery form]
  Drop[External files dropped on Files] --> Capture[Capture destination and role]
  Picker --> Capture
  Capture --> Check{Contains ZIP?}
  Check -->|No| Local[Existing local import]
  Check -->|Yes| Zip[One ZIP decision for the batch]
  Zip -->|Unpack or keep archive| Local
  Zip -->|Cancel| Idle[No import started]
  URLs --> Downloads[Jobs and download outcome]
  Gallery --> Extraction[Extractions and explicit review]
  Local --> Result[Progress and import outcome]
```

The local controller should represent idle, picking, deciding archives, importing and settled explicitly.
Cancellation before submission leaves no import; cancellation during import keeps the already imported files,
finishes the current item and stops before the next, matching existing core semantics.

## Delivery order

1. **Unify the entry point.** Replace the three asset import buttons with Import and the shared role/source
   popover. Capture targets and reuse source dialogs. Cover focus, keyboard access and asset isolation.
2. **Share local orchestration and ZIP presentation.** Reuse the existing ZIP behavior for mixed selections,
   progress and cancellation. Keep picker results and import semantics equivalent before adding drop support.
3. **Add the native file-drop bridge and Files drop surface.** Start with a real Electron smoke for one file,
   multiple files and a ZIP, then add renderer/native regressions for invalid inputs and repeated drops.
4. **Align outcomes and Inbox.** Reuse the entry component and local controller with a null Inbox target; verify
   bounded layouts, filter-hidden imports and Jobs/Extractions links. Do not expand this into an asset redesign.

## Acceptance and validation

- An asset shows one import entry point; all three existing import sources remain reachable by keyboard.
- Picker and drop send the same selected asset and role to core. Source forms show that destination accurately.
- One file and multiple files drop correctly onto either grid or table, including a populated, filtered view.
- One ZIP, multiple ZIPs and mixed ZIP/file batches ask once; each of the three answers has the stated effect.
- No import starts before a ZIP decision. Closing the dialog, unmounting while choosing or Escape cancels it.
- No duplicate request from rapid clicks, drop bubbling, repeated drops or switching a source while busy.
- Existing local duplicate reports, global URL skipping, captured gallery targets and partial-cancel results
  remain covered; do not rewrite these policies as part of the UI work.
- Broken, encrypted, oversized and nested archives keep their existing handling; a failed entry does not erase
  already imported files. Normal originals and ZIPs remain unchanged on disk.
- Folders, dragged URLs/text, synthetic Files, read-only assets and unavailable storage behave explicitly.
- Real Electron smoke verifies disk-path resolution, ZIP confirmation, import into the intended asset, focus
  restoration and no default browser file navigation. Synthetic renderer File tests alone are insufficient.
- Small-window checks verify the popover, ZIP dialog and result lists remain bounded at 1024 x 640.
- Run focused renderer/preload/core regressions, workspace typecheck, lint and format checks. Verify the desktop
  build separately from the user's stable output, as in the existing workflow.

## Open decisions and handoff

No blocking clarification is needed to implement the proposed default: one popover, one role, one archive
decision per batch and reused backend paths. Folder recursion, persistent default roles, per-archive decisions,
changed import limits and navigation during local imports are explicit follow-ups if requested.

Implemented after the owner's approval, with the local navigation guard and existing import limits preserved.
Validation and any remaining boundaries are recorded in `docs/testing/unified-asset-import.tdd.md`. Live assets,
profiles and storage are not changed by the test fixtures.

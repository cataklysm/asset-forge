# Backlog

Findings from the phase 1, phase 2, phase 3a, phase 3b, UI redesign, image viewer, phase 4a, phase 4b, file trash, editable prompts, tag rename and merge, ZIP import, asset sources, several vision providers, generation studio and video playback reviews that were deliberately not fixed. Nothing here blocks the next phase; triage the list whenever a plan touches the area.

## What belongs here

An entry belongs here only if it (a) can affect a person using the app (a wrong result, lost data, a confusing or broken screen, a real performance or security problem), (b) needs a decision of the owner, (c) is a deliberately deferred feature or scope item, or (d) is a manual check the owner still has to do.
Notes that are unreachable, harmless, theoretical or code-only, missing tests for low-risk behaviour that otherwise works, and duplicates do not belong here.
Small findings in code that is being changed anyway are fixed in the same change instead of being written down.

## Requested features

Asked for by the owner on 2026-11-26; none is designed or scheduled yet. Each needs a design before a plan.

- **Duplicate check by hash.** The content hash is used to avoid duplicates. Today an import only reports that a file with the same SHA-256 already exists (`duplicateOf`, counted in the inbox's import result) and imports it all the same. Decided by the owner: a duplicate is never skipped (files would be missing and the user would wonder why) but is clearly identifiable, on an import into an asset as well as into the inbox; the check is workspace-wide (the same content may already sit in another asset the owner did not think of searching for); there is a "Find duplicates" action for what already exists; files in the trash do not count. Open for the design: how a duplicate is marked and where the marker stays visible after the import (tile, table, detail dialog, filter), how the other copies are reached from it, what "Find duplicates" shows and which actions it offers, and whether a stored hash index is needed. Order decided by the owner (2026-11-28): after the image captions and their training-set export; both are built, so this comes next.

## Correctness and robustness

- Reads are not ordered against `close`.
- The same folder reached through a drive letter and a UNC path is reported as `workspace_duplicate`.
- `EPERM` from a locked file is reported as `storage_access_denied` (Windows answers it for read-only files too, so only `EBUSY` is mapped to `storage_in_use`).
- Migrations path for the packaged app.
- Hashing moves off the main event loop once jobs exist.
- A built-in template whose version row is missing is only repaired the next time the workspace is opened.
- Preview requests are not cancelled when a tile scrolls away; that needs a cancel signal from the renderer.
- The session failure memory of the preview service also remembers worker timeouts and crashes (the pool reports every failure as the same `none`/`null`); it now keeps at most `MAX_REMEMBERED_FAILURES` (10 000) keys per memory, the oldest forgotten first.
- The derived-data rebuild still runs on the main process while a workspace opens (about 1.7 s at 10 000 assets); it yields to the event loop between batches of 500, but each batch blocks it. The step also runs on every new workspace.
- `files:assignMany` holds the exclusive workspace queue for the whole batch.

## IPC and security

- Track dialog-granted paths: `files:import` and `workspace:open` currently accept any absolute path sent by the renderer.

## Renderer

- In-place list updates (`docs/superpowers/specs/2026-11-27-in-place-list-updates-design.md`), known limits: a patch replaces loaded rows and never adds or removes one, so with a status filter on the Jobs screen a job that left the filter keeps its row, a job that entered it does not appear, and pages loaded afterwards are shifted, until the filter is set again or a `jobs` change refreshes the list; the same holds for a file list with a filter the analysis moves a file into or out of (for example Proposals). The asset gallery, the projects list, the prompts list and the asset header (cover, tags) do not react to background jobs. More than 100 changed loaded records in one poll fall back to a refresh of the visible pages. An action on the Jobs screen reloads through its key and is followed by one redundant in-place refresh from the feed.
- In-place list updates, not checked in the running app: whether the virtualised grid keeps its visual position when a refresh changes the total above the visible area, and how a large analysis batch feels on the asset Files tab and the Jobs screen.
- The project member table still pages by 50 instead of scrolling endlessly like the other lists.
- No settings for the cache size and location; the preview worker timeout (30 s) is a constant.
- The failed-measurement memory of `measureVideo` is keyed by format and source path, so a video changed in place keeps its failed measurement for the session.
- `Cache-Control` max-age on previews assumes the content of a file ID never changes (true until working-file re-hashing in phase 6).
- Focus is lost when a focused placeholder becomes a Retry button.
- Multi-file Detach is a renderer loop over `files:unassign`.
- Retry on the storage banner during an import remounts the page and clears the busy block; navigation and "Import files" are free while the main process still imports, and the result strip is lost.
- The asset Files tab batch tag changes bypass the action guard (the tags dialog is modal; a guard would silently drop a typed tag).
- The Selection column is empty after a remount while the selected page is not loaded.
- Candidate, not verified: the tile menu in the last visible row and the "More" menu at the bottom of the file dialog panel may be clipped.
- Image viewer, left out on purpose: neighbouring files are not preloaded; 16-bit and wide-gamut TIFF are converted to 8-bit sRGB in the PNG rendition; the viewer cannot be opened from the asset gallery (only from file lists).
- Image viewer zoom: a fast Ctrl+wheel can lose zoom steps; a `reduced` rendition at 100 % is upscaled by a non-integer factor.
- Image viewer layout: Fit uses the whole-number `clientWidth`/`clientHeight` of the frame, so at a fractional `devicePixelRatio` the fitted box can be up to half a CSS pixel larger than the real stage and loses an edge pixel (measure with `getBoundingClientRect` and floor to the device grid); a rotated layer can sit half a device pixel off the box; the stage's own position on screen may be off the device grid; Ctrl+wheel over an on-stage arrow does not zoom; the tag input is named "Add image tag" for non-image files too; a horizontal film-strip scrollbar clips the tiles; the toolbar is cut off in very narrow windows. Untested: Fit ignoring a client area shrunk by scrollbars; no on-stage arrows for a list of one file.

## Code structure

- Readability for a human developer (owner's request, 2026-11-27): the code is hard to follow and to extend by hand. Wanted as a rule for new code and as a pass over the existing code, without behaviour changes: every function documented with a description, its parameters and its return value; no promise-returning functions defined inside other functions where a named module-level function or a small state machine does the job; large files split by responsibility (`site-sessions.ts` done in the readability pilot, `provider-store.ts`, `FileBrowser.tsx`, `start()` in `index.ts`); descriptive names instead of one-letter ones, also in tests; a developer guide (`docs/architecture.md`) with one request traced from click to database and recipes for common extensions; Prettier and ESLint to hold the rule.
- Readability pilot leftovers (2026-11-28): `download-handler.ts` is close to 400 lines, most of it doc comments; `sessionHop` and `fetchHop` stay promise executors with small closures; `PageLoad.poll` sets `isPolling` once and never resets it, so the poll started by `dom-ready` is the only one of a load (behaviour kept); the session hop is not pinned to the vetted address (the session's request filter vets the host a second time, by design).
- Renderer AI readability leftovers (2026-11-28): `JobsScreen`, `GenerationStudio` and `StudioForm` keep component bodies over 40 lines, almost all of it JSX.
- The workflow progress rule exists three times: `progressOf` in the adapter, the SQL of the asset list, and the in-memory fake (adapter and SQL are pinned to agree by `workflow-repositories.test.ts`; the fake is not).
- `AssetsScreen`, `AssetScreen` and `FileBrowser` are large and want splitting.
- `FileBrowser.tsx` should hand its viewer state machine to a `useViewerList` hook.
- Core ports split (2026-11-28, `packages/core/src/ports/`): the type names `StorageRef`, `GenerationFileRef`, `GenerationPromptRef` and `WorkspaceMeta` (and the field `NewGeneration.promptRef`) keep the short forms `Ref` and `Meta`, which the style file does not list as established; renaming them touches persistence, desktop and the core bodies. `GenerationRow` is a plain alias of the contracts type `Generation` and could go. `RemoteFileError` takes `retryAfterMs` as a positional parameter beside an options object holding `cause` and `status`. The repository methods still take their arguments as inline object types (one per method) rather than named request types, so implementers repeat them. `JobRepository` documents `FILE_DOWNLOAD_JOB` and `analysisJobFields`/`downloadJobFields` behaviour, so the persistence port knows two job types by name.
- Core file readability pass (2026-11-28): `ImportRun` in `import-file.ts` and `ArchiveRun` in `import-archive.ts` are plain mutable records passed between steps rather than classes; turning them into classes would move the journaled order into methods, which this pass avoided.
- Core domain readability pass (2026-11-28): `settleGenerationOfJob` stays in `generations.ts` because `file-trash.ts` imports it.
- Renderer files lane readability pass (2026-11-28): the component bodies of `FileBrowser`, `FileDetailDialog`, `AssetScreen`, `AssetsScreen`, `InboxScreen` and `SiteImportDialog` and the `Stage` of `ImageStage` stay over 40 lines, because they are hook wiring in a fixed order plus flat JSX; `useVirtualRows` is about 95 lines for the same reason. The nested JSX ternaries in `FileListBody`, the stage of `FileDetailDialog` and the body of `AssetsScreen` stay. The `disposed` ref of `UrlImportDialog` and the `live`/`active` flags of `FileOrigins` and `AssetSelection` could become one small hook. Splitting a hook body into smaller hooks moved `useState` slots (React state order inside the same component), which is invisible but not literally the same fiber layout; the `useId` strings of the inputs moved into `SiteProfileForm` differ from before.
- Scheduler: `scheduler.ts` is still over the file guide.
- `AssetScreen` is still 191 lines with nested async functions (`run`, `importFiles`); it needs the same treatment as `ProjectScreen`.
- `packages/core/src/site-crawl.ts` is over the file guide (about 330 code lines); `finalPageOf` and `kindOfUrl` could move into their own file.

## Tooling and tests

- Crash-recovery test on the real adapters (currently only on the fakes).
- Tests for the "ignore removal errors" branch of `importFile` (core). Storage: a real non-junction symlink (needs the symlink privilege on Windows; the dangling-link tests use junctions) and real case folding on a case-insensitive file system of another OS are not covered.
- Possibly flaky under full load, passing alone or on the rerun: the inbox jsdom test "filters and scroll offset survive navigation" (timing-sensitive; the assets and projects "list state round trip" tests, which failed the same way, were hardened in phase 4b by waiting until no `aria-busy` is left and for `aria-selected`, root cause unconfirmed); the list-state round trip in `assets.test.tsx`; `packages/media` `video-frames.test.ts > runs at most 1 processes at a time`; `packages/storage` "fails the stream past the total time".

## Phase 4a

Deferred by design:

- No attempt history: a job keeps only its attempt counter and the error of its latest run (ReadMe §10). Decided by the owner (2026-11-28): it comes with phase 6.
- Job rows are only removed by "Clear finished"; there is no age-based cleanup of finished jobs.

Found during the build:

- `pool.jpeg` is not abortable (up to 30 s), so a workspace close during an analysis can wait that long.
- Inbox and asset screen: the counts of a start replace an import failure list in the shared strip even when it was not read yet.

## Phase 4b

Deferred by design:

- Image2Prompt runs outside the scheduler, so it can overlap one running analysis on the same GPU (Ollama queues the requests).
- The pause of the analysis queue is not persisted; a restart starts unpaused.
- A file has one AI tag set, not one per model, and there is no proposal history.
- `providers:listModels` has no cancel channel (`provider-handlers.ts`); a slow server holds the request until its timeout.
- The Settings screen is reachable only inside an open workspace, although the settings are app-level.
- The "Proposals" toggle of the file lists is local to `FileBrowser` and does not survive navigation (the list state assumes string filter values, and "Analyse all" would have to leave the toggle out of its filter).
- The pause banner sits in the shell behind the backdrop of a modal dialog: behind a form-size dialog it stays faintly visible but cannot be used, and the file detail dialog covers it almost completely.
- With a selection, the asset Files tab shows two Analyse buttons (the asset's in the header and the selection's), told apart only by their tooltips.

Provider adapter (`packages/providers/src/ollama-vision.ts`):


Provider settings (`apps/desktop/src/main/provider-store.ts`):


## File trash

Deferred by design:

- The trash is in the app only, not the operating system's recycle bin.

Found during the build — core and persistence:

- Binaries left in `.assetforge/trash/` by a purge before migration `0009` have no tombstone and are never swept.

Found during the build — renderer:

- The nine-column trash table may be too wide; the Confirm/Cancel order differs between the confirm dialog and other dialogs.

Tests:

- Core and jobs: the open test cannot detect a swapped order of move recovery and sweep; the fake `onPurge` does not clear a chosen cover; the scheduler test does not pin the purge order (cancel, then row removal); the proposal-accept refusal for a trashed file is pinned only at core level.

## Editable prompts

Deferred by design:

- No prompt per asset type, project or workspace, no version history of a prompt, no import or export, no placeholders, and no tag vocabulary appended to a prompt.
- A file keeps one set of AI tags and one waiting proposal whatever prompt produced them; the prompt is not part of the fingerprint, so another prompt redoes a file only through "Analyse again".
- A file already queued with another prompt counts as `alreadyQueued` and keeps the prompt it was queued with.
- The Jobs screen shows neither model nor prompt.

Found during the build — renderer:


## Tag rename and merge

Deferred by design:

- No tags page listing all tags; a tag is renamed only from an editable tag chip.
- No rename from read-only chips (gallery tiles, tables, the trash) or from the tag filter.
- No undo of a rename or merge.
- An open proposal review dialog keeps the names it loaded: after a rename of one of them, Accept is refused and the dialog must be reopened.
- A merge target without any assignment (an unused tag row) is offered as a merge with zero counts.

## ZIP import

Deferred by design:

- A cancel stops an unpacking archive only between entries, never inside one (see "Import progress").
- No archive format other than ZIP (7z, RAR, tar, gz).
- No password-protected archives; an encrypted entry is refused.
- No nested archives: a `.zip` entry is refused, not unpacked.
- No unpacking of a ZIP that already sits in the workspace as a file.
- No free-space check before unpacking; only the entry-count and declared-size limits bound what one import writes.
- No folder structure: entries are imported flat under the last segment of their path.

Found in the final review and not fixed:

- A stored entry with a wrong declared size and an archive with strong encryption fail the whole archive (`This file is not a readable ZIP archive`) instead of one entry.

## Asset sources

Deferred by design:

- No further fields on a source (title, author, licence, note, retrieval date).
- No sources on single files or on projects.
- No search or filter by source.
- No editing a source in place and no reordering (remove and add again).
- No adding several URLs at once.
- No fetching of any kind: no page title, favicon or reachability check.

Found in the final review and not fixed:

- How Windows treats `^`, `|`, `&` and a backtick in a query string handed to `shell.openExternal` is unverified.

## Vision providers

Deferred by design:

- No other kind of analysis provider than Ollama-compatible and OpenAI-compatible (RunPod serverless API, native vendor APIs).
- No automatic failover: the app never moves jobs or switches a provider by itself.
- No starting, stopping or loading anything on a provider (pods, Ollama model load control).
- No parallel-requests setting in environment mode: its one entry is read-only and runs one analysis at a time.
- With many parallel requests the media worker pool, which prepares the image of every analysis request, may become the bottleneck; its size is not configurable.
- With a high parallel-requests value an outage spends an attempt on every request in flight before the pause gate trips; a throwing lane-limit lookup is logged once per claim rather than once.
- No moving of a running job or of single jobs picked from the list; a move is all waiting jobs of one provider.
- No background polling of reachability; a state is checked when a dialog, the select or the settings ask.
- No record of which entry produced a stored analysis; the stored model name stays the record.
- No paid providers and no safeguards for them.
- Jobs in workspaces that are not open are not checked when an entry is deleted; such a job later fails as `provider_not_configured` and can be moved.
- Jobs without a provider are assigned to the first entry only when a workspace is opened, not when the first entry is created.
- The Jobs-screen provider filter offers `All providers` and the existing entries; there is no option for jobs without a provider or for the lanes of a deleted provider.
- In environment mode an unusable `ASSETFORGE_VISION_BASE_URL` gives an empty provider list rather than one entry that reports the error.
- No environment mode for the `openai` kind: `ASSETFORGE_VISION_BASE_URL` yields one `ollama` entry.
- The thinking switch of the `openai` kind sets only `chat_template_kwargs.enable_thinking`; a model steered another way needs its parameter in the extra parameters.
- No capability report for `openai` entries: every model the server lists is offered, with `vision` unknown, so a model without vision fails at the first request.
- Options are per entry, not per model or per analysis prompt.
- Options are not part of the fingerprint: a file analysed before a change counts as analysed until `force`.
- A request in flight keeps the options it was built with; a save applies from the next request.
- The `openai` adapter and its request options were tested only against the mock provider, never against a real vLLM server.

Found in the final review and not fixed:

- A `.corrupt-*` copy beside `provider-settings.json` blocks the key-file sweep until someone removes the copy by hand; there is no cleanup of old copies and no hint in Settings that entries were left out.
- A settings file with a newer version number is set aside like an unreadable one; after a downgrade the entries are gone from the list (the keys stay).
- A key file in the old form is bound to the origin its entry has at the first start with the new code; an edit of the base URL by hand before that start is trusted once.
- The API key is decrypted on every `providers:list` (for `hasApiKey`), not only per request.

## Generation studio

- The Venice adapter was built from the vendor's documentation and tested only against the mock provider. The price shape in `pricing`, the `/image/edit` request (experimental at the vendor) and the answer types are assumptions until they are checked with the real service.
- The full-size rendition sent to the provider is capped at 8192 px per edge (`PREVIEW_EDGE.full`), so a larger image that is not sent as is arrives downscaled; the result is smaller than the source then.
- Upscale checks only the pixel bounds of the app and of the input; the provider's own upscale limits are not read.
- The guard that refuses deleting a provider entry with active jobs sees only the open workspace; jobs of that entry in another workspace fail later with `provider_not_configured`.
- Tag edits in a file dialog opened from a link (source or result) do not reach the host list until it reloads; the linked dialog shows the asset name as plain text.
- A JPEG or WebP answer of the image provider is not tested end to end; the mock only produces PNG (needs `docker/mock-provider`).
- A row stuck in `running` for an `image.generate` job (scheduler never started) blocks the purge of its source until the next recovery.
- `generations:retry` on a generation that was cancelled because its source went to the trash is a new paid run after a restore; nothing marks why it was cancelled.
- Not checked in the running app: the Generate lock and the kept form across a raise, a source trashed during a real generation, and the purge refusal.
- There is no workspace-wide generations screen and no marker or filter for generated files in the file lists.

## Prompt library

- Negative prompts do not exist; the only image provider takes none. The version row is the seam.
- Variables have no type, no list of allowed values and no nesting, and a template has no conditionals.
- There is no list of the generations that used a prompt, and no link from a prompt to assets or projects.
- The text of Image to prompt cannot be saved to the library directly; it has to be copied into a new prompt by hand.
- Provider settings: the question before unsaved changes are dropped covers choosing another entry and `New` only; the main navigation and closing the window are not guarded.
- Closing the window with unsaved prompt changes is not guarded; the guard covers choosing another prompt, `New` and the main navigation only.
- There is no trash for prompts: `prompts:delete` removes the prompt and all its versions at once (generations keep the copies).
- Prompts cannot be exported or imported, and not shared between workspaces.
- `promptTitleKey` (`packages/core/src/prompts.ts`) does not NFC-normalise, unlike tags; changing it changes the stored `title_key` of existing prompts.

## URL import

Deferred by design:

- No view that groups the jobs of one import and no import history (a nullable batch id on the job could carry one).
- The URL of a purged file is forgotten, so it can be downloaded again.
- No editing, removing, searching or filtering of origins; they are not carried on list rows.
- No perceptual hash or similar-image detection; only identical content (SHA-256) is recognised.
- Two downloads with identical content running at the same moment may both be stored.
- A host pauses for the application session only; the pause is not persisted.
- A full disk fails each download individually with `download_no_space` instead of pausing all hosts.
- No API keys, per-site headers or proxies, and no setting to relax the address check; cookies and logins exist only through a site profile (see "Site import").
- No automatic tagging or analysis after a download, and a downloaded ZIP is never unpacked.

Known gaps:

- A lane hold covers only claims: a second job of the lane that is already running is unaffected, and the hold lives in memory, so it ends with the app session, a scheduler restart or a workspace close and reopen.
- After a crash between the completed import and the job outcome, the rerun finds its own file and reports `already_present`.

## Import progress

Deferred by design:

- No abort inside one file: a cancel waits until the item in progress is finished, however large it is.
- No progress of its own for a second import that waits in the workspace queue behind a running one: `files:importProgress` describes only the import that runs, and a cancel marks only that one.
- No progress for the URL import beyond the Jobs screen; its downloads are jobs.
- The progress lives in memory only: no persisted import, no import as jobs, nothing survives a restart.
- No estimate of the remaining time, no transfer rate and no name of the current file.

## Video playback

Deferred by design:

- No `mov`, `mkv`, `avi` or audio files; no conversion of a video the built-in player cannot decode (the stage offers `Open externally` instead).
- No analysis, Image to prompt or generation studio for videos.
- No choice of the frame, no preview on hover, no scrubbing over a tile, no chapters or subtitles, no loop or speed control of our own, no picture-in-picture.
- Packaging: no packager exists yet. The ffmpeg binary must be shipped outside the archive (an executable cannot run from inside `app.asar`), with the GPL licence notice and the source offer of the build, before the app is distributed; the owner decided (2026-11-28) that the bundled build is replaced by a current LGPL one at that point, not earlier. Concretely: unpack the binary from the asar (`asarUnpack`) and swap its path to `app.asar.unpacked` before it is hashed, because a process cannot be spawned from inside an asar.
- The first open of a video runs ffmpeg twice (poster frame and measurement); the measurement could be derived from the frame extraction.
- The bundled ffmpeg is 6.1.1 (from `ffmpeg-static@5.3.0`, built in 2023) and should be replaced by a current build. Only `win32-x64` has a recorded checksum; on every other platform the tool stays disabled and videos have no picture.
- A frame that failed is remembered as failed for the app session (the same `failed` memory as image previews): a video whose frame could not be made shows the placeholder until the app is restarted, even when the cause is gone.

Not covered by any automated check: real playback (decoding in Chromium), seeking through the `video/` route of the media protocol, the poster and the arrow, `Shift`+arrow and `Space` keys against the element's own key handling, fullscreen of the stage with a playing video, and volume and mute carried over between videos. The owner checks these by hand.

## Site import

Deferred by design:

- The request filter of the site windows vets every host once but does not pin the socket to the vetted address, so a host that changes its address afterwards (DNS rebinding) can make a page window reach a private address. Files never take this path; the downloader pins. Direction: a proxy in front of the session that connects only to the vetted address.
- A login that opens a popup talking to its opener does not work: the login window loads a popup's target in the same window, the crawl window refuses it.
- No `Referer` and no per-site headers; a site that checks them refuses the file.
- Login cookies go only to the profile's site. A file on another host (a CDN) is fetched without them.
- No endless scrolling, no "load more" and no other interaction with a page.
- The page a file was found on is not kept; the file's origin is its URL.
- The number of detail pages of a crawl has no limit of its own (only the distinct thumbnail links of at most `maxPages` gallery pages).
- `Crawl-delay` in a `robots.txt` is ignored; the gap between two pages is the fixed half second.
- A session download (spec "Browser check") vets the host's addresses before every request but is not pinned to them: Electron resolves again, so DNS rebinding can reach a private address. Direction: the proxy named above.
- A browser check that fails inside an Electron window stays unsolved; nothing solves a check automatically.
- The crawl cannot tell an expired login from an empty gallery.
- No streamed video (HLS/DASH), no scheduled runs, no proxies, no minimum resolution.

Known gaps:

- `download_login_not_sent` also covers HTTP 407 and 451 from a host outside the site, because the downloader reports them as one refusal.
- A crawl and its kept answer live in memory only; nothing survives a restart, and one crawl runs at a time for the whole app.

Not covered by any automated check: the real windows. The hidden page window, the login window and the session glue are tested with fakes, the extraction script under jsdom (whose XPath errors differ from Chromium's). The owner checks by hand: a login that survives a restart, a real gallery with pagination and detail pages, a file behind the login, a file on another host, a `robots.txt` disallow, the window title staying `<profile name> – <host>`, a navigation to a private address being refused, `loadURL` rejecting with `ERR_ABORTED` when a navigation is replaced, `will-redirect` firing in a hidden window, and the partition being empty after a profile is deleted. For the browser check (spec "Browser check"; the session download, `sites:openCheck` and the requeue are tested only with fakes, and whether the session's request filter applies to `net.request` is not verified): a real site answering `cf-mitigated: challenge`, the lane pausing with `Open site`, passing the check in the login window, Resume repeating the refused downloads, and those downloads arriving through the session. The owner's check is pending.

## Workspace backup

Deferred by design:

- App-level settings are not in the backup: provider entries, analysis prompts and site profiles (never keys or cookies) are neither copied nor restored.
- No "verify workspace" pass: nothing compares the checksums of the binaries with the database, and files in the folder without a row are not adopted.

Known limits:

- Quitting can take longer than the 30 s backup cap plus the scheduler deadline when another lifecycle step still waits in the workspace queue (a remove with its own final backup, an open or restore that first closes another workspace and then migrates).
- Removing a workspace forgets its chosen backup place with the registry entry; its copies there are found again only through `Choose folder…` in the restore dialog.
- A full local disk fails a backup as `backup_failed`, not `backup_no_space`: only the target place is checked for free space, not the local snapshot.

Not covered by any automated check: a real NAS/SMB share as the backup place, and quitting with a slow or offline share (the 30 s cap of `BACKUP_QUIT_DEADLINE_MS`); a restore in the real app on a machine without the database (the reinstall case, `workspace_database_missing` on open); the native `Remove anyway` dialog after a failed final backup; the folder picker for the backup place (`backup:changeLocation`) and the one of `Choose folder…` in the restore dialog. The owner checks these by hand.

## Image captions

Deferred by design:

- One caption per file: no several captions per file (per model, training set or language); a file used for two LoRAs with different captioning styles needs its text changed in between.
- No caption history and no undo.
- A proposal is shown as two full texts; there is no word-level comparison.
- `Save as caption` over a manual caption replaces it after the confirmation; there is no way back.
- No captions for videos.
- Captions are not in the search index and not a search target.

Not covered by any automated check (the adapter path for captions is tested only against the mock provider); the owner checks these by hand:

- A caption batch against a real vision provider.
- `Replace existing captions` over a hand-written caption shows a proposal and leaves the text unchanged.
- The unsaved-text question in the file detail dialog (Previous/Next, the film strip, closing, the actions that open another screen; deleting the file does not ask).
- `Save as caption` after Image to prompt, with and without an existing caption.
- Moving mixed waiting analysis and caption jobs to another provider.
- The look of the caption marker beside the tag proposal marker.

## Gallery file view

Deferred by design:

- The kind chosen in the gallery is not carried into the Files tab of an opened asset (approach A of the design).
- Inbox files never appear in the file view; it lists only files that belong to an asset.
- No grouping by asset, no other sort order than newest import first, and no file view without a kind (the role filter alone keeps the asset tiles).
- The file menu of this view has no cover and no Detach entry; both are on the asset screen.
- The search applies to the asset: a word that matches an asset only through one file lists all files of the chosen kind of that asset.
- The list is ordered by a temporary sort over the matching files (pinned in `query-plans.test.ts`); it was not measured on a workspace with several hundred thousand files.

Not covered by any automated check; the owner checks these by hand:

- Choosing a kind in the gallery shows the files of all assets, and `Any` returns to the asset tiles at their old position.
- The asset link on a tile, in the table and in the file detail dialog opens the asset, and going back returns to the same file in the list.
- Previous/Next and the film strip of the viewer run across assets.
- Type, status, project, search and tags narrow the file list as expected, and the `Caption` and `Proposals` filters appear only in this view.
- `Analyse all` and `Caption all` over the file view count and queue exactly the listed files.
- The look of the asset link on a tile.

## Asset trash and merge

Deferred by design:

- A merge cannot be undone, merges exactly two live assets and never a trashed one.
- The stale gallery selection of an asset merged away from the asset screen is cleared, but no renderer test can show it: the focus returns to the opened place and selects what is there, and the merged asset is never served again.

Not covered by any automated check; the owner checks these by hand:

- Trash and restore of a large asset whose files are on the NAS, with the share reachable and with it unreachable.
- A merge while the share drops mid-way: the files moved so far stay in the target, the rest in the source, and running the merge again finishes it.
- A permanent delete of an asset while a generation of one of its files runs: that file is refused and stays, and a later purge finishes.

## Project trash and follow-ups

Deferred by design:

- `trash:empty` shows no progress and cannot be cancelled; moving assets or projects to the trash has none either.
- The gallery selection offers `Delete` only (no batch analyse, caption, assign or merge).
- A single file of a trashed asset cannot be restored or deleted from the trash view; the view is read-only.
- No unique project name, no same-name hint for projects, no project tags or cover.
- The trash is never emptied automatically.

Known gaps:

- No test covers select-all in the gallery while a page is pending (the retrigger cannot be forced reliably in jsdom); the file lists have the same gap.

Not covered by any automated check; the owner checks these by hand:

- Cancel a merge of a large asset on the NAS halfway, look at both assets, run it again.
- Cancel a permanent delete halfway, then restore the asset: the remaining files are there.
- Trash and restore a project with assignments that carry notes and approvals.

## Training sets

Built in `docs/superpowers/specs/2026-11-29-training-sets-design.md`.

Leftovers:

- Reordering members (the order is the order they were added).
- Captions per set (the `.txt` is always the file's own caption).
- A trigger word in the set (ai-toolkit inserts its own).
- Other trainers' layouts (kohya's `<repeats>_<name>` folders), resizing, cropping, bucketing, an ai-toolkit config file.
- ZIP output.
- Export of videos, SVG, models and documents.
- Continuing an export without rewriting the members already written (a retried run rewrites its `.partial` folder).
- A size check of converted members (TIFF, GIF, AVIF written from the `full` rendition) against the 8192 px cap.
- An `Open` action in the result of `Add to training set`; only the link in the file detail dialog opens a set.
- `namesHeldByActiveExports` loads every queued, waiting and running job and filters by type inside the exclusive queue; a query by type would be cheaper.
- `training-set-export.ts` uses `node:path` and `process.platform` (`directoryKey`) in core; the host could pass the comparator.
- No test for the Windows case-insensitive directory compare, or for running and waiting holders of a folder name.
- `startTrainingSetExport` has no guard for an empty snapshot; members trashed between the preview and `Export` create an empty finished folder.
- `snapshotBytes` runs before `progress.begin` and ignores the abort signal; no test for an abort between two members.
- `createTrainingSet` and the name lookup use non-null assertions (`head.name!`, `head.nameKey!`).
- `trainingSetNameKey` folds with `trim().toLowerCase()`, not the `af_fold` rule of `prompt.title_key`, so names that differ only by accents count as different.
- `addTrainingSetFiles` may call `addMembers` with an empty list when every item was refused; the query-plan test only asserts no SCAN, and an unknown set id reaches the foreign key error.
- `pickExportDirectory` remembers the directory when it is picked, not when an export starts; the memory file name is inlined in `index.ts`.
- `JobCells.tsx`: the failure of `Show in folder` is never cleared by a later success on the same row; a dead `onFolderFailure` guard and index-based asserts in its tests.
- Training sets screen: weak no-explanatory-text test, a navigation entry on an open set and an unkeyed `ExportRunning`.
- `createPartial` and `removeFromPartial` in `export-folder.ts` still pass plain target errors on, so a failure there in the preflight ends as `internal_error` rather than `export_location_unreachable`.
- Export flow tests: the pause-gate test does not count attempts, `shell.test` uses a `.then` chain, the `index.ts` import order, an `inbox.test` flake; `AnalysisServiceOptions` carries host concerns.

Manual checks (not covered by any automated check):

- Export a set to a NAS folder and train once with ai-toolkit.
- Cancel an export and retry it.
- Quit during an export and start again.
- `Show in folder` after the folder was moved.
- An export target on a USB drive that is unplugged during the run.

## Found while clearing the backlog (2026-11-28)

- Image viewer: the device pixel ratio listener (`useDevicePixelRatio`) is tested only with a fake `matchMedia`; whether Electron fires the resolution query on a monitor move needs a manual check.
- Scheduler: a claimed row whose put-back failed is known as never launched only in memory. If the app ends before the next pass recovers it, the recovery at the next start ends an `onInterrupted: 'fail'` job as `provider_outcome_unknown`, although nothing was sent.
- Scheduler: the leftover recovery gives the attempt back (`release`); a requeue job whose `finish` keeps failing while `release` succeeds reruns without limit.
- File browser: Ctrl+A is ignored while a key change loads, and gives no feedback when the page that still fails is off-screen.
- URL import: a purge between the origin insert of a duplicate download and its `setOutcome` is still a window; the origin row is removed with the file and the job's result then names a file that no longer exists.
- A tag name that only a waiting proposal holds has no tag row any more, so `tags:rename` answers `not_found` for it; the proposal is rewritten only when its tag exists somewhere.
- Stop deadline: a requeued job abandoned at the deadline could run twice if the same workspace is reopened while the old handler still runs.
- Site partitions: Chromium keeps the partition directory after `clearStorageData`, so an ownerless partition is cleared again on every start; deleting the directory itself is open.
- Site partitions: the on-disk mapping `persist:site-<id>` to `Partitions/site-<id>` is assumed and not checked against a real Electron; needs a manual check.
- `StorageReturnContext` changes only on the storage banner's Retry, which already remounts the page; a storage that comes back without Retry leaves `CoverImage` on the format tile.
- An image that fails without a failing IPC call (a broken cached preview) raises no storage banner, so nothing signals its return.
- Other places that put listeners on a `<dialog>` element should be checked for events passed on from a nested dialog (`Dialog` now compares `event.target` with `event.currentTarget`).
- Generation studio: scroll positions inside the studio and the look of the re-show on a raise (`close()` then `showModal()`) are tested only in jsdom; needs a manual check.

## Found while building the data safety package (2026-11-28)

- Database backup: there is no free-space check before the backup; on a nearly full disk the open is refused cleanly, but nothing tells the owner how much space is needed.
- Database backup: a backup is reused when one with the same applied count exists; if an older app version wrote to the database between two failed opens, the reused backup is older than the data.
- The immediate resolve after a failed move commit retries once without a wait; an error that lasts a moment (`SQLITE_BUSY` beyond the busy timeout) still leaves the row for the next open.
- Job handlers (download, generation) call `relocateFile` outside the workspace queue; a relocate, trash, restore or purge of the same file by the user at that moment can resolve the move row the job is still working on.

## Not covered by any automated check

The native confirmation for removing a workflow, native file and directory dialogs (and therefore the "Choose location", "Open existing folder" and "Import files" buttons end to end), window appearance, focusing the existing window on a second launch, the wiring of the `shutting_down` refusal in `handleIpc` (the answer itself is tested through `ipcRefusal`), the rejected-invoke path to `ApiError`, `formatDateTime`, the rendered messages for `unsupported_format_version` and `workspace_mismatch`, and keyboard-only operation beyond the tag rows, the file selection, menus, tabs and the dialog focus return. Phase 4b: the production `SecretCodec` over Electron `safeStorage` (`apps/desktop/src/main/secret-codec.ts`); the tests use a fake codec.

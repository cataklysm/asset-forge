# Visual duplicate detection

Status: implemented and verified on `feature/visual-duplicates`, integrated into main on 2026-11-29.

## Capability

Find exact file copies and visual variants of the same image across the workspace. Resized and recompressed
copies should appear together, with previews, dimensions, sizes and asset locations. Results are review
suggestions. Never delete files or change the established import duplicate policies automatically.

## Scope and invariants

- Keep SHA-256 for exact content identity, including non-image files. Add versioned perceptual image
  fingerprints for near-duplicate images. Semantic embeddings and general motif search remain future work.
- Normalize EXIF orientation, RGB color space and alpha before a 32 x 32 comparison image. Use a 64-bit DCT
  perceptual hash, a secondary difference hash, color histogram and original oriented aspect ratio.
- A perceptual hash match is not proof of identity. Expose strict/balanced/broad candidate sensitivity and test
  actual resize/recompression positives, changed composition/color negatives and low-detail collisions.
- Cache fingerprints by source SHA-256 and algorithm version. Failed/unsupported sources remain explicitly
  unindexed, not unique. Exact copies share computation; no source file or filename is rewritten.
- Use bounded media worker requests and existing persistent CPU Jobs. Process a bounded batch per job so
  other CPU jobs can run; pause/resume retains completed fingerprints across application restarts.
- Seed old complete images in bounded batches. Automatically request indexing after workspace open and file
  additions when the real fingerprint source is configured. A persisted pause prevents automatic requeue.
- Exclude trashed files and files in trashed assets from results. Asset filtering still shows the other live
  copies in different assets. Recheck live state before any explicit trash or ignore action.
- Search/group computation runs in a dedicated workspace worker with a read-only SQLite connection. Load
  narrow metadata, use a Hamming-distance index and return bounded pages; do not compare every file pair on
  the Electron main thread. Cache by a revision changed only by relevant files, fingerprints and decisions.
- Build groups around a reference image; a chain of pairwise matches must not claim that every endpoint is
  a duplicate. Keep filenames/locations separate from cached image content.
- Persist explicit "Not a duplicate" decisions by unordered content-hash pair. Provide an ignored-match view
  and allow restoring a decision. Exact SHA-256 copies cannot be dismissed as visually unrelated.

## UI

A Duplicates navigation entry opens a workspace page. A left list of bounded group cards selects one group;
the right side shows its files, dimensions, sizes and asset locations, with exact/similar badges. Add exact /
visual / all modes, sensitivity, optional asset scope and progress for indexed / pending / unavailable images.

Indexing has Pause and Resume controls. Existing Jobs still provide technical status and cancellation. Offer
retry of unavailable fingerprints explicitly rather than continuously decoding bad files. Opening a file uses
the existing zoom/detail viewer. Existing file trash operations handle explicit selected files; nothing starts
selected for deletion. Refresh results after changes and recover selection when a group no longer exists.

Counter updates and bounded result reads happen in the background. Keep successful cards and the open viewer
mounted while rereading the same query, including during transient errors. Preserve selection, focus, scroll
and zoom; coalesce rapid revisions into one follow-up read. Retry failed reads automatically without requiring
a page refresh button. An open viewer retains its original browsing context as the live catalog changes.

Keep all lists and group members paginated. Use existing design tokens, labels, dialogs and viewer components.
UI text is English. No unexplained percentage probability is derived from a Hamming distance.

## Persistence and rollout

Add an additive migration for fingerprint cache, persisted control/revision and ignored pairs. No derived-data
stamp change or destructive file-table rebuild is needed. Trigger revisions on relevant file/asset changes so
search caches cannot show stale ownership or trash. Test migration, reopen, exclusion, retries and pagination
on temporary SQLite databases. Never migrate the owner's live database during development.

## Verification

Use RED/GREEN checkpoints for media extraction, indexed grouping, durable repository and IPC/UI behavior.
Verify resize/recompression, EXIF, transparency, different colors, failure/unsupported input, index pause/resume,
cache reuse, exact copies outside images, stale asset/file targets, cancellation and bounded results. Include a
real media-worker test and native Electron UI smoke. Verify typecheck, lint, formatting, dependency audit and an
isolated desktop build without changing the stable output. Record actual results and uninstrumented coverage
honestly in `docs/testing/visual-duplicates.tdd.md`.

# Visual duplicate detection

Open **Duplicates** in the workspace navigation, or **Find duplicates** in an asset. An asset filter limits the
groups shown while keeping their matching files in other assets visible.

Index counters update automatically. Changed result pages are read in the background while the current cards,
selection, scroll position and viewer remain mounted. No manual Refresh button is required. Overlapping
updates are combined into one follow-up read; temporary read failures keep the last successful results and
retry automatically. Pause/Resume refreshes the counters immediately without rebuilding the comparison.

Choose a group on the left to compare its files on the right. Each card shows resolution, file size, format
and asset location. **All matches**, **Identical files** and **Visual variants** separate byte-identical copies
from visually matching images. Strict, Balanced and Broad adjust the candidate thresholds.

Open a preview for the image viewer. Arrow keys navigate the whole group, including files beyond the current
results page. The viewer supports zoom, actual pixels, fit, rotation and dragging to pan. `Esc` closes it.

Nothing is selected for deletion automatically. Select files explicitly and use **Move selected to trash**;
the confirmation captures that selection. Existing Trash operations provide restoration. Filenames, tags and
the import's existing duplicate policies are not rewritten by this feature.

**Not a duplicate** saves a decision for that unordered pair of contents. **Dismissed** includes dismissed
matches so they can be restored. Decisions survive renaming, moving between assets and a changed group reference.

## Background indexing

The first workspace open backfills existing complete images. New imports are picked up automatically. Image
decoding uses the bounded media worker pool; persistent CPU jobs handle batches of at most 16 unique contents.
Other queued CPU work can run between batches. Pause/Resume and completed fingerprints survive app restarts.

**Reset scan** clears the cached fingerprints for the entire workspace and restarts indexing in the background.
The confirmation offers **Also restore dismissed matches** to include pairs previously marked as not duplicates;
this option is off by default. Files and their metadata stay unchanged. Existing fingerprint jobs are cancelled
before resetting, and the scan resumes even if it was paused.

Unavailable counts include unreadable, unsupported, animated/multipage and over-limit images. They are not
treated as unique; exact copies can still be found. **Retry unavailable** explicitly retries their fingerprints.
Decoder limits are the existing 256 MiB encoded source / 100 megapixel limits, with the media worker timeout.

The fingerprint cache is keyed by SHA-256 and algorithm version. EXIF orientation, RGB and transparency on a
white background are normalized before pHash, difference hash and color histogram calculation. Matching also
checks the original oriented aspect ratio. Every visual member matches its reference directly; groups do not
grow through similarity chains. Trashed files and files in trashed assets are excluded.

Matching runs in a read-only SQLite worker with revision-based caches and a segmented Hamming-distance index.
The group list requests 25 summaries, details request at most 50 files, and the viewer loads one full record at
a time. No full file catalog or original image bytes are sent through the duplicate browsing IPC channels.

## Limits

Matches are review suggestions, not proof that two images are interchangeable. This targets resized and
recompressed versions of the same picture. General motif/semantic search and reliable crop or rotation
matching are outside this implementation. Broader sensitivity may include more unrelated candidates.

Implementation: additive migration `0026_tearful_purifiers`; integrated from `feature/visual-duplicates` into main.
Verification and RED/GREEN checkpoints: [visual-duplicates.tdd.md](testing/visual-duplicates.tdd.md).

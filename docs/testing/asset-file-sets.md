# Asset file sets

Sets belong to one asset and can overlap. They preserve file roles, tags and physical paths. Membership is applied in bounded batches and each batch validates all files before writing. Retrying an addition does not duplicate memberships.

The Files tab offers collection browsing, creation, renaming and deletion; selected files, file menus and the viewer offer assignment. Search, paging, select all, viewer navigation and whole-list analysis use the same set filter. Removing a set deletes only metadata. Trash hides members but restoration to the owning asset restores their visibility. Moving a file away hides its original memberships; returning it restores them. Purging files removes memberships through foreign keys. Merging assets transfers sets and combines equally named sets.

Migration `0032_asset_file_sets` adds two tables and indexes without rewriting existing rows. The existing migration mechanism creates a backup before upgrading an existing workspace. Rollback follows the project's forward-migration policy: a future migration may drop `asset_file_set_member` followed by `asset_file_set`, losing only grouping metadata. Existing migration files must remain immutable after release.

Regression coverage: contract validation and batch limits; core name normalization and live-asset checks; SQLite overlapping membership, atomic cross-asset refusal, paging, persistence, trash/restore, asset merge, and worker routing; rendered set navigation, creation from selection, safe retry, renaming and analysis target scoping. The pre-implementation regression run is recorded in `.test-build/file-sets-red.log`; rendered RED evidence is in `.test-build/file-sets-renderer-red.log` (local ignored logs).

Native check at 1268 × 794 with the isolated UX audit workspace: select two files, create “Studio shoot May” from the selection, add both, follow “View set”, verify the set count and exactly two visible files. Screenshot: `apps/desktop/.test-build/file-sets-native.png`. The test window was closed immediately afterward.

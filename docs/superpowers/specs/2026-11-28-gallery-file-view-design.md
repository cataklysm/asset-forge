# Gallery file view

Status: waiting for the owner's approval (2026-11-28).

## Intent

In the asset gallery the kind filter (`Image`, `Video`, …) today shows the assets that have such a file. The owner
then opens an asset and has to set the same kind again in its Files tab, and again in the next asset. What they want
when they pick a kind is the files of that kind, not the assets around them.

## Goals

- With a file kind chosen in the gallery, the gallery lists the matching files of all assets in one list, with
  everything a file list offers: viewer with Previous/Next across assets, multi-select, tags, caption, analysis,
  delete.
- Every file names its asset and leads to it.
- The other gallery filters keep narrowing the list.
- Without a kind the gallery is unchanged.

## Non-goals

- Carrying the kind into the Files tab of an opened asset (approach A).
- Inbox files in this view: it shows only files that belong to an asset.
- Grouping by asset, other sort orders, a file view without a kind.

## Approaches

- **A — the gallery keeps showing assets and hands its kind to the Files tab of the asset that is opened.** Small,
  but the owner still walks asset by asset.
- **B — with a kind chosen the gallery shows the files (chosen by the owner).** One list over all assets; needs the
  file list to filter by properties of the file's asset and the file record to name its asset.

## Design

### When the gallery shows files

- The gallery is in file view exactly while its kind filter is set. `Any` shows the asset tiles as before. The role
  filter alone does not switch.
- The list is the existing `FileBrowser` (grid and table, endless, in-place updates from the change feed, selection
  bar, file detail dialog with the film strip over this list), ordered like every file list (newest import first).
- The Selection column for an asset is not shown in file view. The page title and its count stay those of the
  library.

### What the filters mean in file view

| Gallery filter | In file view |
| --- | --- |
| Kind | the file's kind |
| Role | the file's own role |
| Type, status, project | the file's asset has them |
| Search | the file's asset matches the gallery search (the same full-text rule as the asset list) |
| Tags | every tag is carried by the file itself or by its asset |

Known consequence: a search word that matches an asset only through one file's name or tag lists all files of the
chosen kind of that asset.

In file view the toolbar also shows the `Caption` filter of the file lists (`Any`, `Missing`, `Present`,
`Proposal`) and the tag `Proposals` filter; they are dropped when the kind goes back to `Any`.

### Contracts

- `FileListFilterSchema` gains the optional `asset: { typeId?, status?, projectId?, query?, tagNames? }`. When it is
  present only complete files outside the trash that belong to an asset satisfying it match; an empty object means
  any asset. With `asset` set, `tagNames` of the file filter means "the file or its asset". It is allowed only with
  the scope `all` (`invalid_request` otherwise). Being part of the filter schema it also narrows a `fileFilter`
  target of the analysis and the captions.
- `FileRecord` gains `assetName: string | null` (null for a file without an asset).
- No migration, no change to the search index, `DERIVED_DATA_VERSION` unchanged. The new condition gets a query plan
  test.

### Renderer

- `AssetsScreen` renders the asset views or the file browser from the same toolbar; `Analyse all` and `Caption all`
  send a `fileFilter` target with the list's filter in file view (`Caption all` disabled while `Proposal` is on, as
  in the file lists).
- Tiles and rows of this list show the asset name as a link to the asset (through the `Link` component); the table
  has an `Asset` column; the file detail dialog shows the asset the same way. The Files tab of an asset and the
  inbox do not show it.
- The shell keeps the file view's list state (view, scroll position, opened file, selection) beside the asset list
  state, so both survive navigation, and switching the kind back to `Any` returns to the asset tiles where they
  were.
- Empty: `No matching files`. No explanatory text; labels in `labels/`, buttons from `ui.ts`.

## Left to the builder

File and function names, how the toolbar is shared, where the asset link sits on a tile, how the asset condition is
written so the list still pages by import time, test structure. Lanes after a contract step: persistence and core
(filter, record field, target readers), renderer (screen, toolbar, asset link, list state).

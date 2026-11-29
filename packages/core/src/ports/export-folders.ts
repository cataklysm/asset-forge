/** How writing one file into the export folder ended. */
export type ExportWriteOutcome = 'written' | 'mismatch' | 'source_missing';

/** A failure writing to the export target, as opposed to reading a source. Carries no path and no cause message. */
export class ExportTargetError extends Error {
  /** Whether the target is out of space. */
  readonly noSpace: boolean;

  /**
   * @param options whether the target is out of space
   */
  constructor(options: { noSpace: boolean }) {
    super('The export target could not be written');
    this.name = 'ExportTargetError';
    this.noSpace = options.noSpace;
  }
}

/** An export folder that is being written: the chosen directory and the final name of the folder. */
export interface ExportFolderTarget {
  /** The directory the user chose. */
  directory: string;
  /** The name of the export folder inside it, without the `.partial` suffix. */
  folderName: string;
}

/** The file system side of an export, outside the workspace. Implemented by the desktop host. */
export interface ExportFolders {
  /**
   * Checks the chosen directory against the directory rule.
   *
   * @param directory the directory
   * @throws ValidationFailedError with the fixed directory-rule messages
   */
  checkDirectory(directory: string): Promise<void>;
  /**
   * Whether `<directory>/<name>` exists (file or folder).
   *
   * @param directory the directory
   * @param name the entry name
   * @returns whether it exists
   */
  exists(directory: string, name: string): Promise<boolean>;
  /**
   * The free space of the volume holding the directory.
   *
   * @param directory the directory
   * @returns the free bytes; null when unknown
   */
  freeBytes(directory: string): Promise<number | null>;
  /**
   * Creates `<directory>/<folderName>.partial`.
   *
   * @param directory the directory
   * @param folderName the export folder name
   * @returns false when it exists already
   */
  createPartial(directory: string, folderName: string): Promise<boolean>;
  /**
   * Streams `sourcePath` to `<partial>/<name>.tmp`, checks `expectedSha256` when given, renames onto `<name>`.
   *
   * @param target the export folder and the entry name
   * @param source the absolute path of the source and the checksum it must have; null for none
   * @param signal aborts the copy
   * @returns written, a checksum mismatch, or a source that is gone
   * @throws ExportTargetError when the target cannot be written; any other throw is a failed read of the source
   */
  copyInto(
    target: ExportFolderTarget & { name: string },
    source: { absolutePath: string; expectedSha256: string | null },
    signal: AbortSignal,
  ): Promise<ExportWriteOutcome>;
  /**
   * Writes a UTF-8 text without a byte order mark, through a `.tmp` file and a rename.
   *
   * @param target the export folder and the entry name
   * @param text the text, line feeds kept
   * @throws ExportTargetError when the target cannot be written
   */
  writeTextInto(target: ExportFolderTarget & { name: string }, text: string): Promise<void>;
  /**
   * Removes the names given, only inside `<folderName>.partial`; missing names are ignored.
   *
   * @param target the export folder
   * @param names the entry names
   */
  removeFromPartial(target: ExportFolderTarget, names: readonly string[]): Promise<void>;
  /**
   * The entry names of the `.partial` folder.
   *
   * @param target the export folder
   * @returns the names; empty when the folder does not exist
   */
  listPartial(target: ExportFolderTarget): Promise<string[]>;
  /**
   * Renames `.partial` onto `<folderName>`; never replaces.
   *
   * @param target the export folder
   * @returns false when the target exists
   * @throws ExportTargetError when the target cannot be reached
   */
  finish(target: ExportFolderTarget): Promise<boolean>;
  /**
   * The entry names of the final folder.
   *
   * @param target the export folder
   * @returns the names; null when it does not exist
   */
  listFinal(target: ExportFolderTarget): Promise<string[] | null>;
}

/** The lossless full-size PNG of a raster original. */
export interface TrainingImageSource {
  /**
   * Makes or finds the rendition.
   *
   * @param request the checksum and the absolute path of the original
   * @param signal aborts the work
   * @returns the absolute path of the PNG; null when none can be made
   */
  fullRendition(request: { sha256: string; absolutePath: string }, signal: AbortSignal): Promise<string | null>;
}

import type { KeptDescription } from './describe-controller.js';

// One slot in memory for the answer of the last successful Image to prompt request, so `captions:saveDescribed`
// stores exactly the text the provider answered and the renderer never sends a text with a claimed origin.
// Kept free of Electron imports; the text is never logged.

/** The slot holding the last kept Image to prompt answer. */
export interface KeptDescriptionSlot {
  /**
   * Keeps an answer, replacing the one kept before.
   *
   * @param entry the answer with its file, provider name, model and prompt name
   */
  keep(entry: KeptDescription): void;
  /** Empties the slot. */
  clear(): void;
  /**
   * The kept answer of a file. Reading does not consume it.
   *
   * @param fileId the file
   * @returns the kept answer; null when the slot is empty or holds the answer of another file
   */
  kept(fileId: string): KeptDescription | null;
}

/**
 * Creates an empty slot.
 *
 * @returns the slot
 */
export function createKeptDescription(): KeptDescriptionSlot {
  const slot = new KeptDescriptionHolder();
  return {
    keep: (entry) => slot.keep(entry),
    clear: () => slot.clear(),
    kept: (fileId) => slot.kept(fileId),
  };
}

/** The kept answer behind `createKeptDescription`. */
class KeptDescriptionHolder {
  /** The kept answer; null while the slot is empty. */
  private entry: KeptDescription | null = null;

  /**
   * Keeps a copy of an answer.
   *
   * @param entry the answer
   */
  keep(entry: KeptDescription): void {
    this.entry = { ...entry };
  }

  /** Empties the slot. */
  clear(): void {
    this.entry = null;
  }

  /**
   * The kept answer of a file.
   *
   * @param fileId the file
   * @returns a copy of the kept answer, or null
   */
  kept(fileId: string): KeptDescription | null {
    return this.entry !== null && this.entry.fileId === fileId ? { ...this.entry } : null;
  }
}

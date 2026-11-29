import { MAX_FILE_NAME_BYTES, sanitizeFileName } from './file-names.js';

// The names an export writes: the folder, the collision suffix and the numbered member files.

/** The suffix of the folder an export writes into until it is finished. */
export const PARTIAL_SUFFIX = '.partial';
/** The suffix of a file while it is being written. */
export const TEMPORARY_SUFFIX = '.tmp';

/** The longest path segment common file systems accept, in UTF-8 bytes. */
const MAX_SEGMENT_BYTES = 255;
/** The room kept for the collision suffix ` (99)` and `PARTIAL_SUFFIX` after the folder name, in UTF-8 bytes. */
const SUFFIX_ROOM_BYTES = ' (99)'.length + PARTIAL_SUFFIX.length;
/** The date part ` yyyy-mm-dd hhmm`, in UTF-8 bytes. */
const DATE_PART_BYTES = ' 2026-11-29 0905'.length;
/** The shortest number width of a member file name. */
const MIN_NUMBER_WIDTH = 4;
/** The stem of a set name that sanitizes to nothing. */
const PLACEHOLDER_STEM = 'file';

/**
 * The longest leading run of whole code points that fits a UTF-8 byte budget.
 *
 * @param text the text
 * @param maxBytes the budget in UTF-8 bytes
 * @returns the leading code points joined
 */
function truncateToBytes(text: string, maxBytes: number): string {
  const encoder = new TextEncoder();
  let bytes = 0;
  let kept = '';
  for (const character of text) {
    bytes += encoder.encode(character).length;
    if (bytes > maxBytes) break;
    kept += character;
  }
  return kept;
}

/**
 * Pads a number with zeros.
 *
 * @param value the number
 * @param width the least number of digits
 * @returns the padded digits
 */
function padded(value: number, width: number): string {
  return String(value).padStart(width, '0');
}

/**
 * The base name of an export folder: the sanitized set name and the local date and time.
 *
 * @param setName the set name
 * @param now the time; local components are used
 * @returns `<sanitized> yyyy-mm-dd hhmm`, short enough that `<base> (99).partial` is one path segment
 */
export function exportFolderBaseName(setName: string, now: Date): string {
  const date = `${now.getFullYear()}-${padded(now.getMonth() + 1, 2)}-${padded(now.getDate(), 2)}`;
  const time = `${padded(now.getHours(), 2)}${padded(now.getMinutes(), 2)}`;
  const room = MAX_SEGMENT_BYTES - DATE_PART_BYTES - SUFFIX_ROOM_BYTES;
  const stem = truncateToBytes(sanitizeFileName(setName), Math.min(room, MAX_FILE_NAME_BYTES)).replace(/[. ]+$/, '');
  return `${stem === '' ? PLACEHOLDER_STEM : stem} ${date} ${time}`;
}

/**
 * The folder name of one attempt to find a free name.
 *
 * @param base the base name
 * @param attempt 1 for the base name, 2 for `base (2)` and so on
 * @returns the name
 */
export function withCollisionSuffix(base: string, attempt: number): string {
  return attempt <= 1 ? base : `${base} (${attempt})`;
}

/**
 * The file name stem of a member: its number padded to the width of the member count.
 *
 * @param number the member's number, from 1
 * @param memberCount how many members the export has
 * @returns the stem; at least four digits
 */
export function memberFileStem(number: number, memberCount: number): string {
  return padded(number, Math.max(MIN_NUMBER_WIDTH, String(memberCount).length));
}

/**
 * The extension an original is streamed as.
 *
 * @param mimeType the stored MIME type
 * @returns the extension of a PNG, JPEG or WebP original; null for others, which are written from the rendition as `.png`
 */
export function exportExtensionOf(mimeType: string): '.png' | '.jpg' | '.webp' | null {
  if (mimeType === 'image/png') return '.png';
  if (mimeType === 'image/jpeg') return '.jpg';
  if (mimeType === 'image/webp') return '.webp';
  return null;
}

/** The longest stored file name and workspace folder name, in code points. */
const MAX_LENGTH = 100;
/** The longest extension a truncated file name keeps, in code points. */
const MAX_EXTENSION_LENGTH = 10;
/** The longest path segment common file systems accept (ext4, Samba), in UTF-8 bytes. */
const MAX_SEGMENT_BYTES = 255;
/** The `<file id>_` prefix every stored file name gets on disk: a UUID and an underscore. */
const STORED_NAME_PREFIX_BYTES = 37;
/** The longest stored file name in UTF-8 bytes, so `<file id>_<name>` fits one path segment. */
export const MAX_FILE_NAME_BYTES = MAX_SEGMENT_BYTES - STORED_NAME_PREFIX_BYTES;

const PLACEHOLDER_STEM = 'file';

/**
 * The last segment of a source path or an archive entry name, split on either `/` or `\`.
 *
 * @param path a source path or entry name
 * @returns the file name; '' for a path that ends in a separator
 */
export function lastPathSegment(path: string): string {
  return path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1);
}

/**
 * Turns an arbitrary source name into a single safe path segment: Unicode letters and
 * digits plus `.`, `_` and `-` survive, everything else becomes `_`. Trailing dots and
 * spaces are dropped because Windows drops them when creating the file, which would make
 * the stored relative path differ from the on-disk name.
 *
 * @param name the source name, possibly with a directory
 * @returns the safe file name
 */
export function sanitizeFileName(name: string): string {
  const replaced = lastPathSegment(name)
    .replace(/[. ]+$/, '')
    .replace(/[^\p{L}\p{N}._-]+/gu, '_');
  const cleaned = cleanStem(replaced);
  if (cleaned === '') return PLACEHOLDER_STEM;
  return truncateKeepingExtension(cleaned);
}

/**
 * A stem made only of replacement characters (e.g. `???.png`) gets a placeholder so the
 * extension survives; a stem of dots only (e.g. `..hidden`) is a leading-dot name.
 *
 * @param replaced the name with its unsafe characters replaced
 * @returns the name without leading dots and underscores, or with the placeholder stem
 */
function cleanStem(replaced: string): string {
  const dot = replaced.lastIndexOf('.');
  const stem = dot > 0 ? replaced.slice(0, dot) : '';
  if (/^[._]+$/.test(stem) && stem.includes('_')) return PLACEHOLDER_STEM + replaced.slice(dot);
  return replaced.replace(/^[._]+/, '');
}

/**
 * Cuts a name to `MAX_LENGTH` code points and `MAX_FILE_NAME_BYTES` UTF-8 bytes, keeping a short extension. Cuts
 * whole code points only, so truncation never splits a surrogate pair or a multi-byte character.
 *
 * @param cleaned the cleaned name
 * @returns the name, within both limits
 */
function truncateKeepingExtension(cleaned: string): string {
  const characters = [...cleaned];
  if (characters.length <= MAX_LENGTH && utf8Length(cleaned) <= MAX_FILE_NAME_BYTES) return cleaned;
  const extensionDot = cleaned.lastIndexOf('.');
  const extension =
    extensionDot > 0 && [...cleaned.slice(extensionDot + 1)].length <= MAX_EXTENSION_LENGTH
      ? cleaned.slice(extensionDot)
      : '';
  const stem = characters.slice(0, characters.length - [...extension].length);
  const kept = leadingWithinBytes(
    stem.slice(0, MAX_LENGTH - [...extension].length),
    MAX_FILE_NAME_BYTES - utf8Length(extension),
  );
  return kept.replace(/\.+$/, '') + extension;
}

/**
 * The longest leading run of whole code points that fits a UTF-8 byte budget.
 *
 * @param characters the text as code points
 * @param maxBytes the budget in UTF-8 bytes
 * @returns the leading code points joined, at most `maxBytes` long in UTF-8
 */
function leadingWithinBytes(characters: readonly string[], maxBytes: number): string {
  let bytes = 0;
  let count = 0;
  for (const character of characters) {
    bytes += utf8Length(character);
    if (bytes > maxBytes) break;
    count++;
  }
  return characters.slice(0, count).join('');
}

/**
 * The length of a text in UTF-8 bytes; a lone surrogate counts as the three bytes of its replacement character.
 *
 * @param text the text
 * @returns its UTF-8 length
 */
function utf8Length(text: string): number {
  let bytes = 0;
  for (const character of text) {
    const codePoint = character.codePointAt(0)!;
    if (codePoint < 0x80) bytes += 1;
    else if (codePoint < 0x800) bytes += 2;
    else if (codePoint < 0x10000) bytes += 3;
    else bytes += 4;
  }
  return bytes;
}

const PLACEHOLDER_FOLDER = 'workspace';
const WINDOWS_DEVICE_NAME = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i;

/**
 * Derives the directory name for a new workspace from its display name. Unlike
 * `sanitizeFileName` it keeps spaces and punctuation, so the folder stays recognisable;
 * only characters and names that a common file system rejects are replaced.
 *
 * @param name the display name of the workspace
 * @returns the folder name
 */
export function workspaceFolderName(name: string): string {
  const replaced = trimDotsAndSpaces(name.replace(/[<>:"/\\|?*\p{Cc}]+/gu, '_').replace(/\s+/g, ' '));
  // Count code points so truncation never splits a surrogate pair; the bytes keep the folder one path segment.
  const cleaned = trimDotsAndSpaces(leadingWithinBytes([...replaced].slice(0, MAX_LENGTH), MAX_SEGMENT_BYTES));
  if (cleaned === '' || /^_+$/.test(cleaned)) return PLACEHOLDER_FOLDER;
  return WINDOWS_DEVICE_NAME.test(cleaned) ? `_${cleaned}` : cleaned;
}

/**
 * Drops leading and trailing dots and spaces.
 *
 * @param value the text
 * @returns the trimmed text
 */
function trimDotsAndSpaces(value: string): string {
  return value.replace(/^[. ]+/, '').replace(/[. ]+$/, '');
}

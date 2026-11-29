import { stat } from 'node:fs/promises';
import sharp from 'sharp';
import { DEFAULT_LIMITS, type PreviewLimits } from './preview-limits.js';
import { FINGERPRINT_EDGE, fingerprintPixels } from './image-hash.js';
import type { ImageFingerprint } from './messages.js';

/**
 * Fingerprints a bounded static image; unsupported, animated or unreadable inputs remain unindexed.
 * @param sourcePath the source image on disk
 * @param limits the existing decoder limits
 * @returns visual signatures and original oriented dimensions, or null
 */
export async function fingerprintImage(
  sourcePath: string,
  limits: PreviewLimits = DEFAULT_LIMITS,
): Promise<ImageFingerprint | null> {
  try {
    const info = await stat(sourcePath);
    if (!info.isFile() || info.size > limits.maxBytes) return null;
    const image = sharp(sourcePath, { limitInputPixels: limits.maxPixels, animated: false, pages: 1 });
    const metadata = await image.metadata();
    if (
      !metadata.width ||
      !metadata.height ||
      metadata.width * metadata.height > limits.maxPixels ||
      (metadata.pages ?? 1) > 1
    )
      return null;
    const swapped = (metadata.orientation ?? 1) >= 5;
    const dimensions = {
      width: swapped ? metadata.height : metadata.width,
      height: swapped ? metadata.width : metadata.height,
    };
    const pixels = await image
      .rotate()
      .flatten({ background: '#ffffff' })
      .toColourspace('srgb')
      .removeAlpha()
      .resize(FINGERPRINT_EDGE, FINGERPRINT_EDGE, { fit: 'fill' })
      .raw()
      .toBuffer();
    return fingerprintPixels(pixels, dimensions);
  } catch {
    return null;
  }
}

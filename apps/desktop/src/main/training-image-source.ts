import type { TrainingImageSource } from '@assetforge/core';
import type { PreviewService } from '@assetforge/media';

// Kept free of Electron imports.

/**
 * The lossless full-size PNG of a raster original, made or found through the preview cache.
 *
 * @param previews the preview service
 * @returns the training image source
 */
export function createTrainingImageSource(previews: Pick<PreviewService, 'get'>): TrainingImageSource {
  return { fullRendition: (request, signal) => fullRendition(previews, request, signal) };
}

/**
 * Makes or finds the rendition; a failing service counts as no rendition.
 *
 * @param previews the preview service
 * @param request the checksum and the absolute path of the original
 * @param signal aborts the work
 * @returns the path of the PNG; null when none can be made
 */
async function fullRendition(
  previews: Pick<PreviewService, 'get'>,
  request: { sha256: string; absolutePath: string },
  signal: AbortSignal,
): Promise<string | null> {
  signal.throwIfAborted();
  let path: string | null;
  try {
    path = await previews.get({ sha256: request.sha256, sourcePath: request.absolutePath, size: 'full' });
  } catch {
    path = null;
  }
  signal.throwIfAborted();
  return path;
}

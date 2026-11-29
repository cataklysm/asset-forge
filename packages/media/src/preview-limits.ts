/** Shared limits for every image operation in the bounded media workers. */
export interface PreviewLimits {
  /** Largest pixel count the decoder accepts. */
  maxPixels: number;
  /** Largest encoded source in bytes. */
  maxBytes: number;
}
/** Decoder limits applied to previews, model renditions and perceptual fingerprints. */
export const DEFAULT_LIMITS: PreviewLimits = { maxPixels: 100_000_000, maxBytes: 256 * 1024 ** 2 };

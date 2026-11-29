import type { ImageFingerprint } from './messages.js';

/** The comparison image edge; changing this requires a fingerprint version bump. */
export const FINGERPRINT_EDGE = 32;
/** The eight low-frequency basis vectors used by the separable DCT. */
const COSINES = Array.from({ length: 8 }, (_, frequency) =>
  Array.from({ length: FINGERPRINT_EDGE }, (_, position) =>
    Math.cos(((2 * position + 1) * frequency * Math.PI) / (2 * FINGERPRINT_EDGE)),
  ),
);

/** @param bits the 64 boolean coefficients @returns the fixed-width unsigned hexadecimal value */
function hexHash(bits: readonly boolean[]): string {
  let hash = 0n;
  for (const bit of bits) hash = (hash << 1n) | (bit ? 1n : 0n);
  return hash.toString(16).padStart(16, '0');
}

/** @param values a square luminance image @returns its 64 low-frequency DCT coefficients */
function coefficients(values: readonly number[]): number[] {
  const rows = Array.from({ length: 8 }, () => new Float64Array(FINGERPRINT_EDGE));
  for (let frequency = 0; frequency < 8; frequency++)
    for (let row = 0; row < FINGERPRINT_EDGE; row++)
      for (let column = 0; column < FINGERPRINT_EDGE; column++)
        rows[frequency]![row] =
          rows[frequency]![row]! + values[row * FINGERPRINT_EDGE + column]! * COSINES[frequency]![column]!;
  const result: number[] = [];
  for (let vertical = 0; vertical < 8; vertical++)
    for (let horizontal = 0; horizontal < 8; horizontal++) {
      let value = 0;
      for (let row = 0; row < FINGERPRINT_EDGE; row++) value += rows[horizontal]![row]! * COSINES[vertical]![row]!;
      result.push(value);
    }
  return result;
}

/** @param pixels RGB pixels of the comparison image @returns a normalized 4 x 4 x 4 RGB histogram */
function colorHistogram(pixels: Uint8Array): string {
  const bins = new Uint16Array(64);
  for (let offset = 0; offset < pixels.length; offset += 3)
    bins[(pixels[offset]! >> 6) * 16 + (pixels[offset + 1]! >> 6) * 4 + (pixels[offset + 2]! >> 6)]!++;
  return [...bins]
    .map((count) =>
      Math.round((count * 255) / FINGERPRINT_EDGE ** 2)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('');
}

/** @param values square luminance pixels @returns a 64-bit gradient signature sampled on a 9 x 8 grid */
function differenceHash(values: readonly number[]): string {
  const bits: boolean[] = [];
  for (let row = 0; row < 8; row++)
    for (let column = 0; column < 8; column++) {
      const offset = Math.round((row * 31) / 7) * FINGERPRINT_EDGE;
      bits.push(
        values[offset + Math.round((column * 31) / 8)]! > values[offset + Math.round(((column + 1) * 31) / 8)]! + 2,
      );
    }
  return hexHash(bits);
}

/**
 * Computes small, comparable signatures without retaining source pixels.
 * @param pixels exactly 32 x 32 RGB pixels after orientation/color/alpha normalization
 * @param size original oriented dimensions
 * @returns the versioned perceptual, gradient and color signatures
 */
export function fingerprintPixels(pixels: Uint8Array, size: { width: number; height: number }): ImageFingerprint {
  if (pixels.length !== FINGERPRINT_EDGE ** 2 * 3) throw new RangeError('Invalid fingerprint pixels');
  const luminance = Array.from(
    { length: FINGERPRINT_EDGE ** 2 },
    (_, index) => pixels[index * 3]! * 0.299 + pixels[index * 3 + 1]! * 0.587 + pixels[index * 3 + 2]! * 0.114,
  );
  const transformed = coefficients(luminance);
  const median = [...transformed.slice(1)].sort((left, right) => left - right)[31]!;
  return {
    version: 1,
    ...size,
    phash: hexHash(transformed.map((value, index) => index > 0 && value > median + 0.000001)),
    dhash: differenceHash(luminance),
    colorHistogram: colorHistogram(pixels),
  };
}

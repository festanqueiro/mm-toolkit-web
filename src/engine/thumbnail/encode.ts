/** JPEG quality ladder for YouTube's 2 MB thumbnail limit (spec 16). */

export const JPEG_LADDER = [0.92, 0.85, 0.78, 0.7, 0.6, 0.5] as const;
export const YOUTUBE_THUMB_LIMIT = 2 * 1024 * 1024;

/** The first quality on the ladder whose file fits `limit`; else the last one, with `fits: false`. */
export async function encodeUnderLimit(
  encode: (quality: number) => Promise<Blob>,
  limit = YOUTUBE_THUMB_LIMIT,
): Promise<{ blob: Blob; quality: number; fits: boolean }> {
  let last: { blob: Blob; quality: number } | null = null;
  for (const quality of JPEG_LADDER) {
    const blob = await encode(quality);
    if (blob.size <= limit) return { blob, quality, fits: true };
    last = { blob, quality };
  }
  return { ...last!, fits: false };
}

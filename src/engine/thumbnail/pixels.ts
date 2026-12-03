/** Per-pixel thumbnail operations on RGBA bytes (spec 16). Deterministic, so every browser agrees. */

export type LogoMode = "original" | "white" | "black";
export const LOGO_MODES: readonly LogoMode[] = ["original", "white", "black"];

const SATURATION = 1.25;

/** ImageMagick `-sigmoidal-contrast 3x50%` as a lookup table. */
const CONTRAST_LUT = (() => {
  const beta = 3;
  const alpha = 0.5;
  const sig = (u: number) => 1 / (1 + Math.exp(beta * (alpha - u)));
  const lo = sig(0);
  const hi = sig(1);
  const lut = new Uint8ClampedArray(256);
  for (let i = 0; i < 256; i++) lut[i] = Math.round(((sig(i / 255) - lo) / (hi - lo)) * 255);
  return lut;
})();

/** Colour boost, in place: saturation × 1.25 around Rec. 601 luma, then the sigmoidal S-curve. Alpha is kept. */
export function boostPixels(rgba: Uint8ClampedArray): void {
  for (let i = 0; i < rgba.length; i += 4) {
    const r = rgba[i]!;
    const g = rgba[i + 1]!;
    const b = rgba[i + 2]!;
    const luma = 0.299 * r + 0.587 * g + 0.114 * b;
    rgba[i] = CONTRAST_LUT[Math.min(255, Math.max(0, Math.round(luma + (r - luma) * SATURATION)))]!;
    rgba[i + 1] = CONTRAST_LUT[Math.min(255, Math.max(0, Math.round(luma + (g - luma) * SATURATION)))]!;
    rgba[i + 2] = CONTRAST_LUT[Math.min(255, Math.max(0, Math.round(luma + (b - luma) * SATURATION)))]!;
  }
}

/** Paint every pixel white or black, keeping alpha (so the logo's shape stays). `original` does nothing. */
export function recolourLogo(rgba: Uint8ClampedArray, mode: LogoMode): void {
  if (mode === "original") return;
  const v = mode === "white" ? 255 : 0;
  for (let i = 0; i < rgba.length; i += 4) {
    rgba[i] = v;
    rgba[i + 1] = v;
    rgba[i + 2] = v;
  }
}

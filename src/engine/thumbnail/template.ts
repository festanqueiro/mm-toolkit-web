/** Thumbnail templates as data (spec 16). All measurements are at the 1280×720 output. */

export const THUMB_W = 1280;
export const THUMB_H = 720;

/** YouTube draws the video length here: no text or logo may enter x ≥ 1080, y ≥ 640. */
export const CORNER = { x: 1080, y: 640 } as const;

export type TextSlot = { family: string; weight: number; size: number; minSize: number; uppercase: boolean };

export type ThumbTemplate = {
  id: "classic";
  logo: { x: number; y: number; height: number; maxWidth: number; shadowBlur: number; shadowAlpha: number };
  title: TextSlot & { x: number; baseline: number; maxRight: number; shadow: { dx: number; dy: number }; lineGap: number };
  badge: TextSlot & { x: number; y: number; padding: number };
  subtitle: TextSlot & { gap: number; maxRight: number };
  shades: { bottomFrom: number; left: { alpha: number; from: number; gain: number } };
};

export const CLASSIC: ThumbTemplate = {
  id: "classic",
  logo: { x: 40, y: 36, height: 58, maxWidth: 512, shadowBlur: 6, shadowAlpha: 0.7 },
  title: { family: "Anton", weight: 400, size: 148, minSize: 96, uppercase: true, x: 42, baseline: 598, maxRight: 1060, shadow: { dx: 6, dy: 6 }, lineGap: 0.95 },
  badge: { family: "Jost", weight: 700, size: 30, minSize: 30, uppercase: true, x: 44, y: 622, padding: 14 },
  subtitle: { family: "Jost", weight: 400, size: 30, minSize: 20, uppercase: true, gap: 18, maxRight: 1060 },
  shades: { bottomFrom: 330, left: { alpha: 0.55, from: 0.35, gain: 1.6 } },
};

export const TEMPLATES: Record<ThumbTemplate["id"], ThumbTemplate> = { classic: CLASSIC };

export const SWATCHES = ["#E63B2E", "#FFD21F", "#FF6B1A", "#FF4FA3", "#26FD75", "#2ED8FF", "#FFFFFF"] as const;
export const DEFAULT_BADGE_COLOUR = "#E63B2E";

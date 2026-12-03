/**
 * Where each thumbnail element goes (spec 16), free of the DOM: text is measured through an
 * injected `Measure`, so the same maths runs in Node tests and on a real canvas.
 */
import { CORNER, THUMB_H, THUMB_W, type TextSlot, type ThumbTemplate } from "./template";

/**
 * Ink bounds of a run of text drawn at an origin: `left` is the ink's left edge relative to the
 * origin (canvas: `−actualBoundingBoxLeft`), `width` its horizontal extent, `ascent`/`descent`
 * above/below the baseline.
 */
export type Ink = { width: number; ascent: number; descent: number; left: number };
export type Measure = (text: string, font: string) => Ink;

export type Box = { x: number; y: number; w: number; h: number };
export type ThumbText = { title: string; badge: string; subtitle: string };

export type Layout = {
  title: { lines: string[]; size: number; baselines: number[]; boxes: Box[] } | null;
  badge: { box: Box; textX: number; baseline: number } | null;
  /** `text` is what gets drawn: upper-cased, and shortened with `…` only if it can't fit even at the floor size. */
  subtitle: { text: string; x: number; baseline: number; size: number; box: Box } | null;
  logo: Box | null;
};

export type Crop = { zoom: number; panX: number; panY: number };

export const fontString = (slot: TextSlot, size: number): string => `${slot.weight} ${size}px ${slot.family}`;

export const prepareText = (slot: TextSlot, text: string): string => {
  const trimmed = text.trim();
  return slot.uppercase ? trimmed.toUpperCase() : trimmed;
};

const inkBox = (ink: Ink, x: number, baseline: number): Box => ({ x: x + ink.left, y: baseline - ink.ascent, w: ink.width, h: ink.ascent + ink.descent });

/** Largest size from `max` down to `min` (in `step`s) whose ink ends by `maxRight`; `min` when none does. */
function fitSize(slot: TextSlot, text: string, x: number, maxRight: number, min: number, step: number, measure: Measure): number {
  for (let size = slot.size; size >= min; size -= step) {
    const ink = measure(text, fontString(slot, size));
    if (x + ink.left + ink.width <= maxRight) return size;
  }
  return min;
}

/** Split at the space nearest the middle (by characters); null when there is no space. */
function splitTitle(text: string): [string, string] | null {
  const middle = text.length / 2;
  let best = -1;
  for (let i = 0; i < text.length; i++) if (text[i] === " " && (best < 0 || Math.abs(i - middle) < Math.abs(best - middle))) best = i;
  return best < 0 ? null : [text.slice(0, best).trim(), text.slice(best + 1).trim()];
}

function layoutTitle(t: ThumbTemplate, raw: string, measure: Measure): Layout["title"] {
  const slot = t.title;
  const text = prepareText(slot, raw);
  if (!text) return null;
  const fits = (line: string, size: number) => {
    const ink = measure(line, fontString(slot, size));
    return slot.x + ink.left + ink.width <= slot.maxRight;
  };
  let lines = [text];
  let size = fitSize(slot, text, slot.x, slot.maxRight, slot.minSize, 2, measure);
  if (!fits(text, size)) {
    const split = splitTitle(text);
    if (split) {
      lines = split;
      const widest = split.reduce((a, b) => (measure(a, fontString(slot, slot.size)).width >= measure(b, fontString(slot, slot.size)).width ? a : b));
      size = fitSize(slot, widest, slot.x, slot.maxRight, slot.minSize, 2, measure);
    }
  }
  // Last resort, at the floor size: shorten an overflowing line with a visible "…" (the UI refuses such input).
  lines = lines.map((line) => {
    if (fits(line, size)) return line;
    let keep = line.length - 1;
    while (keep > 0 && !fits(`${line.slice(0, keep).trimEnd()}…`, size)) keep--;
    return `${line.slice(0, keep).trimEnd()}…`;
  });
  const baselines = lines.length === 1 ? [slot.baseline] : [slot.baseline - size * slot.lineGap, slot.baseline];
  const boxes = lines.map((line, i) => inkBox(measure(line, fontString(slot, size)), slot.x, baselines[i]!));
  return { lines, size, baselines, boxes };
}

export function layoutThumbnail(t: ThumbTemplate, text: ThumbText, logo: { width: number; height: number } | null, measure: Measure): Layout {
  const title = layoutTitle(t, text.title, measure);

  const b = t.badge;
  const badgeText = prepareText(b, text.badge);
  let badge: Layout["badge"] = null;
  if (badgeText) {
    const ink = measure(badgeText, fontString(b, b.size));
    badge = {
      box: { x: b.x, y: b.y, w: ink.width + 2 * b.padding, h: ink.ascent + ink.descent + 2 * b.padding },
      textX: b.x + b.padding - ink.left,
      baseline: b.y + b.padding + ink.ascent,
    };
  }

  const s = t.subtitle;
  const subText = prepareText(s, text.subtitle);
  let subtitle: Layout["subtitle"] = null;
  if (subText) {
    const x = badge ? badge.box.x + badge.box.w + s.gap : b.x;
    // Centre on the badge row (its height when there is no badge: a capital at the badge font).
    const rowCentre = badge ? badge.box.y + badge.box.h / 2 : b.y + b.padding + measure("H", fontString(b, b.size)).ascent / 2;
    const size = fitSize(s, subText, x, s.maxRight, s.minSize, 1, measure);
    // Last resort for input that bypassed the UI's length cap (e.g. an old record): a visible "…".
    let drawn = subText;
    const overflows = (t: string) => {
      const ink = measure(t, fontString(s, size));
      return x + ink.left + ink.width > s.maxRight;
    };
    if (overflows(drawn)) {
      let keep = subText.length;
      while (keep > 0 && overflows(`${subText.slice(0, keep).trimEnd()}…`)) keep--;
      drawn = `${subText.slice(0, keep).trimEnd()}…`;
    }
    const ink = measure(drawn, fontString(s, size));
    const top = rowCentre - (ink.ascent + ink.descent) / 2;
    subtitle = { text: drawn, x, baseline: top + ink.ascent, size, box: { x: x + ink.left, y: top, w: ink.width, h: ink.ascent + ink.descent } };
  }

  let logoBox: Box | null = null;
  if (logo && logo.width > 0 && logo.height > 0) {
    const l = t.logo;
    const ratio = logo.width / logo.height;
    let h = l.height;
    let w = h * ratio;
    if (w > l.maxWidth) {
      w = l.maxWidth;
      h = w / ratio;
    }
    logoBox = { x: l.x, y: l.y, w, h };
  }

  return { title, badge, subtitle, logo: logoBox };
}

export const intersectsCorner = (b: Box): boolean => b.x + b.w > CORNER.x && b.y + b.h > CORNER.y;

export function normaliseHex(value: string): string | null {
  const v = value.trim();
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(v);
  if (short) return `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`.toUpperCase();
  return /^#[0-9a-f]{6}$/i.test(v) ? v.toUpperCase() : null;
}

const channel = (c: number) => {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};

/**
 * Black text on light fills, white on dark ones. The threshold (relative luminance 0.25) keeps
 * white on saturated reds (the approved Classic look) where pure max-contrast would pick black.
 */
export function badgeTextColour(hex: string): "#000000" | "#FFFFFF" {
  const v = normaliseHex(hex) ?? "#000000";
  const [r, g, b] = [1, 3, 5].map((i) => channel(parseInt(v.slice(i, i + 2), 16)));
  const luminance = 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  return luminance > 0.25 ? "#000000" : "#FFFFFF";
}

const clamp = (v: number, lo: number, hi: number, fallback: number) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback);

export const clampCrop = (c: Crop): Crop => ({ zoom: clamp(c.zoom, 1, 3, 1), panX: clamp(c.panX, -1, 1, 0), panY: clamp(c.panY, -1, 1, 0) });

/** The source rectangle that maps onto the 16:9 output: a cover crop, zoomed and panned. */
export function coverRect(srcW: number, srcH: number, crop: Crop): { sx: number; sy: number; sw: number; sh: number } {
  const c = clampCrop(crop);
  const aspect = THUMB_W / THUMB_H;
  let sw = srcW;
  let sh = srcW / aspect;
  if (sh > srcH) {
    sh = srcH;
    sw = srcH * aspect;
  }
  sw /= c.zoom;
  sh /= c.zoom;
  return { sx: ((srcW - sw) / 2) * (1 + c.panX), sy: ((srcH - sh) / 2) * (1 + c.panY), sw, sh };
}

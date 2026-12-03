/**
 * Draw a thumbnail scene onto a 1280×720 2D context (spec 16). The live preview and the export
 * both call this, so what the user sees is what they get. Needs a browser canvas (main thread or
 * Worker); the maths lives in `layout.ts`.
 */
import { badgeTextColour, coverRect, fontString, layoutThumbnail, normaliseHex, prepareText, type Crop, type Layout, type Measure, type ThumbText } from "./layout";
import { boostPixels, recolourLogo, type LogoMode } from "./pixels";
import { DEFAULT_BADGE_COLOUR, THUMB_H, THUMB_W, type ThumbTemplate } from "./template";

export type Drawable = CanvasImageSource & { width: number; height: number };
type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export type ThumbScene = {
  template: ThumbTemplate;
  frame: Drawable;
  crop: Crop;
  boost: boolean;
  logo: Drawable | null;
  logoMode: LogoMode;
  text: ThumbText;
  badgeColour: string;
};

export function canvasMeasure(ctx: Ctx): Measure {
  return (text, font) => {
    ctx.font = font;
    const m = ctx.measureText(text);
    return { width: m.actualBoundingBoxLeft + m.actualBoundingBoxRight, ascent: m.actualBoundingBoxAscent, descent: m.actualBoundingBoxDescent, left: -m.actualBoundingBoxLeft };
  };
}

/** The left shade's alpha mask depends only on the template: build it once. */
const leftShades = new Map<string, OffscreenCanvas>();
function leftShade(t: ThumbTemplate): OffscreenCanvas {
  let canvas = leftShades.get(t.id);
  if (canvas) return canvas;
  canvas = new OffscreenCanvas(THUMB_W, THUMB_H);
  const ctx = canvas.getContext("2d")!;
  const image = ctx.createImageData(THUMB_W, THUMB_H);
  const { alpha, from, gain } = t.shades.left;
  for (let y = 0; y < THUMB_H; y++) {
    const vertical = Math.max(0, (y / THUMB_H - from) * gain);
    for (let x = 0; x < THUMB_W; x++) image.data[(y * THUMB_W + x) * 4 + 3] = Math.round(Math.min(1, alpha * (1 - x / THUMB_W) * vertical) * 255);
  }
  ctx.putImageData(image, 0, 0);
  leftShades.set(t.id, canvas);
  return canvas;
}

/** Recoloured copies of a logo, per source and mode. */
const recoloured = new WeakMap<object, Map<LogoMode, OffscreenCanvas>>();
function logoSource(logo: Drawable, mode: LogoMode): Drawable {
  if (mode === "original") return logo;
  let modes = recoloured.get(logo);
  if (!modes) recoloured.set(logo, (modes = new Map()));
  let canvas = modes.get(mode);
  if (!canvas) {
    canvas = new OffscreenCanvas(Math.max(1, logo.width), Math.max(1, logo.height));
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(logo, 0, 0);
    const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
    recolourLogo(image.data, mode);
    ctx.putImageData(image, 0, 0);
    modes.set(mode, canvas);
  }
  return canvas;
}

export function renderThumbnail(ctx: Ctx, scene: ThumbScene): Layout {
  const t = scene.template;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, THUMB_W, THUMB_H);

  // Photo, framed and optionally boosted.
  const r = coverRect(scene.frame.width, scene.frame.height, scene.crop);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(scene.frame, r.sx, r.sy, r.sw, r.sh, 0, 0, THUMB_W, THUMB_H);
  if (scene.boost) {
    const image = ctx.getImageData(0, 0, THUMB_W, THUMB_H);
    boostPixels(image.data);
    ctx.putImageData(image, 0, 0);
  }

  // Shades.
  const bottom = ctx.createLinearGradient(0, t.shades.bottomFrom, 0, THUMB_H);
  bottom.addColorStop(0, "rgba(0,0,0,0)");
  bottom.addColorStop(1, "rgba(0,0,0,1)");
  ctx.fillStyle = bottom;
  ctx.fillRect(0, t.shades.bottomFrom, THUMB_W, THUMB_H - t.shades.bottomFrom);
  ctx.drawImage(leftShade(t), 0, 0);

  const layout = layoutThumbnail(t, scene.text, scene.logo, canvasMeasure(ctx));

  if (scene.logo && layout.logo) {
    const box = layout.logo;
    ctx.save();
    ctx.shadowColor = `rgba(0,0,0,${t.logo.shadowAlpha})`;
    ctx.shadowBlur = t.logo.shadowBlur;
    ctx.drawImage(logoSource(scene.logo, scene.logoMode), box.x, box.y, box.w, box.h);
    ctx.restore();
  }

  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";

  if (layout.title) {
    const s = t.title;
    ctx.font = fontString(s, layout.title.size);
    layout.title.lines.forEach((line, i) => {
      const baseline = layout.title!.baselines[i]!;
      ctx.fillStyle = "#000";
      ctx.fillText(line, s.x + s.shadow.dx, baseline + s.shadow.dy);
      ctx.fillStyle = "#fff";
      ctx.fillText(line, s.x, baseline);
    });
  }

  if (layout.badge) {
    const colour = normaliseHex(scene.badgeColour) ?? DEFAULT_BADGE_COLOUR;
    const { box } = layout.badge;
    ctx.fillStyle = colour;
    ctx.fillRect(box.x, box.y, box.w, box.h);
    ctx.fillStyle = badgeTextColour(colour);
    ctx.font = fontString(t.badge, t.badge.size);
    ctx.fillText(prepareText(t.badge, scene.text.badge), layout.badge.textX, layout.badge.baseline);
  }

  if (layout.subtitle) {
    ctx.fillStyle = "#fff";
    ctx.font = fontString(t.subtitle, layout.subtitle.size);
    ctx.fillText(layout.subtitle.text, layout.subtitle.x, layout.subtitle.baseline);
  }

  ctx.restore();
  return layout;
}

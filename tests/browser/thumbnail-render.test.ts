/**
 * The Classic thumbnail renderer in real Chromium, WebKit and Firefox (spec 16): fonts load,
 * the badge is filled and padded as specified, and the YouTube corner stays clear.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { renderThumbnail, type ThumbScene } from "../../src/engine/thumbnail/render";
import { CLASSIC } from "../../src/engine/thumbnail/template";
import { loadThumbFonts } from "../../src/ui/tabs/thumbnail/fonts";

const W = 1280;
const H = 720;
const RED = [0xe6, 0x3b, 0x2e];

function solid(width: number, height: number, colour: string): OffscreenCanvas {
  const c = new OffscreenCanvas(width, height);
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = colour;
  ctx.fillRect(0, 0, width, height);
  return c;
}

function scene(overrides: Partial<ThumbScene> = {}): ThumbScene {
  return {
    template: CLASSIC,
    frame: solid(1920, 1080, "#808080"),
    crop: { zoom: 1, panX: 0, panY: 0 },
    boost: false,
    logo: solid(200, 50, "#ffffff"),
    logoMode: "original",
    text: { title: "Artist Name", badge: "LIVE DJ SET", subtitle: "Event Name 2026" },
    badgeColour: "#E63B2E",
    ...overrides,
  };
}

function draw(s: ThumbScene) {
  const canvas = new OffscreenCanvas(W, H);
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  const layout = renderThumbnail(ctx, s);
  return { layout, pixels: ctx.getImageData(0, 0, W, H).data };
}

const at = (data: Uint8ClampedArray, x: number, y: number) => {
  const i = (Math.round(y) * W + Math.round(x)) * 4;
  return [data[i]!, data[i + 1]!, data[i + 2]!];
};
const far = (a: number[], b: number[], tolerance: number) => a.some((v, i) => Math.abs(v - b[i]!) > tolerance);

beforeAll(async () => {
  await loadThumbFonts();
});

describe("renderThumbnail (Classic)", () => {
  it("loads Anton and Jost before drawing", () => {
    expect(document.fonts.check("148px Anton")).toBe(true);
    expect(document.fonts.check("700 30px Jost")).toBe(true);
  });

  it("fills the badge with the badge colour", () => {
    const { layout, pixels } = draw(scene());
    const box = layout.badge!.box;
    expect(far(at(pixels, box.x + 3, box.y + box.h / 2), RED, 2)).toBe(false);
  });

  it("pads the badge text by 14 px on every side", () => {
    const { layout, pixels } = draw(scene());
    const box = layout.badge!.box;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    // Only fully covered pixels: the box's fractional right/bottom edge is anti-aliased.
    const right = Math.floor(box.x + box.w) - 1;
    const bottom = Math.floor(box.y + box.h) - 1;
    for (let y = Math.ceil(box.y); y <= bottom; y++) {
      for (let x = Math.ceil(box.x); x <= right; x++) {
        if (far(at(pixels, x, y), RED, 60)) {
          minX = Math.min(minX, x);
          maxX = Math.max(maxX, x);
          minY = Math.min(minY, y);
          maxY = Math.max(maxY, y);
        }
      }
    }
    const pads = [minX - box.x, box.x + box.w - 1 - maxX, minY - box.y, box.y + box.h - 1 - maxY];
    expect(minX).toBeGreaterThan(box.x);
    for (const pad of pads) expect(Math.abs(pad - 14), `pads ${pads.join(", ")}`).toBeLessThanOrEqual(2);
  });

  it("keeps the bottom-right corner clear of text", () => {
    const withText = draw(scene({ text: { title: "A Really Very Long Artist Name", badge: "ABCDEFGHIJKLMNOPQRSTUVWX", subtitle: "WWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWW" } })).pixels;
    const without = draw(scene({ text: { title: "", badge: "", subtitle: "" } })).pixels;
    for (let y = 640; y < H; y += 2) for (let x = 1080; x < W; x += 2) expect(far(at(withText, x, y), at(without, x, y), 2)).toBe(false);
  });

  it("leaves the top-right of the photo unshaded", () => {
    const { pixels } = draw(scene());
    expect(at(pixels, 1200, 100)[0]).toBeGreaterThanOrEqual(100);
  });

  it("draws an empty scene without text or logo", () => {
    const { layout } = draw(scene({ logo: null, text: { title: "", badge: "", subtitle: "" } }));
    expect(layout).toEqual({ title: null, badge: null, subtitle: null, logo: null });
  });
});

import { describe, expect, it } from "vitest";
import {
  badgeTextColour,
  clampCrop,
  coverRect,
  intersectsCorner,
  layoutThumbnail,
  normaliseHex,
  type Box,
  type Ink,
  type Layout,
  type Measure,
} from "../src/engine/thumbnail/layout";
import { CLASSIC } from "../src/engine/thumbnail/template";

/** Deterministic stand-in for canvas `measureText` (condensed caps): 0.45 em per character, cap height 0.72 em. */
const fake: Measure = (text: string, font: string): Ink => {
  const size = Number(/(\d+(?:\.\d+)?)px/.exec(font)![1]);
  return { width: 0.45 * size * text.length, ascent: 0.72 * size, descent: 0, left: 0 };
};

const empty = { title: "", badge: "", subtitle: "" };

function boxes(l: Layout): Box[] {
  return [...(l.title?.boxes ?? []), ...(l.badge ? [l.badge.box] : []), ...(l.subtitle ? [l.subtitle.box] : []), ...(l.logo ? [l.logo] : [])];
}

describe("badge", () => {
  it("badge box is the ink plus 14 px on every side", () => {
    const l = layoutThumbnail(CLASSIC, { ...empty, badge: "LIVE DJ SET" }, null, fake);
    const ink = fake("LIVE DJ SET", "700 30px Jost");
    expect(l.badge!.box).toEqual({ x: 44, y: 622, w: ink.width + 28, h: ink.ascent + ink.descent + 28 });
    expect(l.badge!.textX).toBe(44 + 14 - ink.left);
    expect(l.badge!.baseline).toBe(622 + 14 + ink.ascent);
  });

  it("upper-cases badge text before measuring", () => {
    const a = layoutThumbnail(CLASSIC, { ...empty, badge: "live dj set" }, null, fake);
    const b = layoutThumbnail(CLASSIC, { ...empty, badge: "LIVE DJ SET" }, null, fake);
    expect(a.badge).toEqual(b.badge);
  });
});

describe("subtitle", () => {
  it("subtitle starts 18 px after the badge, centred on it", () => {
    const l = layoutThumbnail(CLASSIC, { ...empty, badge: "LIVE DJ SET", subtitle: "Event 2026" }, null, fake);
    const badge = l.badge!.box;
    const sub = l.subtitle!;
    expect(sub.x).toBe(badge.x + badge.w + 18);
    expect(sub.box.y + sub.box.h / 2).toBeCloseTo(badge.y + badge.h / 2, 6);
    expect(sub.size).toBe(30);
  });

  it("an overlong subtitle at 20 px is shortened with an ellipsis, never past x = 1060", () => {
    const l = layoutThumbnail(CLASSIC, { ...empty, badge: "LIVE DJ SET", subtitle: "W".repeat(200) }, null, fake);
    expect(l.subtitle!.size).toBe(20);
    expect(l.subtitle!.text.endsWith("…")).toBe(true);
    expect(l.subtitle!.box.x + l.subtitle!.box.w).toBeLessThanOrEqual(1060);
  });

  it("a subtitle that fits keeps its full text", () => {
    const l = layoutThumbnail(CLASSIC, { ...empty, subtitle: "Event 2026" }, null, fake);
    expect(l.subtitle!.text).toBe("EVENT 2026");
  });

  it("subtitle starts at the badge x when the badge is empty", () => {
    const l = layoutThumbnail(CLASSIC, { ...empty, subtitle: "Event 2026" }, null, fake);
    expect(l.subtitle!.x).toBe(44);
  });

  it("subtitle shrinks to end by x = 1060, never below 20 px", () => {
    const l = layoutThumbnail(CLASSIC, { ...empty, badge: "LIVE DJ SET", subtitle: "A VERY LONG EVENT NAME THAT GOES ON AND ON AND ON AND ON FOR A WHILE" }, null, fake);
    expect(l.subtitle!.size).toBeLessThan(30);
    expect(l.subtitle!.size).toBeGreaterThanOrEqual(20);
    expect(l.subtitle!.box.x + l.subtitle!.box.w).toBeLessThanOrEqual(1060);
  });
});

describe("title", () => {
  it("title keeps 148 px when it fits", () => {
    const l = layoutThumbnail(CLASSIC, { ...empty, title: "Pizza Hotline" }, null, fake);
    expect(l.title!.lines).toEqual(["PIZZA HOTLINE"]);
    expect(l.title!.size).toBe(148);
    expect(l.title!.baselines).toEqual([598]);
  });

  it("long titles shrink to fit, then wrap onto two lines above the badge row", () => {
    const title = "Tender Pressure with Alberta Balsam Live";
    const l = layoutThumbnail(CLASSIC, { ...empty, title }, null, fake);
    expect(l.title!.lines).toHaveLength(2);
    expect(l.title!.lines.join(" ")).toBe(title.toUpperCase());
    expect(l.title!.size).toBeGreaterThanOrEqual(96);
    expect(l.title!.baselines[1]).toBe(598);
    expect(l.title!.baselines[0]).toBeCloseTo(598 - l.title!.size * 0.95, 6);
    for (const b of l.title!.boxes) expect(b.x + b.w).toBeLessThanOrEqual(1060);
  });

  it("a title too long even at 96 px on two lines is shortened with an ellipsis, never past x = 1060", () => {
    for (const title of ["Supercalifragilisticexpialidociously Longword", "Supercalifragilisticexpialidociouslylongwordwithoutanyspaces", "A b2b B b2b C b2b D b2b E b2b F b2b G b2b H b2b I b2b J b2b K"]) {
      const l = layoutThumbnail(CLASSIC, { ...empty, title }, null, fake);
      expect(l.title!.size).toBe(96);
      expect(l.title!.lines.some((line) => line.endsWith("…")), title).toBe(true);
      for (const b of l.title!.boxes) expect(b.x + b.w, title).toBeLessThanOrEqual(1060);
    }
  });

  it("a title that fits keeps every character", () => {
    const l = layoutThumbnail(CLASSIC, { ...empty, title: "Tender Pressure with Alberta Balsam Live" }, null, fake);
    expect(l.title!.lines.some((line) => line.endsWith("…"))).toBe(false);
  });

  it("a medium title shrinks on one line before wrapping", () => {
    const l = layoutThumbnail(CLASSIC, { ...empty, title: "Morgane McGee b2b" }, null, fake);
    expect(l.title!.lines).toHaveLength(1);
    expect(l.title!.size).toBeLessThan(148);
    expect(l.title!.size).toBeGreaterThanOrEqual(96);
  });
});

describe("corner rule and empty scene", () => {
  it("no text or logo box enters the bottom-right corner", () => {
    const inputs = [
      { title: "Pizza Hotline", badge: "LIVE DJ SET", subtitle: "Amazing Jungle Boat Party 2026" },
      { title: "A Really Very Long Artist Name Indeed Yes", badge: "ABCDEFGHIJKLMNOPQRSTUVWX", subtitle: "WWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWW" },
      { title: "X", badge: "", subtitle: "Subtitle without badge that is fairly long" },
    ];
    for (const text of inputs) {
      const l = layoutThumbnail(CLASSIC, text, { width: 4000, height: 1000 }, fake);
      for (const b of boxes(l)) expect(intersectsCorner(b), JSON.stringify({ text, b })).toBe(false);
    }
  });

  it("intersectsCorner detects boxes in x ≥ 1080, y ≥ 640", () => {
    expect(intersectsCorner({ x: 1000, y: 600, w: 100, h: 50 })).toBe(true);
    expect(intersectsCorner({ x: 1000, y: 600, w: 79, h: 50 })).toBe(false);
    expect(intersectsCorner({ x: 1100, y: 500, w: 50, h: 139 })).toBe(false);
  });

  it("an empty scene has no text boxes and no logo", () => {
    const l = layoutThumbnail(CLASSIC, empty, null, fake);
    expect(l).toEqual({ title: null, badge: null, subtitle: null, logo: null });
  });

  it("whitespace-only fields count as empty", () => {
    const l = layoutThumbnail(CLASSIC, { title: "  ", badge: " ", subtitle: "\t" }, null, fake);
    expect(l).toEqual({ title: null, badge: null, subtitle: null, logo: null });
  });
});

describe("logo", () => {
  it("very wide logos are capped at 512 px wide", () => {
    expect(layoutThumbnail(CLASSIC, empty, { width: 1000, height: 100 }, fake).logo).toEqual({ x: 40, y: 36, w: 512, h: 51.2 });
    expect(layoutThumbnail(CLASSIC, empty, { width: 400, height: 400 }, fake).logo).toEqual({ x: 40, y: 36, w: 58, h: 58 });
  });
});

describe("colours", () => {
  it("badge text is white on red and black on yellow", () => {
    expect(badgeTextColour("#E63B2E")).toBe("#FFFFFF");
    expect(badgeTextColour("#FFD21F")).toBe("#000000");
    expect(badgeTextColour("#FFFFFF")).toBe("#000000");
    expect(badgeTextColour("#000000")).toBe("#FFFFFF");
  });

  it("normaliseHex accepts #rgb and #rrggbb only", () => {
    expect(normaliseHex("#e63b2e")).toBe("#E63B2E");
    expect(normaliseHex("#fff")).toBe("#FFFFFF");
    expect(normaliseHex(" #26fd75 ")).toBe("#26FD75");
    expect(normaliseHex("red")).toBeNull();
    expect(normaliseHex("#12345")).toBeNull();
    expect(normaliseHex("26FD75")).toBeNull();
  });
});

describe("crop", () => {
  it("cover crop fills 16:9 from any source", () => {
    expect(coverRect(1920, 1080, { zoom: 1, panX: 0, panY: 0 })).toEqual({ sx: 0, sy: 0, sw: 1920, sh: 1080 });
    const v = coverRect(1080, 1920, { zoom: 1, panX: 0, panY: 0 });
    expect(v.sw).toBe(1080);
    expect(v.sh).toBeCloseTo(607.5, 6);
    expect(v.sy).toBeCloseTo((1920 - 607.5) / 2, 6);
    const tiny = coverRect(64, 48, { zoom: 1, panX: 0, panY: 0 });
    expect(tiny).toEqual({ sx: 0, sy: 6, sw: 64, sh: 36 });
  });

  it("pan is clamped to the source", () => {
    const r = coverRect(1920, 1080, { zoom: 2, panX: 1, panY: -1 });
    expect(r.sw).toBe(960);
    expect(r.sx + r.sw).toBe(1920);
    expect(r.sy).toBe(0);
    expect(clampCrop({ zoom: 5, panX: 3, panY: -3 })).toEqual({ zoom: 3, panX: 1, panY: -1 });
    expect(clampCrop({ zoom: 0.5, panX: Number.NaN, panY: 0.25 })).toEqual({ zoom: 1, panX: 0, panY: 0.25 });
  });
});

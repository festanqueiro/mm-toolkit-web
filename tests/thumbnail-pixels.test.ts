import { describe, expect, it } from "vitest";
import { encodeUnderLimit, JPEG_LADDER } from "../src/engine/thumbnail/encode";
import { boostPixels, opaqueBounds, recolourLogo } from "../src/engine/thumbnail/pixels";

const px = (...values: number[]) => new Uint8ClampedArray(values);

describe("boostPixels", () => {
  it("boost leaves greys grey and keeps mid-grey near 128", () => {
    const data = px(128, 128, 128, 255);
    boostPixels(data);
    expect(data[0]).toBe(data[1]);
    expect(data[1]).toBe(data[2]);
    expect(Math.abs(data[0]! - 128)).toBeLessThanOrEqual(1);
  });

  it("boost raises saturation and contrast", () => {
    const colour = px(200, 120, 80, 255);
    boostPixels(colour);
    expect(Math.max(colour[0]!, colour[1]!, colour[2]!) - Math.min(colour[0]!, colour[1]!, colour[2]!)).toBeGreaterThan(200 - 80);
    const dark = px(40, 40, 40, 255);
    boostPixels(dark);
    expect(dark[0]).toBeLessThan(40);
    const light = px(220, 220, 220, 255);
    boostPixels(light);
    expect(light[0]).toBeGreaterThan(220);
  });

  it("boost keeps black and white fixed", () => {
    const data = px(0, 0, 0, 255, 255, 255, 255, 255);
    boostPixels(data);
    expect([...data]).toEqual([0, 0, 0, 255, 255, 255, 255, 255]);
  });

  it("boost never touches alpha", () => {
    const data = px(200, 120, 80, 77, 10, 20, 30, 0);
    boostPixels(data);
    expect(data[3]).toBe(77);
    expect(data[7]).toBe(0);
  });
});

describe("recolourLogo", () => {
  it("recolour white/black keeps alpha; original is a no-op", () => {
    const white = px(10, 20, 30, 128, 200, 100, 0, 0);
    recolourLogo(white, "white");
    expect([...white]).toEqual([255, 255, 255, 128, 255, 255, 255, 0]);
    const black = px(10, 20, 30, 128);
    recolourLogo(black, "black");
    expect([...black]).toEqual([0, 0, 0, 128]);
    const original = px(10, 20, 30, 128);
    recolourLogo(original, "original");
    expect([...original]).toEqual([10, 20, 30, 128]);
  });
});

describe("encodeUnderLimit", () => {
  const MB = 1024 * 1024;
  const sized = (bytes: number) => new Blob([new Uint8Array(Math.round(bytes))]);

  it("uses the ladder 0.92 → 0.5", () => {
    expect(JPEG_LADDER).toEqual([0.92, 0.85, 0.78, 0.7, 0.6, 0.5]);
  });

  it("keeps 0.92 when it already fits", async () => {
    const asked: number[] = [];
    const r = await encodeUnderLimit(async (q) => (asked.push(q), sized(100_000)));
    expect(r).toMatchObject({ quality: 0.92, fits: true });
    expect(asked).toEqual([0.92]);
  });

  it("encode steps down until under 2 MB", async () => {
    const r = await encodeUnderLimit(async (q) => sized(q * 3 * MB));
    expect(r.quality).toBe(0.6);
    expect(r.fits).toBe(true);
    expect(r.blob.size).toBeLessThanOrEqual(2 * MB);
  });

  it("encode reports when even the lowest quality is too big", async () => {
    const r = await encodeUnderLimit(async () => sized(3 * MB));
    expect(r).toMatchObject({ quality: 0.5, fits: false });
  });
});

describe("opaqueBounds", () => {
  const image = (w: number, h: number, opaque: (x: number, y: number) => number) => {
    const data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data[(y * w + x) * 4 + 3] = opaque(x, y);
    return data;
  };

  it("finds the visible part of a padded logo", () => {
    const data = image(10, 10, (x, y) => (x >= 4 && x < 7 && y >= 5 && y < 7 ? 255 : 0));
    expect(opaqueBounds(data, 10, 10)).toEqual({ x: 4, y: 5, w: 3, h: 2 });
  });

  it("ignores near-invisible pixels (alpha below 8)", () => {
    const data = image(10, 10, (x, y) => (x === 2 && y === 2 ? 255 : 5));
    expect(opaqueBounds(data, 10, 10)).toEqual({ x: 2, y: 2, w: 1, h: 1 });
  });

  it("keeps an opaque image whole and reports an empty one", () => {
    expect(opaqueBounds(image(4, 3, () => 255), 4, 3)).toEqual({ x: 0, y: 0, w: 4, h: 3 });
    expect(opaqueBounds(image(4, 3, () => 0), 4, 3)).toBeNull();
  });
});

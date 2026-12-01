import { readFileSync } from "node:fs";
import { decode, encode } from "fast-png";
import { describe, expect, it } from "vitest";
import { fitVisualFrame } from "../src/engine/effects/cpu/effects";
import { solidImage } from "../src/engine/effects/cpu/image";
import { canvasSize, hexColor, parseHexColor, previewSize, PROFILES, QUALITIES, videoBitrate } from "../src/engine/video-creator";
import { decodeImage } from "../src/io/image-decode";
import { goldenFile } from "./golden";

describe("output options", () => {
  it("profiles in desktop order", () => {
    expect(PROFILES.map((p) => p.label)).toEqual(["Visual native", "Reels / TikTok / Shorts · 1080 × 1920", "Instagram Post · 1080 × 1080", "YouTube · 1920 × 1080"]);
  });

  it("canvas: profile size, or native rounded down to even", () => {
    expect(canvasSize([1080, 1920], [801, 1201])).toEqual([1080, 1920]);
    expect(canvasSize(null, [801, 1201])).toEqual([800, 1200]);
  });

  it("preview: longest edge capped at 540, never upscaled", () => {
    expect(previewSize([1080, 1920])).toEqual([304, 540]);
    expect(previewSize([1920, 1080])).toEqual([540, 304]);
    expect(previewSize([64, 48])).toEqual([64, 48]);
  });

  it("bitrate = w × h × fps × bpp; High is the default 0.14", () => {
    expect(QUALITIES.map((q) => q.value)).toEqual(["maximum", "high", "standard", "small"]);
    expect(videoBitrate([1080, 1920], 24, "high")).toBe(Math.round(1080 * 1920 * 24 * 0.14));
  });

  it("hex colour round-trip", () => {
    expect(hexColor([25, 25, 29])).toBe("#19191d");
    expect(parseHexColor("#19191D")).toEqual([25, 25, 29]);
    expect(parseHexColor("nope")).toBeNull();
  });
});

describe("decodeImage (PNG path, Pillow convert semantics)", () => {
  const file = (bytes: Uint8Array, name = "x.png") => new File([bytes as Uint8Array<ArrayBuffer>], name);

  it("RGB and RGBA PNGs decode to their exact bytes", async () => {
    for (const name of ["frames/input.png", "frames/overlay-rgba.png"]) {
      const bytes = readFileSync(goldenFile(name));
      const ref = decode(bytes);
      const image = await decodeImage(file(bytes));
      expect([image.width, image.height, image.channels]).toEqual([ref.width, ref.height, ref.channels]);
      expect(Buffer.from(image.data).equals(Buffer.from(ref.data as Uint8Array))).toBe(true);
    }
  });

  it("grayscale(+alpha) expands to RGB(A); 16-bit keeps the high byte", async () => {
    const gray = await decodeImage(file(encode({ width: 2, height: 1, channels: 1, depth: 8, data: Uint8Array.from([10, 200]) })));
    expect([gray.channels, ...gray.data]).toEqual([3, 10, 10, 10, 200, 200, 200]);
    const ga = await decodeImage(file(encode({ width: 1, height: 1, channels: 2, depth: 8, data: Uint8Array.from([7, 128]) })));
    expect([ga.channels, ...ga.data]).toEqual([4, 7, 7, 7, 128]);
    const deep = await decodeImage(file(encode({ width: 1, height: 1, channels: 3, depth: 16, data: Uint16Array.from([0x1234, 0xff00, 0x00ff]) })));
    expect([...deep.data]).toEqual([0x12, 0xff, 0x00]);
  });

  it("rejects bytes that aren't an image", async () => {
    await expect(decodeImage(file(new TextEncoder().encode("not an image")))).rejects.toThrow();
  });
});

describe("framing (fitVisualFrame)", () => {
  // 4×2: left half red, right half blue.
  const visual = { width: 4, height: 2, channels: 3 as const, data: Uint8Array.from([0, 1].flatMap(() => [255, 0, 0, 255, 0, 0, 0, 0, 255, 0, 0, 255])) };
  const background = solidImage(8, 16, [1, 2, 3]);
  const pixel = (image: { width: number; data: Uint8Array }, x: number, y: number) => [...image.data.subarray((y * image.width + x) * 3, (y * image.width + x) * 3 + 3)];

  it("fit keeps the whole visual, with background around it", () => {
    const out = fitVisualFrame(visual, [8, 16], background);
    expect(pixel(out, 4, 0)).toEqual([1, 2, 3]);
    expect(pixel(out, 0, 8)[0]).toBeGreaterThan(200);
    expect(pixel(out, 7, 8)[2]).toBeGreaterThan(200);
  });

  it("fill covers the frame around the visual's centre", () => {
    const out = fitVisualFrame(visual, [8, 16], background, true);
    expect([out.width, out.height]).toEqual([8, 16]);
    for (const y of [0, 15]) {
      const left = pixel(out, 0, y);
      const right = pixel(out, 7, y);
      expect(left[0]).toBeGreaterThan(left[2]!);
      expect(right[2]).toBeGreaterThan(right[0]!);
    }
  });
});

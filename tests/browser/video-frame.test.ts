/** FrameReader (spec 16 "Framing") in real Chromium, WebKit and Firefox. */
import { describe, expect, it } from "vitest";
import { FrameReader, FrameReadError } from "../../src/io/video-frame";

const urls = import.meta.glob("../../fixtures/media/*", { query: "?url", import: "default", eager: true }) as Record<string, string>;

async function fixture(name: string): Promise<File> {
  const url = urls[`../../fixtures/media/${name}`];
  if (!url) throw new Error(`Missing fixture ${name}`);
  return new File([await (await fetch(url)).arrayBuffer()], name);
}

function pixels(canvas: HTMLCanvasElement | OffscreenCanvas): Uint8ClampedArray {
  const ctx = canvas.getContext("2d") as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
  return ctx.getImageData(0, 0, canvas.width, canvas.height).data;
}

describe("FrameReader", () => {
  it("opens a video and returns native-size frames", async () => {
    const reader = await FrameReader.open(await fixture("clip-3s-320x240.mp4"));
    try {
      expect(reader.duration).toBeGreaterThan(2.9);
      expect(reader.duration).toBeLessThan(3.1);
      expect([reader.width, reader.height]).toEqual([320, 240]);
      expect(reader.frameStep).toBeCloseTo(1 / 24, 3);
      const frame = await reader.frameAt(1.5);
      expect([frame.width, frame.height]).toEqual([320, 240]);
    } finally {
      reader.dispose();
    }
  });

  it("never reads the whole file", async () => {
    const file = await fixture("clip-3s-320x240.mp4");
    const whole = () => {
      throw new Error("read the whole file");
    };
    Object.assign(file, { arrayBuffer: whole, text: whole, stream: whole, bytes: whole });
    const reader = await FrameReader.open(file);
    try {
      const frame = await reader.frameAt(2);
      expect(frame.width).toBe(320);
    } finally {
      reader.dispose();
    }
  });

  it("rejects files without a decodable video track", async () => {
    await expect(FrameReader.open(await fixture("broken.png"))).rejects.toBeInstanceOf(FrameReadError);
    const audio = FrameReader.open(await fixture("tone-4s.mp3"));
    await expect(audio).rejects.toBeInstanceOf(FrameReadError);
    await expect(audio).rejects.toMatchObject({ kind: "unsupported" });
  });

  it("asks for the latest frame only while scrubbing", async () => {
    const reader = await FrameReader.open(await fixture("clip-3s-320x240.mp4"));
    try {
      const times = Array.from({ length: 20 }, (_, i) => (i * 2.9) / 19);
      const frames = await Promise.all(times.map((t) => reader.frameAt(t)));
      expect(frames).toHaveLength(20);
      const last = pixels(frames.at(-1)!);
      const fresh = pixels(await reader.frameAt(times.at(-1)!));
      expect(last).toEqual(fresh);
      const first = pixels(await reader.frameAt(0));
      expect(last).not.toEqual(first);
    } finally {
      reader.dispose();
    }
  });

  it("clamps times past the end to the last frame", async () => {
    const reader = await FrameReader.open(await fixture("clip-3s-320x240.mp4"));
    try {
      const frame = await reader.frameAt(99);
      expect(frame.width).toBe(320);
    } finally {
      reader.dispose();
    }
  });
});

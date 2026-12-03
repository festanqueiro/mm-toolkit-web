import { describe, expect, it } from "vitest";
import { BADGE_MAX, LOGO_REMEMBER_MAX, parseThumbRecord, rememberLogo, sameSource, thumbnailName, thumbRequirements, type StoredLogo } from "../src/engine/thumbnail/rules";

const file = (bytes: number, name = "logo.png", type = "image/png") => new File([new Uint8Array(bytes)], name, { type });

describe("thumbnailName", () => {
  it("names the output after the source", () => {
    expect(thumbnailName("Boat Party 2026.mp4")).toBe("Boat Party 2026 - Thumbnail.jpg");
    expect(thumbnailName("a:b.mov")).toBe("a-b - Thumbnail.jpg");
    expect(thumbnailName("no-extension")).toBe("no-extension - Thumbnail.jpg");
  });
});

describe("rememberLogo", () => {
  it("remembers logos up to 5 MB", async () => {
    const saved: StoredLogo[] = [];
    expect(await rememberLogo(file(1024), async (l) => saved.push(l))).toBe("saved");
    expect(saved).toHaveLength(1);
    expect(saved[0]!.name).toBe("logo.png");
    expect(saved[0]!.type).toBe("image/png");
    expect(saved[0]!.bytes.byteLength).toBe(1024);

    let called = false;
    expect(await rememberLogo(file(LOGO_REMEMBER_MAX + 1), async () => (called = true))).toBe("too-big");
    expect(called).toBe(false);
    expect(await rememberLogo(file(LOGO_REMEMBER_MAX), async () => {})).toBe("saved");
  });

  it("reports when the browser refuses to store the logo", async () => {
    expect(await rememberLogo(file(10), () => Promise.reject(new DOMException("quota", "QuotaExceededError")))).toBe("failed");
  });
});

describe("parseThumbRecord", () => {
  const good = {
    tool: "thumbnail",
    template: "classic",
    text: { title: "Artist", badge: "LIVE DJ SET", subtitle: "Event 2026" },
    badgeColour: "#e63b2e",
    boost: false,
    logoMode: "white",
    logo: { name: "l.png", type: "image/png", bytes: new ArrayBuffer(8) },
    frame: { time: 12.5, zoom: 1.5, panX: 0.2, panY: -0.4 },
  };

  it("reads a well-formed record", () => {
    expect(parseThumbRecord(good)).toEqual({
      template: "classic",
      text: { title: "Artist", badge: "LIVE DJ SET", subtitle: "Event 2026" },
      badgeColour: "#E63B2E",
      boost: false,
      logoMode: "white",
      logo: good.logo,
      frame: { time: 12.5, zoom: 1.5, panX: 0.2, panY: -0.4 },
    });
  });

  it("parses History records leniently", () => {
    const r = parseThumbRecord({
      template: "neon",
      text: { title: 5, badge: "X".repeat(30) },
      badgeColour: "red",
      boost: "yes",
      logoMode: "purple",
      logo: { name: "big.png", type: "image/png", bytes: new ArrayBuffer(LOGO_REMEMBER_MAX + 1) },
      frame: { time: -3, zoom: 9, panX: 2, panY: Number.NaN },
    });
    expect(r.template).toBeUndefined();
    expect(r.badgeColour).toBeUndefined();
    expect(r.boost).toBeUndefined();
    expect(r.logoMode).toBeUndefined();
    expect(r.logo).toBeUndefined();
    expect(r.text).toEqual({ title: "", badge: "X".repeat(BADGE_MAX), subtitle: "" });
    expect(r.frame).toEqual({ time: 0, zoom: 3, panX: 1, panY: 0 });
  });

  it("ignores a record with nothing usable", () => {
    expect(parseThumbRecord({})).toEqual({});
    expect(parseThumbRecord({ text: null, frame: "x", logo: 3 })).toEqual({});
  });
});

describe("sameSource", () => {
  it("matches a re-selected source by name, size and date", () => {
    const f = new File([new Uint8Array(10)], "set.mp4", { lastModified: 1000 });
    expect(sameSource({ name: "set.mp4", size: 10, lastModified: 1000 }, f)).toBe(true);
    expect(sameSource({ name: "set.mp4", size: 11, lastModified: 1000 }, f)).toBe(false);
    expect(sameSource({ name: "other.mp4", size: 10, lastModified: 1000 }, f)).toBe(false);
    expect(sameSource({ name: "set.mp4", size: 10, lastModified: 999 }, f)).toBe(false);
    expect(sameSource(null, f)).toBe(false);
  });
});

describe("thumbRequirements", () => {
  it("lists what is missing, then says ready", () => {
    expect(thumbRequirements({ sourceOk: false, outputOk: false, running: false })).toEqual({
      ready: false,
      message: "To enable Export Thumbnail: choose a video; choose a writable export folder.",
    });
    expect(thumbRequirements({ sourceOk: true, outputOk: false, running: false }).message).toBe("To enable Export Thumbnail: choose a writable export folder.");
    expect(thumbRequirements({ sourceOk: true, outputOk: true, running: false })).toEqual({ ready: true, message: "✓ Ready to export." });
    expect(thumbRequirements({ sourceOk: true, outputOk: true, running: true })).toEqual({ ready: false, message: "Exporting…" });
  });
});

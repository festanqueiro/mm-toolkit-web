import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { historyRecords, mockFolderPicker, opfsFile, waitForStored } from "./helpers";

const media = (name: string) => fileURLToPath(new URL(`../fixtures/media/${name}`, import.meta.url));

async function pick(page: Page, region: string, path: string) {
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("region", { name: region }).getByRole("button", { name: "Choose…" }).click();
  await (await chooser).setFiles(path);
}

/** A cheap fingerprint of the preview canvas. */
const previewHash = (page: Page) =>
  page.getByTestId("thumb-canvas").evaluate((canvas: HTMLCanvasElement) => {
    const data = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height).data;
    let h = 0;
    for (let i = 0; i < data.length; i += 997) h = (h * 31 + data[i]!) >>> 0;
    return h;
  });

/** RGB at a point of the preview, in output (1280×720) pixels. */
const previewPixel = (page: Page, x: number, y: number) =>
  page.getByTestId("thumb-canvas").evaluate(
    (canvas: HTMLCanvasElement, [x, y]) => [...canvas.getContext("2d")!.getImageData(x!, y!, 1, 1).data.slice(0, 3)],
    [x, y],
  );

const badgeBox = async (page: Page) => {
  const value = await page.getByTestId("thumb-canvas").getAttribute("data-badge-box");
  return value ? value.split(",").map(Number) : null;
};

test.describe("YouTube Thumbnail Generator", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/#/thumbnail");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("YouTube Thumbnail Generator");
  });

  test("loading a video shows the frame and scrubbing changes it", async ({ page }) => {
    await pick(page, "Source", media("clip-3s-320x240.mp4"));
    await expect(page.getByTestId("source-status")).toHaveText("✓ Video ready.");
    await expect.poll(() => previewHash(page)).not.toBe(0);
    const before = await previewHash(page);
    await page.getByLabel("Frame position").fill("2.5");
    await expect.poll(() => previewHash(page)).not.toBe(before);
  });

  test("text and colour update the preview", async ({ page }) => {
    await page.getByLabel("Title", { exact: true }).fill("Artist Name");
    await page.getByLabel("Badge", { exact: true }).fill("live dj set");
    await page.getByRole("button", { name: "Badge colour #FFD21F" }).click();
    await expect.poll(() => badgeBox(page)).not.toBeNull();
    const [x, y, , h] = (await badgeBox(page))!;
    await expect.poll(() => previewPixel(page, x! + 3, y! + h! / 2)).toEqual([0xff, 0xd2, 0x1f]);
    // Black text on yellow: somewhere inside the box is near-black.
    const dark = await page.getByTestId("thumb-canvas").evaluate((canvas: HTMLCanvasElement, box) => {
      const [bx, by, bw, bh] = box;
      const d = canvas.getContext("2d")!.getImageData(Math.ceil(bx!), Math.ceil(by!), Math.floor(bw!), Math.floor(bh!)).data;
      for (let i = 0; i < d.length; i += 4) if (d[i]! < 40 && d[i + 1]! < 40 && d[i + 2]! < 40) return true;
      return false;
    }, (await badgeBox(page))!);
    expect(dark).toBe(true);
  });

  test("a non-video source and a non-image logo get clear messages", async ({ page }) => {
    await pick(page, "Source", media("broken.png"));
    await expect(page.getByTestId("source-status")).toHaveText("This file has no video this browser can read.");
    await pick(page, "Logo", media("broken.png"));
    await expect(page.getByTestId("logo-status")).toHaveText("This file is not an image this browser can read.");
  });

  test("the badge refuses more than 24 characters", async ({ page }) => {
    await page.getByLabel("Badge", { exact: true }).fill("X".repeat(30));
    await expect(page.getByLabel("Badge", { exact: true })).toHaveValue("X".repeat(24));
  });
});

const SOURCE = "clip-3s-320x240.mp4";
const OUTPUT = "clip-3s-320x240 - Thumbnail.jpg";

async function openTool(page: Page, browserName: string) {
  if (browserName === "chromium") await mockFolderPicker(page);
  await page.goto("/#/thumbnail");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("YouTube Thumbnail Generator");
}

/** Export and return the JPEG (folder on Chromium; a download elsewhere). */
async function exportThumb(page: Page, browserName: string): Promise<{ name: string; bytes: Buffer }> {
  if (browserName === "chromium") {
    await page.getByRole("region", { name: "Export" }).getByRole("button", { name: "Choose…" }).click();
    await page.getByRole("button", { name: "Export Thumbnail" }).click();
    await expect(page.getByTestId("progress-status")).toHaveText(`Saved ${OUTPUT}`);
    return { name: OUTPUT, bytes: Buffer.from(await opfsFile(page, OUTPUT), "base64") };
  }
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export Thumbnail" }).click();
  const d = await download;
  await expect(page.getByTestId("progress-status")).toHaveText(`Saved ${OUTPUT}`);
  return { name: d.suggestedFilename(), bytes: readFileSync(await d.path()) };
}

/** Decode a JPEG in the page; also its 320×180 downscale next to the preview's. */
const compareWithPreview = (page: Page, jpeg: Buffer) =>
  page.evaluate(async (b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/jpeg" }));
    const small = (source: CanvasImageSource) => {
      const c = new OffscreenCanvas(320, 180);
      const ctx = c.getContext("2d")!;
      ctx.drawImage(source, 0, 0, 320, 180);
      return ctx.getImageData(0, 0, 320, 180).data;
    };
    const a = small(bitmap);
    const b = small(document.querySelector<HTMLCanvasElement>("[data-testid=thumb-canvas]")!);
    let diff = 0;
    for (let i = 0; i < a.length; i += 4) diff += Math.abs(a[i]! - b[i]!) + Math.abs(a[i + 1]! - b[i + 1]!) + Math.abs(a[i + 2]! - b[i + 2]!);
    return { width: bitmap.width, height: bitmap.height, meanDiff: diff / ((a.length / 4) * 3) };
  }, jpeg.toString("base64"));

test.describe("YouTube Thumbnail Generator export", () => {
  test("exports a 1280×720 JPG under 2 MB named after the source, matching the preview", async ({ page, browserName }) => {
    await openTool(page, browserName);
    await pick(page, "Source", media(SOURCE));
    await expect(page.getByTestId("source-status")).toHaveText("✓ Video ready.");
    await page.getByLabel("Title", { exact: true }).fill("Artist Name");
    await page.getByLabel("Badge", { exact: true }).fill("LIVE DJ SET");
    await page.getByLabel("Subtitle").fill("Event Name 2026");
    const { name, bytes } = await exportThumb(page, browserName);
    expect(name).toBe(OUTPUT);
    expect(bytes.length).toBeLessThanOrEqual(2 * 1024 * 1024);
    expect([bytes[0], bytes[1]]).toEqual([0xff, 0xd8]);
    const decoded = await compareWithPreview(page, bytes);
    expect([decoded.width, decoded.height]).toEqual([1280, 720]);
    expect(decoded.meanDiff).toBeLessThan(6);
  });

  test("remembers logo, text and colour after a reload", async ({ page }) => {
    await page.goto("/#/thumbnail");
    await pick(page, "Logo", media("visual-320x240.png"));
    await expect(page.getByTestId("logo-status")).toHaveText("✓ Logo ready.");
    await page.getByLabel("Title", { exact: true }).fill("Remember Me");
    await page.getByLabel("Badge", { exact: true }).fill("LIVE");
    await page.getByLabel("Subtitle").fill("Somewhere 2026");
    await page.getByRole("button", { name: "Badge colour #FF4FA3" }).click();
    await waitForStored(page, "thumbs/badge_colour", "#FF4FA3");
    await waitForStored(page, "thumbs/subtitle", "Somewhere 2026");
    await expect.poll(() => page.evaluate(() => new Promise((resolve) => {
      const open = indexedDB.open("mm-toolkit");
      open.onsuccess = () => {
        const get = open.result.transaction("settings").objectStore("settings").get("thumbs/logo");
        get.onsuccess = () => resolve((get.result as { name?: string } | undefined)?.name ?? null);
      };
    }))).toBe("visual-320x240.png");
    await page.reload();
    await expect(page.getByLabel("Title", { exact: true })).toHaveValue("Remember Me");
    await expect(page.getByLabel("Badge", { exact: true })).toHaveValue("LIVE");
    await expect(page.getByLabel("Subtitle")).toHaveValue("Somewhere 2026");
    await expect(page.getByRole("button", { name: "Badge colour #FF4FA3" })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("logo-status")).toHaveText("✓ Logo ready.");
  });

  test("Load Job restores the setup and, for the same video, the frame", async ({ page, browserName }) => {
    await openTool(page, browserName);
    await pick(page, "Source", media(SOURCE));
    await expect(page.getByTestId("source-status")).toHaveText("✓ Video ready.");
    await page.getByLabel("Frame position").fill("2");
    await expect(page.getByTestId("frame-time")).toHaveText("00:00:02");
    await page.getByLabel("Zoom").fill("150");
    await page.getByLabel("Title", { exact: true }).fill("Load Me");
    await exportThumb(page, browserName);
    await page.getByRole("button", { name: "Clear" }).click();
    await page.getByLabel("Title", { exact: true }).fill("Something Else");
    await page.goto("/#/history");
    await page.getByRole("button", { name: "Load Job" }).click();
    await expect(page).toHaveURL(/#\/thumbnail$/);
    await expect(page.getByTestId("source-hint")).toHaveText(`Re-select ${SOURCE}`);
    await expect(page.getByLabel("Title", { exact: true })).toHaveValue("Load Me");
    await pick(page, "Source", media(SOURCE));
    await expect(page.getByTestId("source-status")).toHaveText("✓ Video ready.");
    await expect(page.getByTestId("frame-time")).toHaveText("00:00:02");
    await expect(page.getByLabel("Zoom")).toHaveValue("150");
  });
});

/** A valid 24-bit BMP bigger than the 5 MB remember limit (1600×1100 ≈ 5.3 MB). */
function bigBmp(): Buffer {
  const w = 1600;
  const h = 1100;
  const data = w * h * 3;
  const b = Buffer.alloc(54 + data, 0x80);
  b.write("BM", 0);
  b.writeUInt32LE(54 + data, 2);
  b.writeUInt32LE(0, 6);
  b.writeUInt32LE(54, 10);
  b.writeUInt32LE(40, 14);
  b.writeInt32LE(w, 18);
  b.writeInt32LE(h, 22);
  b.writeUInt16LE(1, 26);
  b.writeUInt16LE(24, 28);
  b.writeUInt32LE(0, 30);
  b.writeUInt32LE(data, 34);
  b.writeUInt32LE(0, 38);
  b.writeUInt32LE(0, 42);
  b.writeUInt32LE(0, 46);
  b.writeUInt32LE(0, 50);
  return b;
}

test.describe("YouTube Thumbnail Generator logo memory", () => {
  test("a remembered logo goes into History and Load Job brings it back", async ({ page, browserName }) => {
    await openTool(page, browserName);
    await pick(page, "Logo", media("visual-320x240.png"));
    await expect(page.getByTestId("logo-status")).toHaveText("✓ Logo ready.");
    await pick(page, "Source", media(SOURCE));
    await expect(page.getByTestId("source-status")).toHaveText("✓ Video ready.");
    await page.getByLabel("Title", { exact: true }).fill("With Logo");
    await exportThumb(page, browserName);
    await expect.poll(async () => (await historyRecords(page)).length).toBe(1);
    const [record] = await historyRecords(page);
    expect((record as { logo?: { name?: string } }).logo?.name).toBe("visual-320x240.png");
    await page.getByRole("button", { name: "Remove" }).click();
    await expect(page.getByTestId("logo-status")).toHaveCount(0);
    await page.goto("/#/history");
    await page.getByRole("button", { name: "Load Job" }).click();
    await expect(page).toHaveURL(/#\/thumbnail$/);
    await expect(page.getByTestId("logo-status")).toHaveText("✓ Logo ready.");
  });

  test("a logo too big to remember is not replaced by the previous one after a reload", async ({ page }) => {
    await page.goto("/#/thumbnail");
    await pick(page, "Logo", media("visual-320x240.png"));
    await expect(page.getByTestId("logo-status")).toHaveText("✓ Logo ready.");
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("region", { name: "Logo" }).getByRole("button", { name: "Choose…" }).click();
    await (await chooser).setFiles({ name: "big-logo.bmp", mimeType: "image/bmp", buffer: bigBmp() });
    await expect(page.getByTestId("logo-status")).toHaveText("✓ Logo ready.");
    await expect(page.getByTestId("logo-note")).toHaveText("This logo is too big to remember (max 5 MB). It works until you close the page.");
    await waitForStored(page, "thumbs/logo", null);
    await page.reload();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("YouTube Thumbnail Generator");
    await page.waitForTimeout(500);
    await expect(page.getByTestId("logo-status")).toHaveCount(0);
  });

  test("the title refuses text that can't fit even on two lines", async ({ page }) => {
    await page.goto("/#/thumbnail");
    await page.getByLabel("Title", { exact: true }).fill("Artist");
    await page.getByLabel("Title", { exact: true }).fill("W".repeat(120));
    await expect(page.getByLabel("Title", { exact: true })).toHaveValue("Artist");
  });
});

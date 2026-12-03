import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";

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

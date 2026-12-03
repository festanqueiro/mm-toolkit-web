# YouTube Thumbnail Generator Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A new web-only tool that turns a frame of the user's video, their logo and three lines of text into a 1280×720 YouTube thumbnail using the "Classic" template, fully on the device.

**Architecture:** Pure layout maths, pixel operations, rules and the template data live in `src/engine/thumbnail/` (Node-tested). One `renderThumbnail()` draws a scene onto any 2D canvas context and is used by both the live preview and the export (browser-tested). A Mediabunny-backed `FrameReader` in `src/io/` reads single full-resolution frames from files of any size. A Svelte tab (`src/ui/tabs/thumbnail/`) follows the Stem Splitter's state/tab pattern and the shared `ToolLayout`.

**Tech Stack:** Svelte 5 (runes), TypeScript 6, Mediabunny `CanvasSink`, Canvas 2D, IndexedDB (existing `storage/`), Vitest (unit in Node + browser project), Playwright e2e.

**Spec:** `docs/superpowers/specs/2026-12-03-youtube-thumbnail-generator-design.md` (approved 2026-12-03). Task 1 turns it into the repo's spec `docs/specs/16-thumbnail-generator.md`.

## Global Constraints

- Nothing leaves the device: no network at runtime, no remote fonts; the CSP in `vite.config.ts` is **not** changed.
- No built-in branding: no AMEN logo, name, colour or wording anywhere in code, defaults, placeholders or fixtures.
- Preview and export call the **same** `renderThumbnail()`; no second drawing path.
- Output: **1280×720 JPG**, ≤ **2 MB** (2 × 1024 × 1024 bytes), quality ladder starting at **0.92**.
- Name: `{source stem} - Thumbnail.jpg` via `safeFilename`, conflict policy from Settings (`general/conflict_policy`).
- Corner rule: no **text or logo** pixel box may intersect **x ≥ 1080 and y ≥ 640**; shades are exempt.
- Fonts: **Anton** (title) and **Jost** (badge, subtitle), OFL, self-hosted under `assets/fonts/`, loaded before any draw.
- Route `thumbnail`, label **`YouTube Thumbnail Generator`**, icon `image`. Subtitle: `Turn a frame of your video into a YouTube thumbnail with your logo and text. Everything runs on this device.`
- Repo rules from `CLAUDE.md`: no long work on the main thread (a single frame decode + one 1280×720 draw is allowed there), theme tokens for UI colours (template colours are content), Conventional Commits, `npm run lint && npm run check && npm test` green before every commit.
- Badge input max **24** characters. Remembered/recorded logo max **5 MB** (5 × 1024 × 1024 bytes).

## Review Focus

1. **A multi-GB source (the real case: 9 GB, 61 min).** Expect instant open and scrubbing; the file must never be read whole. → Task 4 test: `arrayBuffer`/`text`/`stream` on the source file are never called.
2. **Awkward logos:** very wide (10:1), tiny (16 px), not an image at all. Expect a capped width, a crisp-enough logo, and a clear message instead of a crash. → Task 2 test (wide cap) and Task 7 e2e (`broken.png` message).
3. **Non-16:9 or tiny sources** (9:16 phone video, the 64×48 fixture). Expect a full-bleed cover crop, never empty bars. → Task 2 test (`coverRect` for 1080×1920 and 64×48).
4. **Everything left empty** (no logo, no title, no badge, no subtitle). Expect a clean shaded frame export, no stray boxes or layout errors. → Task 2 test (empty layout has no text boxes) and Task 3 browser test (empty scene draws).
5. **Storage failures** (private browsing, quota): saving the logo fails. Expect the logo to keep working this session with the quiet note `This logo is too big to remember (max 5 MB). It works until you close the page.` or `Couldn't remember this logo in this browser.` → Task 5 test (`rememberLogo` with a rejecting store).

---

### Task 1: Spec 16 and docs index (specs-first)

**Files:**
- Create: `docs/specs/16-thumbnail-generator.md`
- Modify: `docs/specs/README.md` (table row 16), `docs/specs/14-roadmap.md` (web-only section: new tool, requested 2026-12-03), `docs/specs/11-data-model-and-persistence.md` (new keys, see Task 5), `README.md` (Tools table row)

- [ ] **Step 1: Write spec 16** in the style of `15-stem-splitter.md`: opening line "A web-only tool (not in the desktop app, requested 2026-12-03)", then sections **Classic template** (copy the design's layer table, corner rule and all "Calls" 2, 4, 8 as rules), **Layout** (Task 6's sections), **Messages** (the table in Task 6, verbatim), **Output** (name, JPG ladder, History record shape from Task 5), **Persistence** (Task 5 keys), **Testing**. Exact strings in this plan are the spec's strings.
- [ ] **Step 2: Index and cross-links**: README row `| 16 | [YouTube Thumbnail Generator](16-thumbnail-generator.md) | Web-only: thumbnails from a video frame, logo and text |`; spec 11 gets the `thumbs/*` rows; the root README's Tools table gets `| **YouTube Thumbnail Generator** | Pick a frame from your video, add your logo, artist name, a badge and a line of text, and export a 1280×720 YouTube thumbnail. |`.
- [ ] **Step 3: Commit**

```bash
git add docs/specs README.md docs/superpowers
git commit -m "docs: specify the YouTube Thumbnail Generator"
```

### Task 2: Template data and layout maths

**Files:**
- Create: `src/engine/thumbnail/template.ts`, `src/engine/thumbnail/layout.ts`
- Test: `tests/thumbnail-layout.test.ts`

**Interfaces:**
- Produces (template.ts):
  - `THUMB_W = 1280`, `THUMB_H = 720`, `CORNER = { x: 1080, y: 640 }`
  - `type TextSlot = { family: string; weight: number; size: number; minSize: number; uppercase: boolean }`
  - `type ThumbTemplate = { id: "classic"; logo: { x: number; y: number; height: number; maxWidth: number; shadowBlur: number; shadowAlpha: number }; title: TextSlot & { x: number; baseline: number; shadow: { dx: number; dy: number }; lineGap: number }; badge: TextSlot & { x: number; y: number; padding: number }; subtitle: TextSlot & { gap: number; maxRight: number }; shades: { bottomFrom: number; left: { alpha: number; from: number; gain: number } } }`
  - `CLASSIC: ThumbTemplate` with: logo `{x:40, y:36, height:58, maxWidth:512, shadowBlur:6, shadowAlpha:0.7}`; title `{family:"Anton", weight:400, size:148, minSize:96, uppercase:true, x:42, baseline:598, shadow:{dx:6,dy:6}, lineGap:0.95}`; badge `{family:"Jost", weight:700, size:30, minSize:30, uppercase:true, x:44, y:622, padding:14}`; subtitle `{family:"Jost", weight:400, size:30, minSize:20, uppercase:true, gap:18, maxRight:1060}`; shades `{bottomFrom:330, left:{alpha:0.55, from:0.35, gain:1.6}}`
  - `TEMPLATES: Record<"classic", ThumbTemplate>`
  - `SWATCHES = ["#E63B2E", "#FFD21F", "#FF6B1A", "#FF4FA3", "#26FD75", "#2ED8FF", "#FFFFFF"] as const`, `DEFAULT_BADGE_COLOUR = "#E63B2E"`
- Produces (layout.ts):
  - `type Ink = { width: number; ascent: number; descent: number; left: number }` (ink bounds as from `measureText`'s `actualBoundingBox*`)
  - `type Measure = (text: string, font: string) => Ink`
  - `fontString(slot: TextSlot, size: number): string` → e.g. `"700 30px Jost"`
  - `type Box = { x: number; y: number; w: number; h: number }`
  - `type ThumbText = { title: string; badge: string; subtitle: string }`
  - `type Layout = { title: { lines: string[]; size: number; baselines: number[]; boxes: Box[] } | null; badge: { box: Box; textX: number; baseline: number } | null; subtitle: { x: number; baseline: number; size: number; box: Box } | null; logo: Box | null }`
  - `layoutThumbnail(t: ThumbTemplate, text: ThumbText, logo: { width: number; height: number } | null, measure: Measure): Layout`
  - `badgeTextColour(hex: string): "#000000" | "#FFFFFF"` (WCAG relative luminance; higher contrast wins)
  - `normaliseHex(value: string): string | null` (`#rgb`/`#rrggbb`, case-insensitive → `#RRGGBB`, else null)
  - `type Crop = { zoom: number; panX: number; panY: number }` (zoom 1–3; pan −1…1, 0 = centred)
  - `clampCrop(c: Crop): Crop`
  - `coverRect(srcW: number, srcH: number, c: Crop): { sx: number; sy: number; sw: number; sh: number }` (source rectangle that maps onto 1280×720)
  - `intersectsCorner(b: Box): boolean`

- [ ] **Step 1: Write the failing tests** in `tests/thumbnail-layout.test.ts`, using a fake `Measure` where width = `0.6 × size × text.length`, ascent = `0.72 × size`, descent = 0, left = 0 (size parsed from the font string):

```ts
it("badge box is the ink plus 14 px on every side", () => {
  const l = layoutThumbnail(CLASSIC, { title: "", badge: "LIVE DJ SET", subtitle: "" }, null, fake);
  const ink = fake("LIVE DJ SET", "700 30px Jost");
  expect(l.badge!.box).toEqual({ x: 44, y: 622, w: ink.width + 28, h: ink.ascent + ink.descent + 28 });
  expect(l.badge!.textX).toBe(44 + 14 - ink.left);
  expect(l.badge!.baseline).toBe(622 + 14 + ink.ascent);
});
it("subtitle starts 18 px after the badge, centred on it", ...)       // x = box.x + box.w + 18; box centre y == badge centre y
it("subtitle starts at the badge x when the badge is empty", ...)     // x == 44
it("subtitle shrinks to end by x = 1060, never below 20 px", ...)     // long text → size < 30, box.x + box.w <= 1060; size >= 20
it("title keeps 148 px when it fits", ...)                            // "PIZZA HOTLINE": one line, size 148, baseline 598
it("long titles shrink to fit, then wrap onto two lines above the badge row", ...)
                                                                      // 40-char title → 2 lines, size >= 96, last baseline 598, no box past x 1080 in corner band
it("no text or logo box enters the bottom-right corner", ...)         // for several long inputs: every box → intersectsCorner(b) === false
it("an empty scene has no text boxes and no logo", ...)               // all fields "" and logo null → title, badge, subtitle, logo all null
it("very wide logos are capped at 512 px wide", ...)                  // logo 1000×100 → w 512, h 51.2; 400×400 → h 58, w 58
it("badge text is white on red and black on yellow", ...)             // "#E63B2E" → "#FFFFFF"; "#FFD21F" → "#000000"; "#FFFFFF" → "#000000"
it("normaliseHex accepts #rgb and #rrggbb only", ...)                 // "#e63b2e" → "#E63B2E"; "#fff" → "#FFFFFF"; "red", "#12345" → null
it("cover crop fills 16:9 from any source", ...)                      // 1920×1080 zoom 1 → {0,0,1920,1080}; 1080×1920 → sw 1080, sh 607.5, centred; 64×48 → sh 36
it("pan is clamped to the source", ...)                               // zoom 2, panX 1 → sx + sw == srcW; clampCrop({zoom:5,panX:3,panY:-3}) → {3,1,-1}
```

- [ ] **Step 2: Run** `npx vitest run tests/thumbnail-layout.test.ts` — Expected: FAIL (modules missing).
- [ ] **Step 3: Implement** `template.ts` (data only) and `layout.ts`. Title fitting: try sizes from 148 down to 96 in 2 px steps for one line whose right edge stays ≤ 1060 (the corner's left edge minus 20); if none fits, split at the space nearest the middle into two lines and repeat the search for the wider line; line 2's baseline is 598, line 1's is `598 − size × lineGap`. Text is upper-cased per slot before measuring. Subtitle: same step-down from 30 to 20 against `maxRight`; at the floor it is laid out as-is (the UI caps input so this can't overflow; Task 6).
- [ ] **Step 4: Run** the test file — Expected: PASS. Then `npm run lint && npm run check`.
- [ ] **Step 5: Commit** `feat: add thumbnail template data and layout maths`

### Task 3: Pixels, encoding, fonts and the renderer

**Files:**
- Create: `src/engine/thumbnail/pixels.ts`, `src/engine/thumbnail/encode.ts`, `src/engine/thumbnail/render.ts`, `src/ui/tabs/thumbnail/fonts.ts`, `assets/fonts/Anton-Regular.ttf`, `assets/fonts/Jost-VariableFont_wght.ttf`, `assets/fonts/OFL-Anton.txt`, `assets/fonts/OFL-Jost.txt`
- Modify: `src/ui/tabs/About.svelte` (credit line next to the Material Icons one)
- Test: `tests/thumbnail-pixels.test.ts`, `tests/browser/thumbnail-render.test.ts`

**Interfaces:**
- Consumes: Task 2's `ThumbTemplate`, `layoutThumbnail`, `Measure`, `coverRect`, `badgeTextColour`, `fontString`.
- Produces:
  - `boostPixels(rgba: Uint8ClampedArray): void` (in place: saturation × 1.25, then sigmoidal contrast 3 at 50 %, ImageMagick's `-sigmoidal-contrast 3x50%` formula; alpha untouched)
  - `recolourLogo(rgba: Uint8ClampedArray, mode: LogoMode): void` with `type LogoMode = "original" | "white" | "black"` (sets RGB, keeps alpha; `original` is a no-op)
  - `encodeUnderLimit(encode: (quality: number) => Promise<Blob>, limit?: number): Promise<{ blob: Blob; quality: number; fits: boolean }>`, ladder `[0.92, 0.85, 0.78, 0.7, 0.6, 0.5]`, default limit `2 * 1024 * 1024`; returns the first that fits, else the last with `fits: false`
  - `type ThumbScene = { template: ThumbTemplate; frame: CanvasImageSource & { width: number; height: number }; crop: Crop; boost: boolean; logo: (CanvasImageSource & { width: number; height: number }) | null; logoMode: LogoMode; text: ThumbText; badgeColour: string }`
  - `renderThumbnail(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, scene: ThumbScene): Layout` (always draws at 1280×720; callers scale the canvas with CSS; returns the layout so the UI can hit-test)
  - `canvasMeasure(ctx): Measure`
  - `loadThumbFonts(): Promise<void>` (FontFace for `Anton` 400 and `Jost` 100–900 from Vite `?url` imports, `document.fonts.add`, awaits both `.load()`; memoised)

- [ ] **Step 1: Fetch the fonts** from `github.com/google/fonts` (`ofl/anton/Anton-Regular.ttf`, `ofl/jost/Jost[wght].ttf` saved as `Jost-VariableFont_wght.ttf`, and each folder's `OFL.txt`). Record the commit hash used in spec 16's Testing/Assets note.
- [ ] **Step 2: Write failing unit tests** `tests/thumbnail-pixels.test.ts`:

```ts
it("boost leaves greys grey and keeps mid-grey near 128", ...)   // [128,128,128,255] → each channel within ±1 of 128, all equal
it("boost raises saturation and contrast", ...)                  // [200,120,80,255]: max−min grows; [40,40,40] darkens; [220,220,220] brightens
it("boost never touches alpha", ...)
it("recolour white/black keeps alpha; original is a no-op", ...)
it("encode steps down until under 2 MB", ...)                    // fake encoder: size = q * 3 MB → quality 0.6, fits true
it("encode reports when even the lowest quality is too big", ...) // size always 3 MB → quality 0.5, fits false
```

- [ ] **Step 3: Run** `npx vitest run tests/thumbnail-pixels.test.ts` — Expected: FAIL.
- [ ] **Step 4: Implement** `pixels.ts` and `encode.ts`. Run again — Expected: PASS.
- [ ] **Step 5: Write the failing browser test** `tests/browser/thumbnail-render.test.ts` (runs in the `gl` project, all three engines). Frame: a 1920×1080 `OffscreenCanvas` filled mid-grey `#808080`; logo: 200×50 white canvas; text `{title:"Artist Name", badge:"LIVE DJ SET", subtitle:"Event Name 2026"}`; badge `#E63B2E`; boost off.

```ts
await loadThumbFonts();
expect(document.fonts.check("148px Anton")).toBe(true);
expect(document.fonts.check("700 30px Jost")).toBe(true);
const layout = renderThumbnail(ctx, scene);
// badge fill: a pixel 3 px inside the box's left edge, vertically centred, is the badge colour (±2)
// badge padding: the first non-red column inside the box is at box.x + 14 (±1), and so is the gap on the right
// corner: no pixel in x≥1080,y≥640 is brighter than the shaded grey at the same spot rendered with empty text (±2)
// top-right stays bright: pixel (1200, 100) is ≥ 100 (shades don't darken it)
// empty scene: renderThumbnail with all text "" and logo null returns a layout of nulls and draws without throwing
```

- [ ] **Step 6: Run** `npm run test:gl -- tests/browser/thumbnail-render.test.ts` — Expected: FAIL.
- [ ] **Step 7: Implement** `render.ts` and `fonts.ts`. Draw order: frame via `coverRect` (+ `boostPixels` through `getImageData`/`putImageData` when `boost`), bottom gradient (`createLinearGradient(0, 330, 0, 720)` transparent → black), left shade (one 1280×720 `ImageData` alpha mask from the template's formula, cached per template), logo (recoloured via an offscreen copy; `shadowColor rgba(0,0,0,0.7)`, `shadowBlur 6`), title (black copy at +6,+6 then white), badge rect + text in `badgeTextColour`, subtitle white. Measure with `canvasMeasure(ctx)` after setting `ctx.font`. Add the About credit: `Anton and Jost fonts used under the SIL Open Font License 1.1.`
- [ ] **Step 8: Run** `npm run test:gl` and `npm test` — Expected: PASS. `npm run lint && npm run check`.
- [ ] **Step 9: Commit** `feat: render Classic thumbnails on a 2D canvas`

### Task 4: Full-resolution frame reader

**Files:**
- Create: `src/io/video-frame.ts`
- Test: `tests/browser/video-frame.test.ts`

**Interfaces:**
- Produces:
  - `class FrameReader { static open(file: Blob): Promise<FrameReader>; readonly duration: number; readonly width: number; readonly height: number; readonly frameStep: number; frameAt(seconds: number): Promise<HTMLCanvasElement | OffscreenCanvas>; dispose(): void }`
  - `FrameReadError` (`kind: "unsupported" | "unreadable"`)
- Notes: Mediabunny `Input` + `BlobSource` + `CanvasSink(track, { width: displayWidth, height: displayHeight, fit: "fill", poolSize: 2 })` — the same pattern as `FramePlayer.open` in `src/ui/tabs/cutter/players.svelte.ts:275`, but at native size. `frameAt` keeps only the latest pending request (as `FramePlayer.request` does) and clamps to `[0, duration − 1e-3]`. `frameStep` = `1 / track average frame rate` (fallback 1/30).

- [ ] **Step 1: Write the failing browser test** with `fixtures/media/clip-3s-320x240.mp4` and `broken.png`:

```ts
it("opens a video and returns native-size frames", ...)   // duration ≈ 3 (±0.1), width 320, height 240, frameAt(1.5) → 320×240 canvas
it("never reads the whole file", ...)                     // wrap the File so arrayBuffer/text/stream throw; open + frameAt(2) still succeed
it("rejects files without a decodable video track", ...)  // broken.png → FrameReadError; tone-4s.mp3 → FrameReadError kind "unsupported"
it("asks for the latest frame only while scrubbing", ...) // 20 rapid frameAt calls → all resolve; the last resolves with the frame for its time
```

- [ ] **Step 2: Run** `npm run test:gl -- tests/browser/video-frame.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** `video-frame.ts`.
- [ ] **Step 4: Run** — Expected: PASS on chromium, webkit, firefox.
- [ ] **Step 5: Commit** `feat: read single full-resolution video frames`

### Task 5: Settings keys, rules, History and Load Job plumbing

**Files:**
- Create: `src/engine/thumbnail/rules.ts`
- Modify: `src/storage/settings.ts` (new keys + defaults), `src/engine/history.ts` (`HistoryTool` adds `"thumbnail"`, `TOOL_LABELS.thumbnail = "YouTube Thumbnail Generator"`, `TOOL_ROUTES.thumbnail = "thumbnail"`, `reselectNames` treats `thumbnail` like `stems`)
- Test: `tests/thumbnail-rules.test.ts`, `tests/history-rules.test.ts` (extend)

**Interfaces:**
- Produces (settings.ts): keys and defaults
  - `"thumbs/title": string` `""` · `"thumbs/badge": string` `""` · `"thumbs/subtitle": string` `""` · `"thumbs/badge_colour": string` `"#E63B2E"` · `"thumbs/boost": boolean` `true` · `"thumbs/logo_mode": LogoMode` `"original"` · `"thumbs/template": "classic"` · `"thumbs/logo": StoredLogo | null` `null`
- Produces (rules.ts):
  - `type StoredLogo = { name: string; type: string; bytes: ArrayBuffer }`
  - `LOGO_REMEMBER_MAX = 5 * 1024 * 1024`, `BADGE_MAX = 24`
  - `thumbnailName(sourceName: string): string` → `safeFilename(stem) + " - Thumbnail.jpg"`
  - `rememberLogo(file: File, save: (logo: StoredLogo) => Promise<unknown>): Promise<"saved" | "too-big" | "failed">`
  - `type ThumbRecord = { tool: "thumbnail"; created: string; id: string; source: { name: string; size: number; lastModified: number }; output: unknown; template: "classic"; text: ThumbText; badgeColour: string; boost: boolean; logoMode: LogoMode; logo: StoredLogo | null; frame: { time: number } & Crop; outputs: unknown[] }`
  - `parseThumbRecord(record: Record<string, unknown>): Partial<Omit<ThumbRecord, "tool" | "created" | "id" | "outputs">>` (lenient: drops wrong-typed fields, `normaliseHex` on colour, `clampCrop` on frame, truncates badge to 24, ignores a logo over 5 MB)
  - `sameSource(a: {name,size,lastModified}, b: File): boolean`
  - `THUMB_MESSAGES` (the Task 6 table)

- [ ] **Step 1: Write failing tests**:

```ts
it("names the output after the source", ...)          // "Boat Party 2026.mp4" → "Boat Party 2026 - Thumbnail.jpg"; "a:b.mov" → "a-b - Thumbnail.jpg"
it("remembers logos up to 5 MB", ...)                 // 1 KB → "saved", save called with {name,type,bytes}; 5 MB + 1 → "too-big", save not called
it("reports when the browser refuses to store the logo", ...) // save rejects → "failed"
it("parses History records leniently", ...)           // bad colour → absent; zoom 9 → 3; badge of 30 chars → 24; logo 6 MB → absent; missing text → absent
it("matches a re-selected source by name, size and date", ...)
// history-rules.test.ts:
it("labels and reselects thumbnail jobs", ...)        // historyItemLabel(...) contains "YouTube Thumbnail Generator"; reselectNames → [source name]
```

- [ ] **Step 2: Run** `npx vitest run tests/thumbnail-rules.test.ts tests/history-rules.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** `rules.ts` and the settings/history changes. Spec 11 rows were added in Task 1; adjust them if names changed.
- [ ] **Step 4: Run** — Expected: PASS; `npm test`, lint, check.
- [ ] **Step 5: Commit** `feat: add thumbnail settings, rules and History tool`

### Task 6: The tab: source, framing, logo, text, style and live preview

**Files:**
- Create: `src/ui/tabs/thumbnail/state.svelte.ts`, `src/ui/tabs/thumbnail/ThumbnailGenerator.svelte`, `src/ui/tabs/thumbnail/ThumbCanvas.svelte`, `src/ui/tabs/thumbnail/FeedTile.svelte`
- Modify: `src/ui/routes.ts`, `src/ui/tools.ts`, `src/ui/App.svelte` (import, `{:else if current.path === "thumbnail"}`, add `"thumbnail"` to the `tool-route` list)
- Test: `e2e/thumbnail.spec.ts` (first half)

**Interfaces:**
- Consumes: everything from Tasks 2–5.
- Produces: `export const thumbnail: ThumbnailState` with `setSource(file: File | null)`, `seek(seconds: number)`, `step(frames: number)`, `setLogo(file: File | null)`, `crop: Crop`, `text: ThumbText`, `badgeColour`, `boost`, `logoMode`, `restore()`, `clear()`, `loadFromHistory(record)`, `exportThumbnail()` (Task 7), `running`, `progress`, `failure`, `results`, `savedTo`, `lastJobId`, `logoNote: string | null`, `folder: OutputFolder("mm-thumbs-export")`. Settings writes go through the app's existing setter (as other tabs do) for every `thumbs/*` key on change.

**Layout (ToolLayout):**
- Setup: **Source** (DropZone `Source video`, hint `Drop a video here`; when loaded: scrub `input[type=range]` 0…duration, `◀︎ frame` / `frame ▶︎` buttons, time `HH:MM:SS` via the existing `formatTimestamp`) · **Frame** (`ThumbCanvas`: the full-size render scaled to the column width; drag pans, wheel/slider zooms 100–300 %, a `Reset` button) · **Logo** (DropZone `Logo`, hint `Drop a logo (PNG with transparency works best)`; segmented `Original / White / Black`; `logoNote` under it) · **Text** (`Title` placeholder `Artist name`, `Badge` placeholder `LIVE DJ SET` maxlength 24, `Subtitle` placeholder `Event name 2026`; subtitle input refuses characters that would push it below 20 px, using `layoutThumbnail` with `canvasMeasure`) · **Style** (swatch buttons for `SWATCHES`, `input[type=color]`, checkbox `Boost colours`).
- Rail: **Preview** block with `FeedTile` (the same canvas bitmap drawn at 320×180 with a mock `1:01:03` label bottom-right) · **Export** block (`ExportFolder`) · `RailAction` label `Export Thumbnail` · `RailError` title `Thumbnail export failed` · `RailResults`.

**Messages (exact):**

| Where | Text |
|---|---|
| Source status | `✓ Video ready.` · `This file has no video this browser can read.` |
| Logo status | `✓ Logo ready.` · `This file is not an image this browser can read.` |
| Logo note | `This logo is too big to remember (max 5 MB). It works until you close the page.` · `Couldn't remember this logo in this browser.` |
| Requirements | `To enable Export Thumbnail: ` + [`choose a video`, `choose a writable export folder`] · `✓ Ready to export.` · `Exporting…` |
| Progress | `Reading frame…` · `Saving {name}…` · `Saved {name}` |
| Size warning | `The thumbnail is over YouTube's 2 MB limit even at the lowest quality.` |

- [ ] **Step 1: Write the failing e2e** (`e2e/thumbnail.spec.ts`, chromium/webkit/firefox):

```ts
test("the tool is on Home and in the tabs", ...)                    // Home card "YouTube Thumbnail Generator" → #/thumbnail, heading visible
test("loading a video shows the frame and scrubbing changes it", ...) // set clip-3s-320x240.mp4; source status "✓ Video ready."; canvas pixel hash changes after scrub to 2.5 s
test("text and colour update the preview", ...)                    // type title; pick yellow swatch; badge area pixel ≈ #FFD21F; badge text black
test("a non-video source and a non-image logo get clear messages", ...) // broken.png as source → "This file has no video this browser can read."; as logo → "This file is not an image this browser can read."
test("a11y: the tab has no axe violations", ...)                   // as e2e/a11y.spec.ts does for other tabs
```

- [ ] **Step 2: Run** `npx playwright test e2e/thumbnail.spec.ts --project=chromium` — Expected: FAIL.
- [ ] **Step 3: Implement** state, components and wiring. `state.svelte.ts` mirrors `src/ui/tabs/stems/state.svelte.ts` (module-level class, `restore()` once settings load, `setSource` with a token to drop stale loads). Re-render the preview on any change with `requestAnimationFrame` coalescing; call `loadThumbFonts()` before the first render. `restore()` reads `thumbs/*` and rebuilds the logo from `thumbs/logo` bytes.
- [ ] **Step 4: Run** the e2e on all three projects — Expected: PASS. Lint, check, `npm test`.
- [ ] **Step 5: Commit** `feat: add the YouTube Thumbnail Generator tab`

### Task 7: Export, remembering, History and Load Job

**Files:**
- Modify: `src/ui/tabs/thumbnail/state.svelte.ts` (`exportThumbnail`, `loadFromHistory`), `src/ui/load-job.ts` (`thumbnail` branch), `CHANGELOG.md` (`[Unreleased]` → Added), `package.json` (patch bump 0.1.31 → 0.1.32 at merge, per CLAUDE.md)
- Test: `e2e/thumbnail.spec.ts` (second half)

**Interfaces:**
- Consumes: `encodeUnderLimit`, `thumbnailName`, `rememberLogo`, `parseThumbRecord`, `sameSource`, `addHistory`/`historyId`/`localTimestamp` (`src/storage/history.ts`), `deliverStaged` (`src/io/deliver.ts`), `DirectorySink`/`createStagingSink` (`src/io/sink.ts`), `jobResults`/`savedToLabel`, `historyOutputs`, `notifyFinished("Thumbnail", 1)`.
- Behaviour: export renders on a fresh 1280×720 canvas with the frame from `FrameReader.frameAt(current time)` (never the preview bitmap), encodes with `encodeUnderLimit(q => canvas.convertToBlob({ type: "image/jpeg", quality: q }))` (`toBlob` fallback), writes through the folder sink (Tier 1) or staging + `deliverStaged` (Tier 2), adds the `ThumbRecord`, shows Results. `fits: false` → export anyway and show the size warning. Logo changes call `rememberLogo(file, (l) => saveSetting("thumbs/logo", l))` and set `logoNote`.

- [ ] **Step 1: Write the failing e2e tests**:

```ts
test("exports a 1280×720 JPG under 2 MB named after the source", ...) // chromium with mockFolderPicker: opfsNames → ["clip-3s-320x240 - Thumbnail.jpg"]; decode in page → 1280×720; size ≤ 2 MB; bytes start FF D8
test("downloads the thumbnail where folders aren't available", ...)   // webkit/firefox: page.waitForEvent("download") → suggestedFilename as above
test("remembers logo, text and colour after a reload", ...)            // set logo visual-320x240.png, texts, pink; reload → fields and swatch restored; logo status "✓ Logo ready."
test("Load Job restores the setup and, for the same video, the frame", ...) // export at 2.0 s zoom 150 %; clear; History → Load Job; re-select same file → time 2.0, zoom 150 %, texts back
test("the exported image matches the preview", ...)                    // draw the exported JPEG and the preview canvas at 320×180; mean abs diff < 6 per channel
```

- [ ] **Step 2: Run** `npx playwright test e2e/thumbnail.spec.ts` — Expected: the new tests FAIL.
- [ ] **Step 3: Implement** export, remembering and Load Job.
- [ ] **Step 4: Run** the full suites: `npm run lint && npm run check && npm test && npm run test:gl && npm run test:e2e` — Expected: all PASS.
- [ ] **Step 5: Manual check** with a real long MP4 (the user's 9 GB set is the reference case): open is instant, scrubbing to 45:00 shows the frame within ~1 s, export works. Note results in spec 16 Testing.
- [ ] **Step 6: Commit** `feat: export thumbnails with History and remembered setup`

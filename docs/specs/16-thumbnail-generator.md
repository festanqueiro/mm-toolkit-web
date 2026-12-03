# 16 — YouTube Thumbnail Generator

A web-only tool (not in the desktop app, requested 2026-12-03): turn a frame of a video, a logo and a few lines of text into a **1280×720 YouTube thumbnail**, fully on the device. Subtitle: *"Turn a frame of your video into a YouTube thumbnail with your logo and text. Everything runs on this device."*

It is a **generic** tool: every user brings their own logo, wording and colours. Nothing in the app (defaults, placeholders, fixtures) carries anyone's branding. Design record: [`../superpowers/specs/2026-12-03-youtube-thumbnail-generator-design.md`](../superpowers/specs/2026-12-03-youtube-thumbnail-generator-design.md).

## Templates

Templates are data (`engine/thumbnail/template.ts`). One ships: **Classic**. All measurements at 1280×720.

| Layer (bottom → top) | Rule |
|---|---|
| Photo | The framed source covering the whole frame (cover crop, see Framing). **Boost colours** (default on): saturation ×1.25, then sigmoidal contrast 3 at 50 % (ImageMagick `-sigmoidal-contrast 3x50%`). |
| Bottom shade | Vertical gradient, transparent at y = 330 → black at y = 720. |
| Left shade | Black with alpha `0.55 × (1 − x/1280) × max(0, (y/720 − 0.35) × 1.6)`. |
| Logo | Transparent padding is trimmed on load (pixels with alpha < 8). Top-left at (40, 36), height 58 px, width from the aspect ratio, capped at 512 px (height then shrinks to keep the ratio). Drop shadow black 70 %, blur 6 px. Colour mode **Original / White / Black** (recolours RGB, keeps alpha). |
| Title | **Anton**, uppercase, white, x = 42, baseline 598, 148 px, with a black copy offset (+6, +6) behind it. |
| Badge | **Jost** 700, 30 px, uppercase. Box = the text's **ink bounds + 14 px on every side**, top-left (44, 622). Text black when the fill's relative luminance is above 0.25, else white (keeps white on red, black on yellow, pink, orange, green, cyan and white). |
| Subtitle | **Jost** 400, 30 px, uppercase, white; starts 18 px right of the badge (at x = 44 with no badge), vertically centred on the badge row. |

**Corner rule:** no text or logo box may enter **x ≥ 1080, y ≥ 640** (YouTube's video-length label). The shades are exempt.

**Fitting:**
- Title: one line, shrinking in 2 px steps from 148 down to 96 px until its right edge is ≤ 1060. If it still doesn't fit, it wraps at the space nearest the middle into two lines and the same search runs on the wider line; line 2's baseline stays at 598, line 1 sits `size × 0.95` above it. Never cut off.
- Badge: input limited to **24** characters.
- Subtitle: shrinks from 30 down to 20 px so it ends by x = 1060; the input refuses characters that would need less than 20 px. Text that still doesn't fit (it bypassed the input, e.g. an old History record) is shortened with a visible `…`, never drawn into the corner.
- An empty field removes its layer; no logo removes the logo layer.

**Badge colour:** any colour (`#RRGGBB`), with swatches `#E63B2E` (default), `#FFD21F`, `#FF6B1A`, `#FF4FA3`, `#26FD75`, `#2ED8FF`, `#FFFFFF`.

## Framing

- The source is read with Mediabunny (`io/video-frame.ts`): one frame at a time at its **native size**, from file slices, so multi-GB files open instantly and are never read whole.
- **Zoom** 100–300 % and **pan** (drag), clamped so the photo always covers the frame. Default: centred, 100 %. Non-16:9 sources (vertical video) use the same cover crop.
- The exported frame is decoded fresh at the chosen time, never copied from the preview.

## Layout

ToolLayout (setup + rail):

- **Source**: drop zone `Source video` (hint `Drop a video here`), scrub bar, previous/next frame buttons, current time.
- **Frame**: the live render at column width; drag to pan, zoom slider, `Reset`.
- **Logo**: drop zone `Logo` (hint `Drop a logo (PNG with transparency works best)`), colour mode `Original / White / Black`, note line.
- **Text**: `Title` (placeholder `Artist name`), `Badge` (placeholder `LIVE DJ SET`), `Subtitle` (placeholder `Event name 2026`).
- **Style**: swatches, colour picker, checkbox `Boost colours`.
- Rail: **Preview** (the render at YouTube feed size, 320×180, with a mock `1:01:03` label bottom-right) · **Export** (export folder) · action **Export Thumbnail** · errors (`Thumbnail export failed`) · Results.

## Messages

| Where | Text |
|---|---|
| Source status | `✓ Video ready.` · `This file has no video this browser can read.` |
| Logo status | `✓ Logo ready.` · `This file is not an image this browser can read.` |
| Logo note | `This logo is too big to remember (max 5 MB). It works until you close the page.` · `Couldn't remember this logo in this browser.` |
| Requirements | `To enable Export Thumbnail: ` + [`choose a video`, `choose a writable export folder`] · `✓ Ready to export.` · `Exporting…` |
| Progress | `Reading frame…` · `Saving {name}…` · `Saved {name}` |
| Size warning | `The thumbnail is over YouTube's 2 MB limit even at the lowest quality.` |

## Output

- **`{source stem} - Thumbnail.jpg`** (`safeFilename`), conflict policy from Settings, through the export folder (Tier 1) or Downloads (Tier 2).
- 1280×720 JPEG. Quality ladder `0.92, 0.85, 0.78, 0.7, 0.6, 0.5`: the first that is ≤ 2 MB (2 × 1024 × 1024 bytes). If none is, the last is exported with the size warning.
- History record:

```json
{ "tool": "thumbnail", "created": "…", "id": "…",
  "source": { "name", "size", "lastModified" }, "output": "<folder ref or {name: 'Downloads'}>",
  "template": "classic", "text": { "title", "badge", "subtitle" }, "badgeColour": "#E63B2E",
  "boost": true, "logoMode": "original", "logo": { "name", "type", "bytes" } | null,
  "frame": { "time", "zoom", "panX", "panY" }, "outputs": [...] }
```

- **Load Job** restores template, texts, colour, boost, logo mode and the logo (≤ 5 MB), and asks to re-select the video. When the re-selected file matches the recorded name + size + lastModified, the frame time, zoom and pan are restored; otherwise the time is kept if it lies within the new video and the crop resets.

## Persistence

The tool remembers its setup between visits (settings store, spec 11): `thumbs/title`, `thumbs/badge`, `thumbs/subtitle`, `thumbs/badge_colour`, `thumbs/boost`, `thumbs/logo_mode`, `thumbs/template`, and **`thumbs/logo`** = `{ name, type, bytes }` (the image itself, up to 5 MB, so it comes back in every browser; a FileRef alone can't reopen a file outside Chromium). The video and frame are not remembered.

## Fonts

Anton and Jost (SIL Open Font License 1.1), self-hosted in `assets/fonts/` with their licences (from `google/fonts` at commit `a3ce071dcb9e6fee84b92523b8064a9eee8742ad`), loaded with `FontFace` before the first draw. No remote fonts; the CSP is unchanged.

## Testing

- Unit (Node): layout (badge padding, subtitle placement and fitting, title fit/wrap, corner rule, empty scene, logo cap, contrast pick, hex parsing, cover crop and clamping), pixels (boost, recolour), JPEG ladder, rules (naming, logo remembering, lenient record parsing, source identity).
- Browser (Vitest, three engines): the renderer (fonts loaded, badge colour and padding measured in pixels, corner stays clear, empty scene) and the frame reader (native size, never reads the whole file, rejects non-video, latest-frame-only scrubbing).
- e2e: the tab end to end, export (folder and download), remembered setup after reload, Load Job, exported image vs. preview.
- Manual check (2026-12-03, Chromium, production build) with a real 9 GB, 61-minute 1080p H.264 recording: open 0.2–0.3 s, jump to 6:30 in 0.13 s and to 45:00 in 0.08 s, export 0.25–0.27 s → 1280×720 JPG of ~170 KB. It caught a 4000×4000 logo whose transparent padding made the wordmark tiny, hence the trim.

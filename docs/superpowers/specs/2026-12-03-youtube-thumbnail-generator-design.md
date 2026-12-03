# YouTube Thumbnail Generator

Date: 2026-12-03 · Status: design, awaiting approval (builder check done)

## Intent

**Where this came from (the user):** thumbnails for DJ-set videos (first case: a 61-minute, 9 GB 1080p recording of a boat party) were made by hand: pick a frame, crop out a watermark burned into the footage, add the label's logo, a big artist name, a small coloured badge ("LIVE DJ SET") and an event line. The user liked the result and wants it as a tool in MM Toolkit Web.

**Who it's for (the user):** a **generic tool for everyone**: labels, promoters, collectives, artists, each with **their own logo, wording and colours**. AMEN (the first user) is one of many; nothing AMEN-specific is built in.

**Outcome:** choose a video, scrub to a good moment, frame it, drop in your logo, type the artist name and a line or two, pick a colour, and export a YouTube-ready thumbnail. Like every other tool here, **everything happens on the device; nothing is uploaded.**

**Name (the user):** "YouTube Thumbnail Generator".

## Goals

1. Pick a source **video** (any format the app already decodes, MP4 first) and choose the frame by scrubbing it, including very large files (multi-GB) without loading the file into memory.
2. **Frame the shot**: zoom and drag so the 16:9 thumbnail shows the right part. This is needed to crop out burned-in watermarks and to place the subject.
3. Add the user's **logo** (uploaded image; transparent PNG is typical).
4. Edit the **text**: title (artist name), badge (e.g. `LIVE DJ SET`), subtitle (e.g. event name and year).
5. Pick the **badge colour**: free choice plus a row of quick swatches.
6. A **live preview** that is exactly what gets exported.
7. Export a **1280×720 JPG** within YouTube's limit, through the app's existing export folder / download flow.
8. Ship one template, **Classic** (below). Templates are **data**, so more (the user has shown GIMIC-, Kiosk Radio- and HÖR-style references) can be added later without reworking the tool.

## Non-goals (v1)

- More than one template. (The template model must allow more; only Classic ships.)
- Free-form layout editing: dragging text blocks around, adding layers, arbitrary shapes.
- Custom font upload. (Likely v2; the font slots in the template model should make it easy.)
- Batch thumbnails for many videos at once.
- Any AI (auto-picking the "best" frame, background removal).
- Other aspect ratios (Shorts, Instagram covers).

## Anti-goals (failure even if it "works")

- **Anything leaves the device.** No upload, no server rendering, no remote fonts. Static hosting only (spec 01).
- **Built-in branding.** No AMEN logo, name, colour or wording as a default or a demo.
- **Preview ≠ export.** If the exported file differs from what the preview showed (font, position, crop, colour), the tool has failed.
- **Text silently cut off or running into the corner** where YouTube draws the video length.
- **Freezing the page** on a 9 GB file.

## Constraints

- Follow the repo: specs-first, `CLAUDE.md` architecture rules, Svelte 5, the shared `ToolLayout` (setup column + output rail, spec `2026-10-02-tool-layout-redesign`), theme tokens (no hardcoded UI colours; template colours are content, not UI), Conventional Commits, patch bump on merge.
- This is a **web-only tool with no desktop counterpart**, like the Stem Splitter. Its spec says so plainly; there is no parity oracle.
- **Fonts are self-hosted** and open-licensed (OFL), shipped with the app; the CSP has no remote font source and must not get one. Credit them where the app lists third-party licences.
- Fonts must be **loaded before drawing** (preview and export), or the first render falls back to a system font.
- Video frames are read through **Mediabunny** (already a dependency), which reads `File` slices on demand, so file size doesn't matter. Decoding stays off the main thread where the existing players already do it.

## Decided with the user

- It lives in **mm-toolkit-web** as a new tool, named **YouTube Thumbnail Generator**.
- It is **generic**: the user's logo, text and colours, nothing built in.
- The first template is the one the user picked from the hand-made round ("D", the **Classic** layout below).
- The user's preferred badge colour in that round was **red `#E63B2E` with white text**; the badge must have **equal padding on all sides**, measured on the text itself (this was an explicit correction).
- Fonts: free look-alikes of the hand-made version (Impact and Futura can't be shipped): **Anton** for the title, **Jost** for the badge and subtitle. The user accepted "very close, not identical".

## The Classic template

All measurements at the 1280×720 output. The hand-made reference files are in the user's `image-generation/thumbnails` folder (`pizza-hotline-thumb-D-crowd_red.jpg`, `pizza-hotline-thumb-A-solo_*.jpg`).

| Layer (bottom → top) | Spec |
|---|---|
| Photo | The framed source, covering 1280×720. Optional **colour boost** (on by default): saturation ×1.25, gentle S-curve contrast. |
| Bottom shade | Vertical gradient: transparent at y = 330, black at y = 720. |
| Left shade | Black, alpha `0.55 × (1 − x/1280) × max(0, y/720 − 0.35) × 1.6`, so the bottom-left (where the text sits) is darkest and the right side stays bright. |
| Logo | Top-left at (40, 36), height 58 px (width from the logo's aspect ratio, capped so very wide logos don't run past ~40 % of the width), soft drop shadow (black ~70 %, blur ~6 px). |
| Title | Anton, uppercase, white, left at x = 42, baseline y = 598, 148 px; a black copy offset (+6, +6) behind it as a hard shadow. |
| Badge | Jost Bold 30 px. The box is the text's **ink bounds plus 14 px on every side**, top-left at (44, 622). Fill = badge colour; text colour automatic (below). |
| Subtitle | Jost Regular 30 px, white, starting 18 px right of the badge, vertically centred on the badge. Uppercase. |

**Corner rule:** no **text or logo** may enter the bottom-right **200×80 px** (x ≥ 1080, y ≥ 640: YouTube's video-length label). The shades are exempt (they are meant to run under it). The title and subtitle maximum widths respect it.

## Behaviour

**Source.** A drop zone for the source video. Once loaded, a player with a scrub bar and frame-step buttons. The thumbnail uses the frame under the playhead. The exported frame is read at full resolution at that time (not a screen grab of the player).

**Framing.** In a large preview of the composited thumbnail, the user drags to pan and uses a zoom slider (100 %–300 %). The photo always covers the whole 16:9 frame (no empty edges); panning is clamped. Default: centred cover crop. A source that isn't 16:9 (e.g. vertical phone video) gets the same cover crop.

**Logo.** A drop zone for an image. No logo → the logo layer is skipped.

**Text.** Three fields: **Title**, **Badge**, **Subtitle**. Each can be empty, and its layer then disappears (an empty badge removes the box; the subtitle then starts where the badge would have).

**Badge colour.** A colour picker plus swatches: red `#E63B2E` (default), yellow `#FFD21F`, orange `#FF6B1A`, pink `#FF4FA3`, green `#26FD75`, cyan `#2ED8FF`, white `#FFFFFF`. Badge text is black or white, whichever has more contrast with the fill.

**Preview.** The large, interactive preview in the setup column is the exact render. The output rail additionally shows it **small, the size of a YouTube feed tile, with a mock duration label in the bottom-right**, so the user can judge readability at real size and see the corner rule.

**Export.** 1280×720 JPG. Start at quality 0.92 and step down until the file is ≤ 2 MB (YouTube's limit). Name `{source name} - Thumbnail.jpg`, through the existing export folder / download / conflict-policy flow (spec 10). A History record so Load Job can restore the settings (the source must be re-selected, as in other tools).

## Calls I made (not discussed; the user should check these)

1. **Remember the last setup.** The user didn't answer "what shouldn't you have to set up again next week?". My call: the tool remembers the **logo, the three texts, the badge colour, the colour-boost toggle and the template** between visits (settings store, `thumbs/*` keys; the logo's bytes per call 7). The video and the frame are not remembered. Rationale: the next video in a series usually differs only in artist name and frame.
2. **Long titles.** Artist names vary in length ("Tender Pressure w/ Alberta Balsam"). The title **shrinks to fit** its maximum width, down to a floor of ~96 px; past that it **wraps onto two lines** (both lines move up so the badge row stays put). It is never cut off.
3. **Default text.** Fields start empty with placeholders (`Artist name`, `LIVE DJ SET`, `Event name 2026`), not filled with AMEN's text.
4. **Logo colour option.** Logos come dark or light: an option **Original / White / Black** (recolours the logo's opaque pixels, keeping its alpha). Default Original.
5. **JPG only**, 1280×720 only.
6. **Video only** in v1. Still pictures as a source are out of scope (cheap to add later).
7. **The logo really comes back.** A FileRef alone only reopens the file on Chromium with a saved handle; elsewhere it would show "Re-select", which defeats call 1. So the remembered logo's **bytes are stored in IndexedDB** (one image, max 5 MB; a bigger file still works for the session but isn't remembered, with a quiet note saying so). This adds a key to spec 11 (`thumbs/logo`: `{name, type, bytes}`).
8. **Badge and subtitle fitting.** The badge input is limited to 24 characters (it fits at 30 px). The subtitle **shrinks to fit** the space from its start to x = 1060, down to a floor of 20 px, staying vertically centred on the badge; the input is capped so it can't go past the floor. Nothing is ever cut off.
9. **Load Job restores everything**: texts, colour, boost, logo colour mode, template, and the logo (bytes in the record, same 5 MB cap). The frame time, zoom and pan are restored too when the re-selected video matches the recorded name + size + lastModified (spec 11's identity rule); otherwise the video starts at a centred crop at the recorded time if it's within the new video's length.

## Left to the builder

- Component structure, file layout, and whether rendering runs on the main thread (a single 1280×720 canvas draw is cheap) or in a worker; the hard requirement is **one shared render function** used by both preview and export, living in the engine layer (pure TS against a 2D canvas context).
- Reusing the Media Cutter's players (native `<video>` with the `FramePlayer` fallback) or a dedicated frame reader on Mediabunny's `CanvasSink`.
- The template data format, as long as Classic is expressed as data and a second template could be added without touching the render loop for Classic.
- Exact UI controls (slider vs. buttons for frame step, picker component), within the shared layout and theme.
- Tests: unit tests for the layout maths (badge box = ink + padding, title fitting/wrapping, corner rule, contrast pick, crop clamping, JPG size step-down); e2e with the existing media fixtures (load a video and a logo, export, check 1280×720 and ≤ 2 MB); a reference render compared against a stored image with tolerance.
- Docs in the same PR: new `docs/specs/16-thumbnail-generator.md`, the specs index, the roadmap's web-only section, Home card, route and About/licences for the fonts.

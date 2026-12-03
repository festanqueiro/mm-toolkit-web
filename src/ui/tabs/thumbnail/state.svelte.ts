/**
 * YouTube Thumbnail Generator tab state (spec 16). Module-level so it survives switching tabs.
 * Rules live in `engine/thumbnail/`; frames come from `io/video-frame.ts`. A single frame decode
 * and one 1280×720 draw are cheap enough for the main thread.
 */
import { canvasMeasure, renderThumbnail, type Drawable, type ThumbScene } from "../../../engine/thumbnail/render";
import { layoutThumbnail, normaliseHex, type Crop, type ThumbText } from "../../../engine/thumbnail/layout";
import type { LogoMode } from "../../../engine/thumbnail/pixels";
import { BADGE_MAX, rememberLogo, THUMB_MESSAGES, type StoredLogo } from "../../../engine/thumbnail/rules";
import { DEFAULT_BADGE_COLOUR, TEMPLATES, THUMB_H, THUMB_W, type ThumbTemplate } from "../../../engine/thumbnail/template";
import { FrameReader } from "../../../io/video-frame";
import { saveSetting } from "../../../storage/settings";
import type { AvailableOutput } from "../../../io/history-outputs";
import { OutputFolder } from "../../output-folder.svelte";
import { app, updateSetting } from "../../state.svelte";
import { loadThumbFonts } from "./fonts";

type Status = { ok: boolean; message: string };
export type ThumbSource = { file: File; ok: boolean; message: string; checking: boolean };
export type ThumbLogo = { name: string; image: Drawable };

/** Decode any image the browser can show (PNG, JPEG, WebP, SVG, …) into a canvas. */
export async function decodeLogo(blob: Blob): Promise<Drawable> {
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const width = img.naturalWidth || 512;
    const height = img.naturalHeight || 512;
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    canvas.getContext("2d")!.drawImage(img, 0, 0, width, height);
    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Shown until a video is chosen, so the text and style can be designed first. */
function blankFrame(): Drawable {
  const canvas = document.createElement("canvas");
  canvas.width = THUMB_W;
  canvas.height = THUMB_H;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#3a3a40";
  ctx.fillRect(0, 0, THUMB_W, THUMB_H);
  return canvas;
}

const TEXT_KEYS = { title: "thumbs/title", badge: "thumbs/badge", subtitle: "thumbs/subtitle" } as const;

class ThumbnailState {
  source = $state.raw<ThumbSource | null>(null);
  duration = $state(0);
  time = $state(0);
  frameStep = $state(1 / 30);
  frame = $state.raw<Drawable | null>(null);
  crop = $state<Crop>({ zoom: 1, panX: 0, panY: 0 });

  logo = $state.raw<ThumbLogo | null>(null);
  logoStatus = $state.raw<Status | null>(null);
  logoNote = $state<string | null>(null);

  text = $state<ThumbText>({ title: "", badge: "", subtitle: "" });
  badgeColour = $state(DEFAULT_BADGE_COLOUR);
  boost = $state(true);
  logoMode = $state<LogoMode>("original");
  template = $state<ThumbTemplate["id"]>("classic");

  readonly folder = new OutputFolder("mm-thumbs-export");
  /** Named by Load Job; the user picks it again. */
  pendingSource = $state<string | null>(null);
  fontsReady = $state(false);

  running = $state(false);
  progress = $state<{ percent: number; status: string } | null>(null);
  lastJobId = $state<string | null>(null);
  warnings = $state<string[]>([]);
  failure = $state<{ message: string; details: string } | null>(null);
  results = $state.raw<AvailableOutput[]>([]);
  savedTo = $state("");

  protected reader: FrameReader | null = null;
  private token = 0;
  private seekToken = 0;
  private restored = false;
  private blank: Drawable | null = null;
  /** The live preview canvas and a counter bumped after each draw (the rail's feed tile follows it). */
  previewCanvas: HTMLCanvasElement | null = null;
  previewTick = $state(0);

  /** The scene to draw now (a blank frame until a video is loaded). */
  get scene(): ThumbScene {
    this.blank ??= blankFrame();
    return {
      template: TEMPLATES[this.template],
      frame: this.frame ?? this.blank,
      crop: $state.snapshot(this.crop),
      boost: this.boost,
      logo: this.logo?.image ?? null,
      logoMode: this.logoMode,
      text: $state.snapshot(this.text),
      badgeColour: this.badgeColour,
    };
  }

  render(ctx: CanvasRenderingContext2D) {
    return renderThumbnail(ctx, this.scene);
  }

  async setSource(file: File | null, at = 0): Promise<void> {
    const token = ++this.token;
    this.reader?.dispose();
    this.reader = null;
    this.frame = null;
    this.duration = 0;
    this.time = 0;
    if (!file) {
      this.source = null;
      return;
    }
    this.pendingSource = null;
    this.source = { file, ok: false, message: "", checking: true };
    try {
      const reader = await FrameReader.open(file);
      if (token !== this.token) return reader.dispose();
      this.reader = reader;
      this.duration = reader.duration;
      this.frameStep = reader.frameStep;
      this.source = { file, ok: true, message: THUMB_MESSAGES.sourceReady, checking: false };
      await this.seek(at <= reader.duration ? at : 0);
    } catch {
      if (token === this.token) this.source = { file, ok: false, message: THUMB_MESSAGES.sourceBad, checking: false };
    }
  }

  async seek(seconds: number): Promise<void> {
    const reader = this.reader;
    if (!reader) return;
    const t = Math.min(Math.max(0, seconds), reader.duration);
    this.time = t;
    const token = ++this.seekToken;
    try {
      const frame = await reader.frameAt(t);
      if (token === this.seekToken && reader === this.reader) this.frame = frame;
    } catch {
      // A frame that fails to decode keeps the previous one on screen.
    }
  }

  step(frames: number): Promise<void> {
    return this.seek(this.time + frames * this.frameStep);
  }

  /** The frame to export: decoded fresh at the current time (never the preview's copy). */
  async exportFrame(): Promise<Drawable> {
    if (!this.reader) throw new Error("Choose a video first.");
    return this.reader.frameAt(this.time);
  }

  setCrop(crop: Crop): void {
    this.crop = crop;
  }

  async setLogo(file: File | null): Promise<void> {
    this.logoNote = null;
    if (!file) {
      this.logo = null;
      this.logoStatus = null;
      await updateSetting("thumbs/logo", null);
      return;
    }
    try {
      const image = await decodeLogo(file);
      this.logo = { name: file.name, image };
      this.logoStatus = { ok: true, message: THUMB_MESSAGES.logoReady };
    } catch {
      this.logo = null;
      this.logoStatus = { ok: false, message: THUMB_MESSAGES.logoBad };
      return;
    }
    const remembered = await rememberLogo(file, async (logo: StoredLogo) => {
      await saveSetting("thumbs/logo", logo);
      app.settings["thumbs/logo"] = logo;
    });
    this.logoNote = remembered === "too-big" ? THUMB_MESSAGES.logoTooBig : remembered === "failed" ? THUMB_MESSAGES.logoNotStored : null;
  }

  /**
   * Update a text field. The badge is capped at 24 characters; a subtitle that would need
   * less than the 20 px floor (it would be shortened with "…") is refused. Returns the value kept.
   */
  setText(key: keyof ThumbText, value: string): string {
    let next = key === "badge" ? value.slice(0, BADGE_MAX) : value;
    if (key === "subtitle" && this.fontsReady && this.subtitleTooLong(next)) next = this.text.subtitle;
    this.text[key] = next;
    void updateSetting(TEXT_KEYS[key], next);
    return next;
  }

  private measureCtx: CanvasRenderingContext2D | null = null;
  private subtitleTooLong(subtitle: string): boolean {
    this.measureCtx ??= document.createElement("canvas").getContext("2d");
    if (!this.measureCtx) return false;
    const layout = layoutThumbnail(TEMPLATES[this.template], { ...$state.snapshot(this.text), subtitle }, null, canvasMeasure(this.measureCtx));
    return !!layout.subtitle && layout.subtitle.text.endsWith("…") && !subtitle.trim().endsWith("…");
  }

  setBadgeColour(value: string): void {
    const hex = normaliseHex(value);
    if (!hex) return;
    this.badgeColour = hex;
    void updateSetting("thumbs/badge_colour", hex);
  }

  setBoost(on: boolean): void {
    this.boost = on;
    void updateSetting("thumbs/boost", on);
  }

  setLogoMode(mode: LogoMode): void {
    this.logoMode = mode;
    void updateSetting("thumbs/logo_mode", mode);
  }

  /** Remembered setup (spec 16 "Persistence"), once settings have loaded. */
  restore(): void {
    if (this.restored || !app.settingsLoaded) return;
    this.restored = true;
    const s = app.settings;
    this.text = { title: s["thumbs/title"], badge: s["thumbs/badge"].slice(0, BADGE_MAX), subtitle: s["thumbs/subtitle"] };
    this.badgeColour = normaliseHex(s["thumbs/badge_colour"]) ?? DEFAULT_BADGE_COLOUR;
    this.boost = s["thumbs/boost"];
    this.logoMode = s["thumbs/logo_mode"];
    this.template = s["thumbs/template"] in TEMPLATES ? s["thumbs/template"] : "classic";
    void this.folder.set(s["general/default_output"]);
    void this.restoreLogo(s["thumbs/logo"]);
    void loadThumbFonts().then(
      () => (this.fontsReady = true),
      () => (this.fontsReady = true),
    );
  }

  protected async restoreLogo(stored: StoredLogo | null): Promise<void> {
    if (!stored) return;
    try {
      this.logo = { name: stored.name, image: await decodeLogo(new Blob([stored.bytes], { type: stored.type })) };
      this.logoStatus = { ok: true, message: THUMB_MESSAGES.logoReady };
    } catch {
      this.logo = null;
    }
  }

  /** Clear: the video, its frame and the last result. The remembered setup stays. */
  clear(): void {
    if (this.running) return;
    this.progress = null;
    this.warnings = [];
    this.results = [];
    this.failure = null;
    this.pendingSource = null;
    this.crop = { zoom: 1, panX: 0, panY: 0 };
    void this.setSource(null);
  }

  /** Implemented with History in the next step (spec 16 "Output"). */
  async exportThumbnail(): Promise<void> {}
}

export const thumbnail = new ThumbnailState();

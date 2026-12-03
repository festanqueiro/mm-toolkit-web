/**
 * YouTube Thumbnail Generator tab state (spec 16). Module-level so it survives switching tabs.
 * Rules live in `engine/thumbnail/`; frames come from `io/video-frame.ts`. A single frame decode
 * and one 1280×720 draw are cheap enough for the main thread.
 */
import { canvasMeasure, renderThumbnail, type Drawable, type ThumbScene } from "../../../engine/thumbnail/render";
import { layoutThumbnail, normaliseHex, type Crop, type ThumbText } from "../../../engine/thumbnail/layout";
import { opaqueBounds, type LogoMode } from "../../../engine/thumbnail/pixels";
import { encodeUnderLimit } from "../../../engine/thumbnail/encode";
import { BADGE_MAX, parseThumbRecord, rememberLogo, sameSource, THUMB_MESSAGES, thumbnailName, type SourceIdentity, type StoredLogo, type ThumbRecord } from "../../../engine/thumbnail/rules";
import { DEFAULT_BADGE_COLOUR, TEMPLATES, THUMB_H, THUMB_W, type ThumbTemplate } from "../../../engine/thumbnail/template";
import { FrameReader } from "../../../io/video-frame";
import { saveSetting } from "../../../storage/settings";
import { deliverStaged } from "../../../io/deliver";
import type { FileRef } from "../../../io/file-ref";
import { isFolderRef, type AvailableOutput } from "../../../io/history-outputs";
import { prepareStaging } from "../../../io/retention";
import { createStagingSink, DirectorySink, MemorySink, type OutputRef, type OutputSink } from "../../../io/sink";
import { addHistory, historyId, localTimestamp } from "../../../storage/history";
import { jobRecorded } from "../../history.svelte";
import { historyOutputs, notifyFinished } from "../../job-runner";
import { jobResults, savedToLabel } from "../../job-results";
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
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    ctx.drawImage(img, 0, 0, width, height);
    // Trim transparent padding so the visible logo gets the template's size.
    const box = opaqueBounds(ctx.getImageData(0, 0, width, height).data, width, height);
    if (!box || (box.w === width && box.h === height)) return canvas;
    const trimmed = document.createElement("canvas");
    trimmed.width = box.w;
    trimmed.height = box.h;
    trimmed.getContext("2d")!.drawImage(canvas, box.x, box.y, box.w, box.h, 0, 0, box.w, box.h);
    return trimmed;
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
  /** The stored copy of the logo in use, when it was remembered; plain data so History can store it. */
  private logoRemembered: StoredLogo | null = null;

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
    let start = at;
    const restoring = this.pendingFrame;
    this.pendingFrame = null;
    if (restoring) {
      start = restoring.time;
      if (sameSource(restoring.source, file)) this.crop = restoring.crop;
    }
    this.source = { file, ok: false, message: "", checking: true };
    try {
      const reader = await FrameReader.open(file);
      if (token !== this.token) return reader.dispose();
      this.reader = reader;
      this.duration = reader.duration;
      this.frameStep = reader.frameStep;
      this.source = { file, ok: true, message: THUMB_MESSAGES.sourceReady, checking: false };
      await this.seek(start <= reader.duration ? start : 0);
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
    this.logoRemembered = null;
    if (!file) {
      this.logo = null;
      this.logoStatus = null;
      await updateSetting("thumbs/logo", null);
      return;
    }
    this.logoToken++;
    try {
      const image = await decodeLogo(file);
      this.logo = { name: file.name, image };
      this.logoStatus = { ok: true, message: THUMB_MESSAGES.logoReady };
    } catch {
      this.logo = null;
      this.logoStatus = { ok: false, message: THUMB_MESSAGES.logoBad };
      await updateSetting("thumbs/logo", null);
      return;
    }
    let saved: StoredLogo | null = null;
    const remembered = await rememberLogo(file, async (logo: StoredLogo) => {
      await saveSetting("thumbs/logo", logo);
      app.settings["thumbs/logo"] = logo;
      saved = logo;
    });
    this.logoRemembered = saved;
    // A logo that can't be remembered must not let the previous one come back after a reload.
    if (remembered !== "saved") await updateSetting("thumbs/logo", null);
    this.logoNote = remembered === "too-big" ? THUMB_MESSAGES.logoTooBig : remembered === "failed" ? THUMB_MESSAGES.logoNotStored : null;
  }

  /**
   * Update a text field. The badge is capped at 24 characters; a title or subtitle that can't fit
   * even at its floor size (it would be shortened with "…") is refused. Returns the value kept.
   */
  setText(key: keyof ThumbText, value: string): string {
    let next = key === "badge" ? value.slice(0, BADGE_MAX) : value;
    if (key !== "badge" && this.fontsReady && this.tooLong(key, next)) next = this.text[key];
    this.text[key] = next;
    void updateSetting(TEXT_KEYS[key], next);
    return next;
  }

  private measureCtx: CanvasRenderingContext2D | null = null;
  private tooLong(key: "title" | "subtitle", value: string): boolean {
    this.measureCtx ??= document.createElement("canvas").getContext("2d");
    if (!this.measureCtx) return false;
    const layout = layoutThumbnail(TEMPLATES[this.template], { ...$state.snapshot(this.text), [key]: value }, null, canvasMeasure(this.measureCtx));
    const drawn = key === "title" ? (layout.title?.lines ?? []) : layout.subtitle ? [layout.subtitle.text] : [];
    return drawn.some((line) => line.endsWith("…")) && !value.trim().endsWith("…");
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

  private logoToken = 0;
  /** Decode a stored logo; only the latest request (remembered setup vs. Load Job) wins. */
  protected async restoreLogo(stored: StoredLogo | null): Promise<void> {
    const token = ++this.logoToken;
    if (!stored) return;
    try {
      const image = await decodeLogo(new Blob([stored.bytes], { type: stored.type }));
      if (token !== this.logoToken) return;
      this.logo = { name: stored.name, image };
      this.logoRemembered = $state.snapshot(stored) as StoredLogo;
      this.logoStatus = { ok: true, message: THUMB_MESSAGES.logoReady };
    } catch {
      if (token === this.logoToken) this.logo = null;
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

  /** Load Job asks for this video again; when the same file comes back, the frame and crop return too. */
  private pendingFrame: { source: SourceIdentity | null; time: number; crop: Crop } | null = null;

  /** Encode a canvas as JPEG (`toBlob` is on every browser's HTMLCanvasElement). */
  private static jpeg(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
    return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("This browser could not encode the JPEG."))), "image/jpeg", quality));
  }

  /** A folder (Tier 1) or private staging, else memory (e.g. private browsing without OPFS). */
  private static async sinkFor(handle: FileSystemDirectoryHandle | null, jobId: string): Promise<OutputSink> {
    if (handle) return new DirectorySink(handle);
    try {
      return await createStagingSink(jobId);
    } catch {
      return new MemorySink();
    }
  }

  /** Write one blob through the sink; staging that can't be written here (older Safari) falls back to memory. */
  private static async write(sink: OutputSink, blob: Blob, requested: string, policy: Parameters<OutputSink["resolveName"]>[1]): Promise<OutputRef | null> {
    const name = await sink.resolveName(requested, policy);
    if (!name) return null;
    try {
      await blob.stream().pipeTo(await sink.create(name));
      return await sink.complete(name);
    } catch (error) {
      if (sink.kind !== "staged") throw error;
      await sink.remove(name).catch(() => {});
      return ThumbnailState.write(new MemorySink(), blob, requested, policy);
    }
  }

  async exportThumbnail(): Promise<void> {
    const source = this.source;
    if (this.running || !source?.ok || !this.reader) return;
    this.running = true;
    this.failure = null;
    this.warnings = [];
    this.results = [];
    this.lastJobId = null;
    this.progress = { percent: 10, status: THUMB_MESSAGES.readingFrame };
    const s = app.settings;
    const jobId = historyId();
    const tier1 = !!app.capabilities?.directoryPicker;
    await prepareStaging(s["web/keep_output_copies"]).catch(() => {});
    try {
      const handle = tier1 ? await this.folder.current() : null;
      if (tier1 && !handle) throw new Error("Choose a writable export folder.");
      await loadThumbFonts();
      const frame = await this.exportFrame();
      const canvas = document.createElement("canvas");
      canvas.width = THUMB_W;
      canvas.height = THUMB_H;
      const scene = { ...this.scene, frame };
      renderThumbnail(canvas.getContext("2d")!, scene);
      const requested = thumbnailName(source.file.name);
      this.progress = { percent: 50, status: THUMB_MESSAGES.saving(requested) };
      const encoded = await encodeUnderLimit((q) => ThumbnailState.jpeg(canvas, q));
      if (!encoded.fits) this.warnings = [THUMB_MESSAGES.tooBig];

      const ref = await ThumbnailState.write(await ThumbnailState.sinkFor(handle, jobId), encoded.blob, requested, s["general/conflict_policy"]);
      const outputs: OutputRef[] = ref ? [ref] : [];
      const record: ThumbRecord = {
        id: jobId,
        tool: "thumbnail",
        created: localTimestamp(),
        source: { name: source.file.name, size: source.file.size, lastModified: source.file.lastModified },
        output: handle ? ($state.snapshot(this.folder.ref) as FileRef | null) : { name: "Downloads" },
        template: scene.template.id,
        text: scene.text,
        badgeColour: scene.badgeColour,
        boost: scene.boost,
        logoMode: scene.logoMode,
        // The stored copy of the logo in use, when it was remembered (≤ 5 MB).
        logo: this.logo ? this.logoRemembered : null,
        frame: { time: this.time, ...scene.crop },
        outputs: historyOutputs(outputs),
      };
      if (!handle && outputs.length) await deliverStaged(outputs, { zip: false, tool: "YouTube Thumbnail Generator" });
      try {
        await addHistory(record);
        this.lastJobId = jobId;
        jobRecorded(jobId);
      } catch {
        // History is best effort.
      }
      this.results = await jobResults(outputs, record).catch(() => []);
      this.savedTo = savedToLabel(!!handle, this.folder.ref?.name);
      this.progress = { percent: 100, status: ref ? THUMB_MESSAGES.saved(ref.name) : THUMB_MESSAGES.skipped(requested) };
      if (ref) notifyFinished("Thumbnail", 1);
    } catch (error) {
      const err = error as Error & { details?: string };
      this.failure = { message: err.message, details: err.details ?? err.stack ?? "" };
      this.progress = null;
    } finally {
      this.running = false;
    }
  }

  /** Load Job (spec 16): the setup now; the frame and crop once the same video is re-selected. */
  loadFromHistory(record: Record<string, unknown>): void {
    if (this.running) return;
    this.restore();
    this.clear();
    const r = parseThumbRecord(record);
    if (r.template) this.template = r.template;
    if (r.text) for (const key of ["title", "badge", "subtitle"] as const) this.setText(key, r.text[key]);
    if (r.badgeColour) this.setBadgeColour(r.badgeColour);
    if (r.boost !== undefined) this.setBoost(r.boost);
    if (r.logoMode) this.setLogoMode(r.logoMode);
    if (r.logo) {
      void this.restoreLogo(r.logo);
      void updateSetting("thumbs/logo", r.logo);
    }
    if (isFolderRef(record.output)) void this.folder.set(record.output);
    const src = record.source as Partial<SourceIdentity> | null | undefined;
    const source = src && typeof src.name === "string" && typeof src.size === "number" && typeof src.lastModified === "number" ? (src as SourceIdentity) : null;
    this.pendingFrame = r.frame ? { source, time: r.frame.time, crop: { zoom: r.frame.zoom, panX: r.frame.panX, panY: r.frame.panY } } : null;
    this.pendingSource = source?.name ?? null;
  }
}

export const thumbnail = new ThumbnailState();

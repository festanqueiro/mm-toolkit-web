/**
 * Video Creator tab state (spec 04). Module-level so it survives switching tabs.
 * Pure rules live in `engine/video-creator.ts`; this file wires them to files, the media
 * Worker and Web Audio.
 */
import type { Image8 } from "../../../engine/effects/cpu/image";
import { defaultEffectSettings, fromEffectsState, toEffectsState, type EffectSettings } from "../../../engine/effects/settings";
import type { PromoJob } from "../../../engine/render/promo";
import { formatTimestamp, parseTimestamp } from "../../../engine/time";
import {
  audioFilesFromFile,
  audioFilesInFolder,
  audioSelectionLabel,
  mergeTrackRows,
  previewStatus,
  OUTPUT_DEFAULTS,
  PROFILES,
  trackOptions,
  TIMESTAMPS_HINT,
  VISUAL_MESSAGES,
  AUDIO_BITRATES,
  DEFAULT_TRACK_DURATION,
  MAX_FPS,
  MIN_FPS,
  QUALITIES,
  usesOriginalSound,
  type AudioBitrate,
  type Framing,
  type Quality,
  type TrackRow,
} from "../../../engine/video-creator";
import { HISTORY_STATUS } from "../../../engine/history";
import { isFolderRef } from "../../../io/history-outputs";
import { trackIdentity, type FileRef } from "../../../io/file-ref";
import { deliverStaged } from "../../../io/deliver";
import { decodeImage } from "../../../io/image-decode";
import { prepareStaging } from "../../../io/retention";
import type { OutputRef } from "../../../io/sink";
import { addHistory, historyId, localTimestamp } from "../../../storage/history";
import type { RenderRequest } from "../../../workers/render-protocol";
import type { Picked } from "../../../io/pick";
import { probeVisual, type VisualProbe } from "../../../io/visual";
import { decodeAudioFile } from "../../../workers/media-client";
import { jobRecorded } from "../../history.svelte";
import type { AvailableOutput } from "../../../io/history-outputs";
import { historyOutputs, notifyFinished, runJob } from "../../job-runner";
import { jobResults, savedToLabel } from "../../job-results";
import { OutputFolder } from "../../output-folder.svelte";
import { app, resetSettings, updateSetting } from "../../state.svelte";

export type AudioSelection = { label: string; folder: boolean; files: File[] };

class VideoCreatorState {
  audio = $state<AudioSelection | null>(null);
  rows = $state<TrackRow[]>([]);
  visualFile = $state.raw<File | null>(null);
  visual = $state<VisualProbe | null>(null);
  /**
   * An image visual's pixels, decoded when it's chosen: the file may be moved, renamed or
   * re-saved before Generate, and then the browser can't read it again.
   */
  private visualImage: Image8 | null = null;
  visualChecking = $state(false);
  timestampsStatus = $state("");
  previewKey = $state<string | null>(null);
  previewLoading = $state(false);
  /** Set when a job runs (render PR); disables inputs and stops previews. */
  running = $state(false);

  // Visual Effects + Layers (the effect stack's state, desktop `EffectsPanel`).
  effects = $state<EffectSettings>(defaultEffectSettings());
  /** Raw (not deeply reactive): holds decoded pixels. Replace the object to update. */
  layers = $state.raw<Record<LayerKind, LayerImage>>({ background: emptyLayer(), overlay: emptyLayer() });

  // Post-Effects.
  videoFade = $state(false);
  audioFade = $state(true);
  muteOriginal = $state(true);

  // Output.
  readonly folder = new OutputFolder("mm-promo-export");
  profile = $state(OUTPUT_DEFAULTS.profile);
  framing = $state<Framing>(OUTPUT_DEFAULTS.framing);
  fps = $state(OUTPUT_DEFAULTS.fps);
  quality = $state<Quality>(OUTPUT_DEFAULTS.quality);
  audioBitrate = $state<AudioBitrate>(OUTPUT_DEFAULTS.audioBitrate);

  // Generation progress (footer). `status` is the desktop's progress label.
  progress = $state<{ percent: number; status: string; outputs: number } | null>(null);
  /** The track the waveform and the live preview show (`null`: the first one). */
  selectedKey = $state<string | null>(null);
  /** Inputs named by Load Job that the user still has to pick (files aren't persisted). */
  pendingAudio = $state<string | null>(null);
  pendingVisual = $state<string | null>(null);
  /** Per-track timings from Load Job, applied when the same tracks are picked again. */
  private savedRows: TrackRow[] = [];
  /** The last finished job's History id (the progress label links to it). */
  lastJobId = $state<string | null>(null);
  /** The last job's files, playable in the rail (cleared by Clear and when a job starts). */
  results = $state.raw<AvailableOutput[]>([]);
  savedTo = $state("");
  warnings = $state<string[]>([]);
  failure = $state<{ message: string; details: string } | null>(null);
  cancelling = $state(false);
  private worker: Worker | null = null;

  /** Registered by the live preview so a table ▶ stops it (only one audio preview at a time). */
  stopLivePreview: (() => void) | null = null;

  private restored = false;

  private filesByKey = new Map<string, File>();
  private player: AudioPreview | null = null;
  /** Bumped by every ▶, so a superseded one can't touch the state. */
  private previewRun = 0;
  private visualToken = 0;

  get trackCount() {
    return this.rows.length;
  }

  /** No audio chosen and the visual is a video: render it whole, with its own sound. */
  get originalSound(): boolean {
    return usesOriginalSound({
      audioChosen: this.audio !== null,
      audioPending: this.pendingAudio !== null,
      visual: this.visual?.ok ? this.visual.kind : null,
    });
  }

  get selectedIndex(): number {
    return Math.max(0, this.rows.findIndex((row) => row.key === this.selectedKey));
  }

  get selectedRow(): TrackRow | null {
    return this.rows[this.selectedIndex] ?? null;
  }

  fileFor(key: string): File | undefined {
    return this.filesByKey.get(key);
  }

  /** Go without audio (it's optional with a video): drop the tracks, or a loaded job's wait for them. */
  removeAudio(): void {
    if (this.running) return;
    this.stopPreview();
    this.stopLivePreview?.();
    this.audio = null;
    this.pendingAudio = null;
    this.savedRows = [];
    this.rows = [];
    this.selectedKey = null;
    this.filesByKey = new Map();
    this.timestampsStatus = "";
  }

  /** Apply picked audio files or a dropped folder (`find_audio_files` semantics). */
  setAudio(picked: Picked): void {
    if (!picked.files.length && !picked.folder) return;
    this.stopPreview();
    this.stopLivePreview?.();
    // Several picked files are listed like a folder's: audio only, in name order.
    const files =
      picked.folder || picked.files.length > 1
        ? audioFilesInFolder(picked.files.map((p) => ({ name: p.file.name, relativePath: p.relativePath, file: p.file }))).map((p) => p.file)
        : picked.files.flatMap((p) => audioFilesFromFile(p.file));
    const label = picked.folder ?? audioSelectionLabel(picked.files.map((p) => p.file.name));
    this.audio = { label, folder: !!picked.folder, files };
    this.filesByKey = new Map(files.map((file) => [trackIdentity(file), file]));
    const saved = this.savedRows;
    this.rows = mergeTrackRows(
      [...saved, ...($state.snapshot(this.rows) as TrackRow[])],
      files.map((file) => ({ key: trackIdentity(file), name: file.name })),
    );
    const restored = saved.length > 0 && this.rows.some((row) => saved.some((s) => s.key === row.key));
    this.savedRows = [];
    this.pendingAudio = null;
    this.timestampsStatus = restored ? HISTORY_STATUS.loadedTimings : this.rows.length ? TIMESTAMPS_HINT : "";
  }

  /**
   * Load Job (spec 07): restore the form from a History record. Inputs can't be persisted on
   * the web, so they're named for re-selection; the per-track timings apply once the same
   * tracks are picked again (matched by track identity).
   */
  loadFromHistory(record: Record<string, unknown>): void {
    if (this.running) return;
    // The loaded job supersedes the one-time restore from Settings.
    this.restored = true;
    this.clear();
    const effects = record.effects ? fromEffectsState(record.effects) : defaultEffectSettings();
    if (!record.effects) effects.bass_blur.enabled = record.bass_effect === true;
    // Layer images aren't re-openable; keep their settings, drop the refs.
    effects.overlay.mediaPath = null;
    effects.background.imagePath = null;
    this.effects = effects;
    this.videoFade = record.video_fade === true;
    this.audioFade = record.audio_fade !== false;
    this.muteOriginal = record.mute_original_video_audio !== false;
    const fps = Number(record.fps);
    if (Number.isInteger(fps) && fps >= MIN_FPS && fps <= MAX_FPS) this.fps = fps;
    const size = Array.isArray(record.profile) ? (record.profile as number[]).join("x") : null;
    this.profile = Math.max(0, PROFILES.findIndex((p) => (p.size ? p.size.join("x") : null) === size));
    this.framing = record.framing === "fill" ? "fill" : "fit";
    if (QUALITIES.some((q) => q.value === record.quality)) this.quality = record.quality as Quality;
    if ((AUDIO_BITRATES as readonly unknown[]).includes(record.audio_bitrate)) this.audioBitrate = record.audio_bitrate as AudioBitrate;
    if (isFolderRef(record.output)) void this.folder.set(record.output);
    const tracks = Array.isArray(record.tracks) ? (record.tracks as { path?: { name?: string; size?: number; lastModified?: number }; start?: number; duration?: number }[]) : [];
    this.savedRows = tracks
      .filter((t) => t.path?.name)
      .map((t) => ({
        key: trackIdentity({ name: t.path!.name!, size: t.path!.size, lastModified: t.path!.lastModified }),
        name: t.path!.name!,
        start: formatTimestamp(Number(t.start) || 0),
        duration: Number(t.duration) || DEFAULT_TRACK_DURATION,
      }));
    const nameOf = (ref: unknown) => ((ref as { name?: unknown } | null)?.name as string | undefined) || null;
    this.pendingAudio = nameOf(record.source);
    this.pendingVisual = nameOf(record.cover);
  }

  /** Validate and thumbnail the visual; later picks win over slower earlier probes. */
  async setVisual(file: File | null): Promise<void> {
    const token = ++this.visualToken;
    if (this.visual?.ok) URL.revokeObjectURL(this.visual.thumbnail);
    this.visualFile = file;
    this.visual = null;
    this.visualImage = null;
    if (!file) return;
    this.pendingVisual = null;
    this.visualChecking = true;
    let probe = await probeVisual(file);
    let image: Image8 | null = null;
    if (probe.ok && probe.kind === "image") {
      image = await decodeImage(file).catch(() => null);
      if (!image) {
        URL.revokeObjectURL(probe.thumbnail);
        probe = { ok: false, kind: "image", message: VISUAL_MESSAGES.imageUnreadable };
      }
    }
    if (token !== this.visualToken) {
      if (probe.ok) URL.revokeObjectURL(probe.thumbnail);
      return;
    }
    this.visualImage = image;
    this.visual = probe;
    this.visualChecking = false;
  }

  updateRow(key: string, patch: Partial<Pick<TrackRow, "start" | "duration">>): void {
    const row = this.rows.find((r) => r.key === key);
    if (!row) return;
    Object.assign(row, patch);
    if (this.previewKey === key) this.stopPreview();
  }

  /**
   * ▶/■: play `[start, start + duration)`; a second click on the playing row stops it.
   * The browser's own player goes first: it starts at once, without decoding the snippet.
   */
  async togglePreview(key: string): Promise<string | null> {
    if (this.previewKey === key) {
      this.stopPreview();
      return null;
    }
    const row = this.rows.find((r) => r.key === key);
    const file = this.filesByKey.get(key);
    if (!row || !file) return null;
    let start: number;
    try {
      start = parseTimestamp(row.start);
    } catch (error) {
      return (error as Error).message;
    }
    const duration = row.duration;
    this.stopPreview();
    this.stopLivePreview?.();
    const run = ++this.previewRun;
    const current = () => this.previewRun === run && this.previewKey === key;
    const ended = () => {
      if (current()) this.previewKey = null;
    };
    this.previewKey = key;
    this.timestampsStatus = previewStatus(file.name, start, duration);
    this.player ??= new AudioPreview();
    // Nothing is awaited before this: the click has to still count as the user's gesture.
    if (await this.player.playFile(file, start, duration, ended)) return null;
    if (!current()) return null;
    // A format the element can't play (AIFF outside Safari, …): decode the snippet instead.
    this.previewLoading = true;
    try {
      const pcm = await decodeAudioFile(file, { start, duration });
      if (!current()) return null;
      await this.player.play(pcm, ended);
    } catch (error) {
      if (current()) this.previewKey = null;
      return `${file.name} ${(error as Error).message}.`;
    } finally {
      this.previewLoading = false;
    }
    return null;
  }

  stopPreview(): void {
    this.previewKey = null;
    this.player?.stop();
  }

  /** Restore saved effects, fades and the export folder once settings have loaded (desktop restores on start). */
  restore(): void {
    if (this.restored || !app.settingsLoaded) return;
    this.restored = true;
    const s = app.settings;
    const raw = s["promo/effects_state"];
    if (raw) {
      try {
        this.effects = fromEffectsState(JSON.parse(raw));
        // Layer files aren't re-openable until input persistence lands; keep the settings, drop the refs.
        this.effects.overlay.mediaPath = null;
        this.effects.background.imagePath = null;
      } catch {
        // Malformed JSON: keep defaults (desktop ignores it too).
      }
    }
    this.videoFade = s["promo/video_fade"];
    this.audioFade = s["promo/audio_fade"];
    this.muteOriginal = s["promo/mute_original_video_audio"];
    void this.folder.set(s.output ?? s["general/default_output"]);
  }

  /** Decode a Background or Overlay image (Pillow-like: exact PNG bytes, no EXIF rotation). */
  async setLayerImage(kind: LayerKind, file: File | null): Promise<void> {
    const token = ++this.layerTokens[kind];
    this.layers = { ...this.layers, [kind]: { file, image: null, error: "", loading: !!file } };
    if (!file) return;
    try {
      const image = await decodeImage(file);
      if (token === this.layerTokens[kind]) this.layers = { ...this.layers, [kind]: { file, image, error: "", loading: false } };
    } catch {
      if (token === this.layerTokens[kind]) this.layers = { ...this.layers, [kind]: { file, image: null, error: "The selected image could not be read.", loading: false } };
    }
  }
  private layerTokens: Record<LayerKind, number> = { background: 0, overlay: 0 };

  /** Generate Video(s): build the job, run it in the render Worker, deliver, record History. */
  async generate(): Promise<void> {
    if (this.running || !this.visualFile || !this.visual?.ok) return;
    const { options, error } = trackOptions(this.rows);
    if (error || (!options.length && !this.originalSound)) return;
    this.stopPreview();
    this.stopLivePreview?.();
    this.running = true;
    this.cancelling = false;
    this.failure = null;
    this.warnings = [];
    this.results = [];
    this.lastJobId = null;
    this.progress = { percent: 0, status: "Preparing…", outputs: 0 };
    const s = app.settings;
    const effects = $state.snapshot(this.effects) as EffectSettings;
    // Desktop saves these when generation starts.
    void updateSetting("promo/effects_state", JSON.stringify(toEffectsState(effects)));
    void updateSetting("promo/video_fade", this.videoFade);
    void updateSetting("promo/audio_fade", this.audioFade);
    void updateSetting("promo/mute_original_video_audio", this.muteOriginal);
    if (this.folder.ref) void updateSetting("output", $state.snapshot(this.folder.ref) as FileRef);

    const jobId = historyId();
    const tier1 = !!app.capabilities?.directoryPicker;
    await prepareStaging(s["web/keep_output_copies"]).catch(() => {});
    try {
      const visual = this.visual;
      const job: PromoJob = {
        tracks: this.rows.map((row, i) => ({ file: this.filesByKey.get(row.key)!, start: options[i]!.start, duration: options[i]!.duration })),
        visual: { file: this.visualFile, kind: visual.kind, image: visual.kind === "image" ? this.visualImage : null },
        effects,
        backgroundImage: this.layers.background.image,
        overlayImage: this.layers.overlay.image,
        profile: PROFILES[this.profile]?.size ?? null,
        framing: this.framing,
        fps: this.fps,
        quality: this.quality,
        audioBitrate: parseInt(this.audioBitrate, 10) * 1000,
        videoFade: this.videoFade,
        audioFade: this.audioFade,
        muteOriginalVideoAudio: this.muteOriginal,
        naming: s["general/promo_naming"],
        conflict: s["general/conflict_policy"],
      };
      const handle = tier1 ? await this.folder.current() : null;
      if (tier1 && !handle) throw new Error("Choose a writable export folder.");
      const worker = new Worker(new URL("../../../workers/render.worker.ts", import.meta.url), { type: "module", name: "render" });
      this.worker = worker;
      const outputs = await runJob(worker, { type: "start", job, destination: handle ? { kind: "directory", handle } : { kind: "staging", jobId } } satisfies RenderRequest, {
        progress: (percent, status) => {
          if (!this.cancelling) this.progress = { percent, status, outputs: 0 };
        },
        warn: (message) => {
          if (!this.warnings.includes(message)) this.warnings = [...this.warnings, message];
        },
        cancelled: () => this.cancelling,
      });
      if (outputs === null) {
        this.progress = { percent: this.progress?.percent ?? 0, status: "Cancelled. Partial files were removed.", outputs: 0 };
        return;
      }
      // Staged copies stay until the next job or app load: deleting them now would cancel the download.
      if (!handle && outputs.length) await deliverStaged(outputs, { zip: s["web/zip_batches"], tool: "Video Creator" });
      const record = await this.record(jobId, effects, options, outputs, !!handle);
      this.results = await jobResults(outputs, record).catch(() => []);
      this.savedTo = savedToLabel(!!handle, this.folder.ref?.name);
      this.progress = { percent: 100, status: `Finished ${outputs.length} video${outputs.length === 1 ? "" : "s"}`, outputs: outputs.length };
      notifyFinished("Promo video", outputs.length);
    } catch (error) {
      const err = error as Error & { details?: string };
      this.failure = { message: err.message, details: err.details ?? err.stack ?? "" };
      this.progress = null;
    } finally {
      this.running = false;
      this.worker?.terminate();
      this.worker = null;
    }
  }

  /** Works before the worker exists too: the job forwards it as soon as it starts. */
  cancel(): void {
    if (!this.running || this.cancelling) return;
    this.cancelling = true;
    if (this.progress) this.progress = { ...this.progress, status: "Cancelling safely…" };
    this.worker?.postMessage({ type: "cancel" } satisfies RenderRequest);
  }

  private async record(id: string, effects: EffectSettings, options: { start: number; duration: number }[], outputs: OutputRef[], directory: boolean): Promise<Record<string, unknown>> {
    const ref = (f: File | null | undefined) => (f ? { name: f.name, size: f.size, lastModified: f.lastModified } : null);
    const record = {
      id,
      tool: "promo" as const,
      created: localTimestamp(),
      source: this.audio ? { name: this.audio.label, kind: this.audio.folder ? "directory" : "file" } : null,
      cover: ref(this.visualFile),
      output: directory ? $state.snapshot(this.folder.ref) : { name: "Downloads" },
      bass_effect: effects.bass_blur.enabled,
      effects: toEffectsState(effects),
      video_fade: this.videoFade,
      audio_fade: this.audioFade,
      mute_original_video_audio: this.muteOriginal,
      tracks: this.rows.map((row, i) => ({ path: ref(this.filesByKey.get(row.key)), start: options[i]!.start, duration: options[i]!.duration })),
      fps: this.fps,
      profile: PROFILES[this.profile]?.size ?? null,
      framing: this.framing,
      quality: this.quality,
      audio_bitrate: this.audioBitrate,
      outputs: historyOutputs(outputs),
    };
    try {
      await addHistory(record);
      this.lastJobId = id;
      jobRecorded(id);
    } catch {
      // History is best effort (storage may be unavailable).
    }
    return record;
  }


  /** Clear: inputs, effects and output back to defaults (desktop `clear`). */
  clear(): void {
    if (this.running) return;
    this.pendingAudio = this.pendingVisual = null;
    this.savedRows = [];
    this.progress = null;
    this.warnings = [];
    this.results = [];
    this.failure = null;
    this.stopPreview();
    this.stopLivePreview?.();
    this.audio = null;
    this.rows = [];
    this.selectedKey = null;
    this.filesByKey = new Map();
    this.timestampsStatus = "";
    void this.setVisual(null);
    this.effects = defaultEffectSettings();
    void this.setLayerImage("background", null);
    void this.setLayerImage("overlay", null);
    this.videoFade = false;
    this.audioFade = this.muteOriginal = true;
    void this.folder.set(app.settings["general/default_output"]);
    this.profile = OUTPUT_DEFAULTS.profile;
    this.framing = OUTPUT_DEFAULTS.framing;
    this.fps = OUTPUT_DEFAULTS.fps;
    this.quality = OUTPUT_DEFAULTS.quality;
    this.audioBitrate = OUTPUT_DEFAULTS.audioBitrate;
    void resetSettings(["music", "cover", "output", "promo/video_fade", "promo/audio_fade", "promo/mute_original_video_audio", "promo/effects_state"]);
  }
}

export type LayerKind = "background" | "overlay";
export type LayerImage = { file: File | null; image: Image8 | null; error: string; loading: boolean };
const emptyLayer = (): LayerImage => ({ file: null, image: null, error: "", loading: false });

/** A snippet preview: the file in an `<audio>` element, or decoded PCM through Web Audio. */
class AudioPreview {
  private context: AudioContext | null = null;
  private source: AudioBufferSourceNode | null = null;
  private element: HTMLAudioElement | null = null;
  private url: string | null = null;
  private timer = 0;

  /**
   * Play `[start, start + duration)` of `file` in an `<audio>` element, which streams it, so
   * nothing is decoded up front. Resolves `false` when the element can't play the file.
   */
  playFile(file: File, start: number, duration: number, onEnded: () => void): Promise<boolean> {
    this.stop();
    const element = (this.element ??= new Audio());
    const url = URL.createObjectURL(file);
    this.url = url;
    const finish = () => {
      if (this.url !== url) return;
      this.stop();
      onEnded();
    };
    element.onended = finish;
    // The `#t=` fragment starts at `start` where it is honoured; this covers where it isn't.
    element.onloadedmetadata = () => {
      if (Math.abs(element.currentTime - start) > 0.05) element.currentTime = start;
    };
    element.src = `${url}#t=${start}`;
    this.timer = window.setInterval(() => {
      if (element.currentTime >= start + duration) finish();
    }, 50);
    return element.play().then(
      () => true,
      () => {
        if (this.url === url) this.stop();
        return false;
      },
    );
  }

  async play(pcm: { sampleRate: number; channels: Float32Array[] }, onEnded: () => void): Promise<void> {
    this.stop();
    this.context ??= new AudioContext();
    if (this.context.state === "suspended") await this.context.resume();
    const length = pcm.channels[0]!.length;
    const buffer = this.context.createBuffer(pcm.channels.length, Math.max(1, length), pcm.sampleRate);
    pcm.channels.forEach((plane, c) => buffer.copyToChannel(plane as Float32Array<ArrayBuffer>, c));
    const source = this.context.createBufferSource();
    source.buffer = buffer;
    source.connect(this.context.destination);
    source.onended = () => {
      if (this.source === source) this.source = null;
      onEnded();
    };
    this.source = source;
    source.start();
  }

  stop(): void {
    if (this.url && this.element) {
      const element = this.element;
      window.clearInterval(this.timer);
      element.onended = element.onloadedmetadata = null;
      element.pause();
      element.removeAttribute("src");
      element.load();
      URL.revokeObjectURL(this.url);
      this.url = null;
    }
    const source = this.source;
    this.source = null;
    if (source) {
      source.onended = null;
      try {
        source.stop();
      } catch {
        // Already stopped.
      }
    }
  }
}

export const vc = new VideoCreatorState();

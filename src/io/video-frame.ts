/**
 * Single full-resolution frames from a video file (spec 16 "Framing"). Mediabunny reads the
 * file in slices on demand, so a multi-GB recording opens instantly and is never read whole.
 * While scrubbing, only the latest request is decoded; superseded callers get that frame too.
 */
import { ALL_FORMATS, BlobSource, CanvasSink, Input, type WrappedCanvas } from "mediabunny";

export class FrameReadError extends Error {
  constructor(
    message: string,
    readonly kind: "unsupported" | "unreadable",
  ) {
    super(message);
    this.name = "FrameReadError";
  }
}

type Frame = HTMLCanvasElement | OffscreenCanvas;
type Waiter = { resolve: (frame: Frame) => void; reject: (error: unknown) => void };

export class FrameReader {
  private pending: { at: number; waiters: Waiter[] } | null = null;
  private decoding = false;

  private constructor(
    private readonly input: Input,
    private readonly sink: CanvasSink,
    readonly duration: number,
    readonly width: number,
    readonly height: number,
    readonly frameStep: number,
  ) {}

  static async open(file: Blob): Promise<FrameReader> {
    const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
    try {
      let track;
      try {
        track = await input.getPrimaryVideoTrack();
      } catch (error) {
        throw new FrameReadError(`Unreadable file: ${(error as Error).message}`, "unreadable");
      }
      if (!track) throw new FrameReadError("The file has no video track.", "unsupported");
      if (!(await track.canDecode())) throw new FrameReadError("This browser can't decode the video track.", "unsupported");
      const width = track.displayWidth;
      const height = track.displayHeight;
      // No pool: every frame gets its own canvas, so a caller can keep one while scrubbing on.
      const sink = new CanvasSink(track, { width, height, fit: "fill" });
      const duration = await input.computeDuration();
      const rate = (await track.computePacketStats(50).catch(() => null))?.averagePacketRate;
      const frameStep = rate && Number.isFinite(rate) && rate > 0 ? 1 / rate : 1 / 30;
      return new FrameReader(input, sink, duration, width, height, frameStep);
    } catch (error) {
      input.dispose();
      if (error instanceof FrameReadError) throw error;
      throw new FrameReadError(`Unreadable file: ${(error as Error).message}`, "unreadable");
    }
  }

  /** The frame shown at `seconds` (clamped to the video), at the video's native size. */
  frameAt(seconds: number): Promise<Frame> {
    const at = Math.min(Math.max(0, Number.isFinite(seconds) ? seconds : 0), Math.max(0, this.duration - 1e-3));
    return new Promise<Frame>((resolve, reject) => {
      const waiters = this.pending?.waiters ?? [];
      waiters.push({ resolve, reject });
      this.pending = { at, waiters };
      if (!this.decoding) void this.drain();
    });
  }

  private async drain(): Promise<void> {
    this.decoding = true;
    while (this.pending) {
      const { at, waiters } = this.pending;
      this.pending = null;
      try {
        let wrapped: WrappedCanvas | null = await this.sink.getCanvas(at);
        // Before the first timestamp (or a decode gap): fall back to the first frame.
        wrapped ??= await this.sink.getCanvas(0);
        if (!wrapped) throw new FrameReadError("No frame could be decoded here.", "unsupported");
        // Requests that arrived meanwhile get the newer frame instead.
        // (re-read: `frameAt` may have set `pending` during the await; TS narrowed it to null)
        const newer = this.pending as { at: number; waiters: Waiter[] } | null;
        if (newer) newer.waiters.unshift(...waiters);
        else for (const w of waiters) w.resolve(wrapped.canvas);
      } catch (error) {
        for (const w of waiters) w.reject(error);
      }
    }
    this.decoding = false;
  }

  dispose(): void {
    this.input.dispose();
  }
}

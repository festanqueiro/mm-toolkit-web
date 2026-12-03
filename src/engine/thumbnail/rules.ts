/** YouTube Thumbnail Generator rules and copy (spec 16), free of DOM/Svelte. */
import { safeFilename } from "../naming";
import { clampCrop, normaliseHex, type Crop, type ThumbText } from "./layout";
import { LOGO_MODES, type LogoMode } from "./pixels";
import { TEMPLATES, type ThumbTemplate } from "./template";

export type StoredLogo = { name: string; type: string; bytes: ArrayBuffer };

export const LOGO_REMEMBER_MAX = 5 * 1024 * 1024;
export const BADGE_MAX = 24;

export const THUMB_MESSAGES = {
  sourceReady: "✓ Video ready.",
  sourceBad: "This file has no video this browser can read.",
  logoReady: "✓ Logo ready.",
  logoBad: "This file is not an image this browser can read.",
  logoTooBig: "This logo is too big to remember (max 5 MB). It works until you close the page.",
  logoNotStored: "Couldn't remember this logo in this browser.",
  requirementsPrefix: "To enable Export Thumbnail: ",
  needVideo: "choose a video",
  needFolder: "choose a writable export folder",
  ready: "✓ Ready to export.",
  exporting: "Exporting…",
  readingFrame: "Reading frame…",
  saving: (name: string) => `Saving ${name}…`,
  saved: (name: string) => `Saved ${name}`,
  skipped: (name: string) => `Skipped ${name}: a file with that name already exists.`,
  tooBig: "The thumbnail is over YouTube's 2 MB limit even at the lowest quality.",
} as const;

/** Same wording rules as the other tools (`stemRequirements`). */
export function thumbRequirements(state: { sourceOk: boolean; outputOk: boolean; running: boolean }): { ready: boolean; message: string } {
  if (state.running) return { ready: false, message: THUMB_MESSAGES.exporting };
  const missing: string[] = [];
  if (!state.sourceOk) missing.push(THUMB_MESSAGES.needVideo);
  if (!state.outputOk) missing.push(THUMB_MESSAGES.needFolder);
  if (missing.length) return { ready: false, message: `${THUMB_MESSAGES.requirementsPrefix}${missing.join("; ")}.` };
  return { ready: true, message: THUMB_MESSAGES.ready };
}

export function thumbnailName(sourceName: string): string {
  const dot = sourceName.lastIndexOf(".");
  const stem = dot > 0 ? sourceName.slice(0, dot) : sourceName;
  return `${safeFilename(stem)} - Thumbnail.jpg`;
}

/** Keep the logo between visits (its bytes, so every browser can restore it). */
export async function rememberLogo(file: File, save: (logo: StoredLogo) => Promise<unknown>): Promise<"saved" | "too-big" | "failed"> {
  if (file.size > LOGO_REMEMBER_MAX) return "too-big";
  try {
    await save({ name: file.name, type: file.type, bytes: await file.arrayBuffer() });
    return "saved";
  } catch {
    return "failed";
  }
}

export type SourceIdentity = { name: string; size: number; lastModified: number };

export type ThumbRecord = {
  id: string;
  tool: "thumbnail";
  created: string;
  source: SourceIdentity;
  output: unknown;
  template: ThumbTemplate["id"];
  text: ThumbText;
  badgeColour: string;
  boost: boolean;
  logoMode: LogoMode;
  logo: StoredLogo | null;
  frame: { time: number } & Crop;
  outputs: unknown[];
};

export type ThumbRestore = Partial<Pick<ThumbRecord, "template" | "text" | "badgeColour" | "boost" | "logoMode" | "logo" | "frame">>;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
const str = (v: unknown) => (typeof v === "string" ? v : "");

export function isStoredLogo(v: unknown): v is StoredLogo {
  return isObject(v) && typeof v.name === "string" && typeof v.type === "string" && v.bytes instanceof ArrayBuffer && v.bytes.byteLength <= LOGO_REMEMBER_MAX;
}

/** What a History record (or stored state) can restore; wrong-typed fields are dropped. */
export function parseThumbRecord(record: Record<string, unknown>): ThumbRestore {
  const out: ThumbRestore = {};
  if (typeof record.template === "string" && record.template in TEMPLATES) out.template = record.template as ThumbTemplate["id"];
  if (isObject(record.text)) {
    const t = record.text;
    out.text = { title: str(t.title), badge: str(t.badge).slice(0, BADGE_MAX), subtitle: str(t.subtitle) };
  }
  const colour = typeof record.badgeColour === "string" ? normaliseHex(record.badgeColour) : null;
  if (colour) out.badgeColour = colour;
  if (typeof record.boost === "boolean") out.boost = record.boost;
  if ((LOGO_MODES as readonly unknown[]).includes(record.logoMode)) out.logoMode = record.logoMode as LogoMode;
  if (isStoredLogo(record.logo)) out.logo = record.logo;
  if (isObject(record.frame)) {
    const f = record.frame;
    const time = typeof f.time === "number" && Number.isFinite(f.time) ? Math.max(0, f.time) : 0;
    out.frame = { time, ...clampCrop({ zoom: Number(f.zoom), panX: Number(f.panX), panY: Number(f.panY) }) };
  }
  return out;
}

export const sameSource = (recorded: SourceIdentity | null | undefined, file: File): boolean =>
  !!recorded && recorded.name === file.name && recorded.size === file.size && recorded.lastModified === file.lastModified;

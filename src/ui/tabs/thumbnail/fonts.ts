/**
 * The thumbnail fonts (spec 16): Anton and Jost, OFL, served from our own origin. Loaded once,
 * before the first draw, so preview and export never fall back to a system font.
 */
import antonUrl from "../../../../assets/fonts/Anton-Regular.ttf?url";
import jostUrl from "../../../../assets/fonts/Jost-VariableFont_wght.ttf?url";

let loading: Promise<void> | null = null;

export function loadThumbFonts(): Promise<void> {
  loading ??= (async () => {
    const faces = [new FontFace("Anton", `url(${antonUrl})`, { weight: "400" }), new FontFace("Jost", `url(${jostUrl})`, { weight: "100 900" })];
    await Promise.all(faces.map((face) => face.load()));
    for (const face of faces) document.fonts.add(face);
  })().catch((error: unknown) => {
    loading = null;
    throw error;
  });
  return loading;
}

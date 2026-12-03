import { readFileSync } from "node:fs";
import { join } from "node:path";

export interface RendererFonts {
  fontBuffers: Uint8Array[];
  defaultFontFamily: string;
}

let cachedFonts: RendererFonts | undefined;

/** Carrega uma família TrueType local e reutiliza os buffers no processo. */
export function loadSystemFonts(): RendererFonts {
  if (cachedFonts) return cachedFonts;

  const windowsFonts = join(process.env.SystemRoot ?? "C:\\Windows", "Fonts");
  const candidates = {
    win32: [
      ["Segoe UI", join(windowsFonts, "segoeui.ttf"), join(windowsFonts, "segoeuib.ttf")],
      ["Arial", join(windowsFonts, "arial.ttf"), join(windowsFonts, "arialbd.ttf")],
    ],
    darwin: [
      ["Arial", "/System/Library/Fonts/Supplemental/Arial.ttf", "/System/Library/Fonts/Supplemental/Arial Bold.ttf"],
    ],
    linux: [
      ["DejaVu Sans", "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"],
      ["Liberation Sans", "/usr/share/fonts/truetype/liberation2/LiberationSans-Regular.ttf", "/usr/share/fonts/truetype/liberation2/LiberationSans-Bold.ttf"],
      ["Liberation Sans", "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf", "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf"],
    ],
  };

  const families = Object.hasOwn(candidates, process.platform)
    ? candidates[process.platform as keyof typeof candidates]
    : candidates.linux;
  for (const [family, ...paths] of families) {
    if (!family) continue;
    const fontBuffers = paths.flatMap((file) => {
      try {
        return [readFileSync(file)];
      } catch {
        return [];
      }
    });
    if (fontBuffers.length > 0) {
      cachedFonts = { fontBuffers, defaultFontFamily: family };
      return cachedFonts;
    }
  }
  throw new Error("Nenhuma fonte TrueType encontrada. Forneça fontBuffers ao renderer.");
}

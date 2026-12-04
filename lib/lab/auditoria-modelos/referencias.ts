// Referencias SINTÉTICAS (imagen, máscara, vídeo, audio) generadas con ffmpeg (fuentes lavfi): no se versionan binarios y todos los
// modelos de una función reciben exactamente las mismas entradas. Comando fijo, sin shell; ffmpeg ausente → se informa, no se inventa.
import { execFile } from "node:child_process";
import { mkdir, stat } from "node:fs/promises";
import { join } from "node:path";

export type DefReferencia = { id: string; archivo: string; args: string[] };
export const REFERENCIAS: readonly DefReferencia[] = [
  { id: "imagen-base", archivo: "imagen-base.png", args: ["-f", "lavfi", "-i", "testsrc2=size=512x512:rate=1", "-frames:v", "1"] },
  { id: "mascara", archivo: "mascara.png", args: ["-f", "lavfi", "-i", "color=c=black:s=512x512", "-vf", "drawbox=x=128:y=128:w=256:h=256:color=white:t=fill", "-frames:v", "1"] },
  { id: "video-base", archivo: "video-base.mp4", args: ["-f", "lavfi", "-i", "testsrc2=size=512x512:rate=16:duration=2", "-pix_fmt", "yuv420p", "-c:v", "libx264", "-preset", "ultrafast"] },
  { id: "audio-base", archivo: "audio-base.wav", args: ["-f", "lavfi", "-i", "sine=frequency=440:duration=2", "-ar", "16000", "-ac", "1"] },
];

export const ejecutarFfmpeg = (args: string[], exe = "ffmpeg"): Promise<{ ok: boolean; salida: string }> => new Promise((ok) => {
  try { execFile(exe, ["-hide_banner", "-loglevel", "error", "-y", ...args], { timeout: 60_000, windowsHide: true, shell: false, maxBuffer: 1 << 20 }, (e, _o, err) => ok({ ok: !e, salida: String(err ?? "") || (e?.message ?? "") })); }
  catch (e) { ok({ ok: false, salida: (e as Error).message }); }
});

/** Genera las referencias que falten en `carpeta`. Devuelve id → ruta (solo las disponibles) y los errores. */
export async function generarReferencias(carpeta: string, ids?: readonly string[], ffmpeg = "ffmpeg"): Promise<{ rutas: Record<string, string>; errores: string[] }> {
  await mkdir(carpeta, { recursive: true });
  const rutas: Record<string, string> = {}; const errores: string[] = [];
  for (const r of REFERENCIAS) {
    if (ids && !ids.includes(r.id)) continue;
    const destino = join(carpeta, r.archivo);
    if (await stat(destino).then((s) => s.size > 0, () => false)) { rutas[r.id] = destino; continue; }
    const res = await ejecutarFfmpeg([...r.args, destino], ffmpeg);
    if (res.ok) rutas[r.id] = destino; else errores.push(`No se pudo generar la referencia «${r.id}» (¿ffmpeg instalado?): ${res.salida.slice(0, 200)}`);
  }
  return { rutas, errores };
}

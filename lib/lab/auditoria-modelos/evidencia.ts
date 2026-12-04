// Análisis OBJETIVO de los archivos de evidencia de un caso: dimensiones (PNG por su cabecera IHDR, sin dependencias), y fps/duración/
// fotogramas de vídeo con ffprobe (argumentos fijos; sin ffprobe → null). No evalúa calidad visual (eso es de una persona o de Codex).
import { execFile } from "node:child_process";
import { open } from "node:fs/promises";
import { extname } from "node:path";

export type InfoEvidencia = { ancho: number | null; alto: number | null; fps: number | null; fotogramas: number | null; duracionS: number | null };
const VACIA: InfoEvidencia = { ancho: null, alto: null, fps: null, fotogramas: null, duracionS: null };

export async function dimensionesPng(ruta: string): Promise<{ ancho: number; alto: number } | null> {
  const fh = await open(ruta, "r");
  try {
    const b = Buffer.alloc(24); const { bytesRead } = await fh.read(b, 0, 24, 0);
    if (bytesRead < 24 || b.readUInt32BE(0) !== 0x89504e47 || b.toString("latin1", 12, 16) !== "IHDR") return null;
    return { ancho: b.readUInt32BE(16), alto: b.readUInt32BE(20) };
  } finally { await fh.close(); }
}

export const ffprobeJson = (ruta: string, exe = "ffprobe"): Promise<Record<string, unknown> | null> => new Promise((ok) => {
  try {
    execFile(exe, ["-v", "error", "-select_streams", "v:0", "-count_frames", "-show_entries", "stream=width,height,r_frame_rate,nb_read_frames,duration", "-of", "json", ruta],
      { timeout: 30_000, windowsHide: true, shell: false, maxBuffer: 1 << 20, encoding: "utf8" }, (e, out) => { try { ok(e ? null : (JSON.parse(String(out)) as Record<string, unknown>)); } catch { ok(null); } });
  } catch { ok(null); }
});

export async function analizarEvidencia(ruta: string, ffprobe = "ffprobe"): Promise<InfoEvidencia> {
  const ext = extname(ruta).toLowerCase();
  if (ext === ".png") { const d = await dimensionesPng(ruta); return d ? { ...VACIA, ...d } : VACIA; }
  if ([".mp4", ".webm", ".mov", ".mkv", ".gif", ".webp", ".jpg", ".jpeg"].includes(ext)) {
    const j = await ffprobeJson(ruta, ffprobe);
    const s = (j?.streams as Record<string, string | number>[] | undefined)?.[0];
    if (!s) return VACIA;
    const [n, d] = String(s.r_frame_rate ?? "").split("/").map(Number);
    const num = (v: unknown): number | null => { const x = Number(v); return Number.isFinite(x) && v !== undefined && v !== "N/A" ? x : null; };
    return { ancho: num(s.width), alto: num(s.height), fps: n && d ? Math.round((n / d) * 100) / 100 : null, fotogramas: num(s.nb_read_frames), duracionS: num(s.duration) };
  }
  return VACIA;
}

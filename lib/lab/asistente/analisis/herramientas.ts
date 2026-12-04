// Detección REAL de herramientas locales del análisis de adjuntos (ffmpeg, ffprobe, pdftotext, transcriptor) y ejecución segura.
// Nada se da por disponible sin comprobarlo: se ejecuta `-version`/`-h` y se cachea el resultado unos segundos. Siempre execFile con
// arrays de argumentos (nunca shell), tiempo máximo y tope de salida. Las rutas de archivo se pasan con `file:` a ffmpeg/ffprobe para
// que no active otros protocolos (localPath de lib/lab/video/ffmpeg.ts). Transcriptor: `whisper-cli` (whisper.cpp) o `whisper`
// (openai-whisper) detectados en el PATH; modelo de whisper.cpp en la variable NEXUS_WHISPER_MODELO (si falta → no disponible).
import { execFile } from "node:child_process";

export type SalidaExec = { code: number | null; stdout: Buffer; stderr: string; agotado: boolean };
export type OpcionesExec = { timeoutMs?: number; maxBuffer?: number; signal?: AbortSignal };
export type EjecutarCmd = (cmd: string, args: string[], op?: OpcionesExec) => Promise<SalidaExec>;

export const ejecutarReal: EjecutarCmd = (cmd, args, op = {}) =>
  new Promise((resolve) => {
    const h = execFile(cmd, args, { encoding: "buffer", timeout: op.timeoutMs ?? 60_000, maxBuffer: op.maxBuffer ?? 16 * 1024 * 1024, signal: op.signal, windowsHide: true }, (err, stdout, stderr) => {
      const e = err as (NodeJS.ErrnoException & { killed?: boolean }) | null;
      const agotado = !!e && (e.killed === true || e.code === "ETIMEDOUT");
      const code = !e ? 0 : typeof e.code === "number" ? e.code : null;
      resolve({ code, stdout: stdout as unknown as Buffer, stderr: String(stderr ?? "").slice(0, 4000), agotado });
    });
    h.stdin?.end();
  });

export type EstadoHerramienta = { disponible: boolean; ruta?: string; motivo?: string };
export type EstadoHerramientas = {
  ffmpeg: EstadoHerramienta; ffprobe: EstadoHerramienta; pdftotext: EstadoHerramienta;
  transcriptor: EstadoHerramienta & { tipo?: "whisper-cli" | "whisper"; modelo?: string };
};

export type OpcionesHerramientas = { ejecutar?: EjecutarCmd; env?: Record<string, string | undefined>; cacheMs?: number; ahora?: () => number };

export function crearHerramientas(op: OpcionesHerramientas = {}) {
  const ejecutar = op.ejecutar ?? ejecutarReal;
  const env = op.env ?? process.env;
  const ahora = op.ahora ?? Date.now;
  const cacheMs = op.cacheMs ?? 15_000;
  let cache: { en: number; v: EstadoHerramientas } | null = null;

  async function existe(cmd: string, args: string[]): Promise<boolean> {
    const r = await ejecutar(cmd, args, { timeoutMs: 5000, maxBuffer: 256 * 1024 });
    return r.code === 0 || (r.code !== null && /\busage\b|\bversion\b|whisper/i.test(`${r.stdout.toString("utf8")}${r.stderr}`));
  }
  async function detectar(): Promise<EstadoHerramientas> {
    const sencillo = async (cmd: string, args: string[], instalar: string): Promise<EstadoHerramienta> =>
      (await existe(cmd, args)) ? { disponible: true, ruta: cmd } : { disponible: false, motivo: `No se encontró «${cmd}» en este equipo. ${instalar}` };
    const [ffmpeg, ffprobe, pdftotext] = await Promise.all([
      sencillo("ffmpeg", ["-version"], "Instala FFmpeg y añádelo al PATH."),
      sencillo("ffprobe", ["-version"], "Instala FFmpeg (incluye ffprobe) y añádelo al PATH."),
      sencillo("pdftotext", ["-v"], "Instala poppler-utils (Windows: poppler for Windows) para leer PDF."),
    ]);
    let transcriptor: EstadoHerramientas["transcriptor"] = { disponible: false, motivo: "No hay transcriptor local: instala whisper.cpp (whisper-cli) con un modelo ggml y define NEXUS_WHISPER_MODELO, o openai-whisper (whisper)." };
    const modelo = String(env.NEXUS_WHISPER_MODELO ?? "").trim();
    if (await existe("whisper-cli", ["-h"])) {
      transcriptor = modelo ? { disponible: true, tipo: "whisper-cli", ruta: "whisper-cli", modelo } : { disponible: false, tipo: "whisper-cli", motivo: "Se encontró whisper-cli, pero falta el modelo: define NEXUS_WHISPER_MODELO con la ruta de un modelo ggml." };
    } else if (await existe("whisper", ["--help"])) {
      transcriptor = { disponible: true, tipo: "whisper", ruta: "whisper" };
    }
    return { ffmpeg, ffprobe, pdftotext, transcriptor };
  }
  return {
    ejecutar,
    async estado(forzar = false): Promise<EstadoHerramientas> {
      if (!forzar && cache && ahora() - cache.en < cacheMs) return cache.v;
      const v = await detectar();
      cache = { en: ahora(), v };
      return v;
    },
  };
}
export type Herramientas = ReturnType<typeof crearHerramientas>;

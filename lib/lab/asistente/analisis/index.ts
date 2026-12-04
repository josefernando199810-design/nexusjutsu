// Analizador local de adjuntos del asistente: despacha por tipo a un procesador (imagen/vídeo/audio → medios.ts; pdf/word/excel →
// documentos.ts; texto/código/json/workflow/zip → texto.ts). Resultado SIEMPRE acotado (MAX_RESUMEN) y marcado como no confiable al
// entrar al contexto (quien lo use debe envolverlo con wrapUntrusted de prompts/seguridad.ts). Un fallo inesperado nunca tumba el
// turno: devuelve estado «error» con un motivo genérico. Herramientas, visión y árbitro se inyectan (pruebas con falsos/reales).
import { crearHerramientas, type Herramientas } from "./herramientas.ts";
import { analizarDocx, analizarOffice97, analizarPdf, analizarXlsx } from "./documentos.ts";
import { analizarAudio, analizarImagen, analizarVideo } from "./medios.ts";
import { analizarTexto, analizarWorkflowAdjunto, analizarZipAdjunto, type DepsWorkflow } from "./texto.ts";
import { MAX_RESUMEN, recortar, type EntradaAnalisis, type PesadoConContexto, type Progreso, type ResultadoAnalisis } from "./tipos.ts";
import type { Vision } from "./vision.ts";
import { readFile } from "node:fs/promises";

import type { EjecutarPesado } from "./tipos.ts";
export type { ResultadoAnalisis, EntradaAnalisis, Progreso, EjecutarPesado, EstadoAnalisis, PesadoConContexto } from "./tipos.ts";
export { POSPUESTO, MAX_RESUMEN } from "./tipos.ts";

export type DepsAnalizador = DepsWorkflow & {
  herramientas?: Herramientas;
  vision: () => Promise<Vision | null>;
  pesado?: PesadoConContexto;
  /** whisper-cli sin GPU (bandera `-ng`); coherente con la clase «cpu» del motor `whisper` del gestor. */
  whisperSinGpu?: () => boolean;
};

export function crearAnalizador(deps: DepsAnalizador) {
  const herramientas = deps.herramientas ?? crearHerramientas();
  const pesadoDep: PesadoConContexto = deps.pesado ?? (async (_et, fn) => fn());
  return {
    herramientas,
    async analizar(e: EntradaAnalisis, progreso: Progreso = () => {}, signal?: AbortSignal): Promise<ResultadoAnalisis> {
      const m = { herramientas, vision: deps.vision, whisperSinGpu: deps.whisperSinGpu?.() === true, pesado: (<T,>(et: string, fn: () => Promise<T>) => pesadoDep(et, fn, { progreso, signal })) as EjecutarPesado, progreso, signal };
      try {
        let r: ResultadoAnalisis;
        switch (e.formato.tipo) {
          case "imagen": r = await analizarImagen(e, m); break;
          case "video": r = await analizarVideo(e, m); break;
          case "audio": r = await analizarAudio(e, m); break;
          case "pdf": r = await analizarPdf(e.ruta, herramientas, signal); break;
          case "word": r = e.formato.formato === "docx" ? analizarDocx(new Uint8Array(await readFile(e.ruta))) : analizarOffice97("Word"); break;
          case "excel": r = e.formato.formato === "xlsx" ? analizarXlsx(new Uint8Array(await readFile(e.ruta))) : analizarOffice97("Excel"); break;
          case "workflow": r = await analizarWorkflowAdjunto(e, deps); break;
          case "zip": r = await analizarZipAdjunto(e); break;
          case "texto": case "json": case "codigo": r = await analizarTexto(e); break;
          default: r = { estado: "no-disponible", resumen: "Archivo adjunto de un tipo sin análisis local.", motivo: "No hay análisis para este tipo de archivo." };
        }
        progreso(1);
        return { ...r, resumen: recortar(r.resumen, MAX_RESUMEN) };
      } catch (x) {
        if (signal?.aborted) return { estado: "error", resumen: "Análisis cancelado.", motivo: "Cancelado." };
        return { estado: "error", resumen: "No se pudo analizar el archivo.", motivo: `Error al analizar: ${(x as Error)?.message?.slice(0, 120) ?? "desconocido"}` };
      }
    },
  };
}
export type Analizador = ReturnType<typeof crearAnalizador>;

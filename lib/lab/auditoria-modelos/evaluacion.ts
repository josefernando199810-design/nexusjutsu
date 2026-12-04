// Hoja de EVALUACIÓN VISUAL (la hace una persona o Codex mirando la evidencia): plantilla Markdown + JSON editable. Es independiente de
// las métricas objetivas del motor: aquí solo se anotan puntuaciones 0–10 y notas; el clasificador las lee de evaluaciones.json.
import { join } from "node:path";
import { escribirJsonAtomico, leerJson } from "./fsutil.ts";
import type { RegistroResultado } from "./motor.ts";

export const CRITERIOS_POR_FUNCION: Readonly<Record<string, readonly string[]>> = {
  "texto-imagen": ["fidelidad al prompt", "anatomía y manos", "artefactos", "textura y detalle", "coherencia de composición"],
  "imagen-imagen": ["respeto a la imagen base", "cambio pedido aplicado", "artefactos"],
  edicion: ["instrucción cumplida", "resto de la imagen intacto", "artefactos"],
  lora: ["efecto del LoRA visible", "base no degradada", "artefactos"],
  "texto-video": ["fidelidad al prompt", "coherencia temporal", "movimiento natural", "artefactos"],
  "imagen-video": ["fidelidad a la imagen", "coherencia temporal", "movimiento natural"],
  "intercambio-movimiento": ["movimiento transferido", "identidad conservada", "coherencia temporal"],
  segmentacion: ["máscara precisa", "bordes"], seguimiento: ["identidad mantenida", "deriva"], restauracion: ["detalle recuperado", "artefactos"],
  escalado: ["nitidez", "artefactos", "fidelidad"], interpolacion: ["fluidez", "artefactos de fantasma"], voz: ["inteligibilidad", "naturalidad"],
  asistente: ["corrección", "obediencia a la instrucción"], vision: ["descripción correcta", "detalles"], embeddings: ["separación semántica"], reranker: ["acierto relevante/irrelevante"],
};
export type Evaluacion = { modeloId: string; modeloNombre: string; casoId: string; funcion: string; evidencias: string[]; evaluador: string | null; puntuacion: number | null; criterios: Record<string, number | null>; notas: string };
export type FicheroEvaluaciones = { version: 1; instrucciones: string; evaluaciones: Evaluacion[] };
const INSTRUCCIONES = "Puntúa de 0 a 10 mirando las evidencias de cada fila (mismos prompt/semilla/parámetros para todos los modelos de la función). Rellena `puntuacion` (global) y opcionalmente `criterios`. No cambies modeloId/casoId. Una puntuación vacía (null) = sin evaluar → el modelo queda «Pendiente de evaluación».";

export const rutaEvaluaciones = (salida: string): string => join(salida, "evaluaciones.json");

/** Crea o ACTUALIZA la hoja conservando lo que ya se haya puntuado. Una fila por (modelo, caso) con fase de calidad OK (o rápida OK si no hay calidad). */
export async function generarHojaEvaluacion(salida: string, resultados: ReadonlyMap<string, RegistroResultado>): Promise<{ json: string; markdown: string; filas: number }> {
  const previo = await leerJson<FicheroEvaluaciones>(rutaEvaluaciones(salida), { version: 1, instrucciones: INSTRUCCIONES, evaluaciones: [] });
  const porClave = new Map(previo.evaluaciones.map((e) => [`${e.modeloId}|${e.casoId}`, e]));
  const mejor = new Map<string, RegistroResultado>();
  for (const r of resultados.values()) {
    if (r.estado !== "ok") continue;
    const k = `${r.modeloId}|${r.casoId}`; const p = mejor.get(k);
    if (!p || (r.fase === "calidad" && p.fase === "rapida")) mejor.set(k, r);
  }
  const filas: Evaluacion[] = [];
  for (const [k, r] of [...mejor].sort(([a], [b]) => a.localeCompare(b))) {
    const ya = porClave.get(k);
    filas.push({ modeloId: r.modeloId, modeloNombre: r.modeloNombre, casoId: r.casoId, funcion: r.funcion, evidencias: r.evidencias, evaluador: ya?.evaluador ?? null, puntuacion: ya?.puntuacion ?? null,
      criterios: ya?.criterios ?? Object.fromEntries((CRITERIOS_POR_FUNCION[r.funcion] ?? ["calidad general"]).map((c) => [c, null])), notas: ya?.notas ?? "" });
  }
  for (const [k, e] of porClave) if (!mejor.has(k)) filas.push(e); // no se pierde una evaluación cuya evidencia ya no está
  const fichero: FicheroEvaluaciones = { version: 1, instrucciones: INSTRUCCIONES, evaluaciones: filas };
  await escribirJsonAtomico(rutaEvaluaciones(salida), fichero);
  const md: string[] = ["# Hoja de evaluación visual", "", INSTRUCCIONES, "", "Edita `evaluaciones.json` (esta hoja es solo una vista).", ""];
  const porFuncion = new Map<string, Evaluacion[]>();
  for (const e of filas) porFuncion.set(e.funcion, [...(porFuncion.get(e.funcion) ?? []), e]);
  for (const [f, fs] of porFuncion) {
    md.push(`## ${f}`, "", `Criterios: ${(CRITERIOS_POR_FUNCION[f] ?? ["calidad general"]).join(", ")}`, "", "| Modelo | Caso | Puntuación (0–10) | Evidencia | Notas |", "| --- | --- | --- | --- | --- |");
    for (const e of fs) md.push(`| ${e.modeloNombre} | ${e.casoId} | ${e.puntuacion ?? ""} | ${e.evidencias.map((x) => `\`${x}\``).join("<br>") || "—"} | ${e.notas.replace(/\|/g, "/")} |`);
    md.push("");
  }
  return { json: rutaEvaluaciones(salida), markdown: md.join("\n"), filas: filas.length };
}

/** modeloId|funcion → puntuación media (solo las ya rellenadas). */
export async function cargarPuntuaciones(salida: string): Promise<Map<string, number>> {
  const f = await leerJson<FicheroEvaluaciones>(rutaEvaluaciones(salida), { version: 1, instrucciones: "", evaluaciones: [] });
  const acc = new Map<string, number[]>();
  for (const e of f.evaluaciones) if (typeof e.puntuacion === "number" && e.puntuacion >= 0 && e.puntuacion <= 10) acc.set(`${e.modeloId}|${e.funcion}`, [...(acc.get(`${e.modeloId}|${e.funcion}`) ?? []), e.puntuacion]);
  return new Map([...acc].map(([k, v]) => [k, v.reduce((a, b) => a + b, 0) / v.length]));
}

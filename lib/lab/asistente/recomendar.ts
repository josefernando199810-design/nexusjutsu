// Recomendación de modelos y LoRA para una tarea, con datos REALES (solo lectura): catálogo/recursos instalados, compatibilidad de
// familias (lora-base.ts) y el historial MEDIDO del propio usuario (experiencias: éxitos, fallos, duración mediana).
// Qué hace: filtra recursos instalados y no desactivados/incompatibles por tipo de tarea, ordena por coincidencia de estilo y por
// resultados reales, y para cada modelo lista los LoRA compatibles (misma arquitectura o familia compatible). No inventa nada: si no hay
// recursos de la tarea, lo dice. No decide ni instala: solo informa; usar uno exige un borrador que confirma el usuario.
// Sin verificar: calidad de la compatibilidad con archivos reales (la familia sale de la cabecera del archivo; ver skill modelos-lora).
import { compatibilidadFamilia } from "../modelos/lora-base.ts";
import { tokenizar } from "./conocimiento/texto.ts";

export type RecursoCatalogo = { id: string; name: string; kind: string; architecture: string | null; baseModel: string | null; capabilities: string[]; usage: string; inventory: string; memory?: { estimatedMB: number | null; measuredMB: number | null }; version?: string };
export type HistorialModelo = { exitos: number; fallos: number; duracionMedianaMs: number | null };
const KINDS_TAREA: Record<string, string[]> = {
  imagen: ["checkpoint", "diffusion-image"], "edicion-imagen": ["checkpoint", "diffusion-image"],
  video: ["diffusion-video"], "edicion-video": ["diffusion-video"], genjutsu: ["diffusion-video"],
  "texto-a-voz": ["audio"], audio: ["audio"],
};
const norm = (s: string | null) => (s ?? "").toLowerCase().replace(/[^a-z0-9.]+/g, "");
const instalado = (r: RecursoCatalogo) => (r.inventory === "instalado" || r.inventory === "verificado") && r.usage !== "desactivado" && r.usage !== "incompatible";

function compatibles(lora: RecursoCatalogo, base: RecursoCatalogo): boolean {
  const la = norm(lora.architecture), ba = norm(base.architecture);
  if (la && ba && (la === ba || compatibilidadFamilia(la, ba) > 0)) return true;
  return !!lora.baseModel && (norm(lora.baseModel) === norm(base.name) || norm(lora.baseModel) === norm(base.id));
}

export function recomendarModelos(entrada: {
  tarea: string; estilo?: string; limite: number; recursos: readonly RecursoCatalogo[];
  historial: (r: RecursoCatalogo) => HistorialModelo; vramTotalMB?: number | null;
}) {
  const kinds = KINDS_TAREA[entrada.tarea];
  if (!kinds) return { tarea: entrada.tarea, modelos: [], avisos: ["Tarea no reconocida."] };
  const avisos: string[] = [];
  const q = tokenizar(entrada.estilo ?? "");
  const afinidad = (r: RecursoCatalogo) => { if (!q.length) return 0; const t = new Set(tokenizar([r.name, r.architecture ?? "", ...r.capabilities].join(" "))); return q.filter((x) => t.has(x)).length; };
  const bases = entrada.recursos.filter((r) => kinds.includes(r.kind) && instalado(r));
  if (!bases.length) avisos.push(`No hay modelos instalados de este tipo (${kinds.join(" / ")}). No se recomienda ninguno: instalarlos es decisión del usuario.`);
  const loras = entrada.recursos.filter((r) => r.kind === "lora" && instalado(r));
  const filas = bases.map((r) => ({ r, h: entrada.historial(r), a: afinidad(r) })).sort((x, y) => y.a - x.a || y.h.exitos - x.h.exitos || x.h.fallos - y.h.fallos || x.r.name.localeCompare(y.r.name)).slice(0, entrada.limite);
  const modelos = filas.map(({ r, h, a }) => {
    const mem = r.memory?.measuredMB ?? r.memory?.estimatedMB ?? null;
    const aviso = mem !== null && entrada.vramTotalMB && mem > entrada.vramTotalMB ? `Necesita ~${mem} MB (${r.memory?.measuredMB ? "medido" : "estimado"}) y la GPU tiene ${entrada.vramTotalMB} MB: puede no caber sin descarga a RAM.` : null;
    return {
      id: r.id, nombre: r.name, tipo: r.kind, arquitectura: r.architecture, etiquetas: r.capabilities.slice(0, 12), estado: r.usage, coincideEstilo: a > 0,
      memoriaMB: mem === null ? null : { valor: mem, origen: r.memory?.measuredMB ? "medido" : "estimado" },
      historialUsuario: { completados: h.exitos, fallidos: h.fallos, duracionMedianaMs: h.duracionMedianaMs },
      loraCompatibles: loras.filter((l) => compatibles(l, r)).sort((x, y) => afinidad(y) - afinidad(x) || x.name.localeCompare(y.name)).slice(0, 8).map((l) => ({ id: l.id, nombre: l.name, arquitectura: l.architecture, etiquetas: l.capabilities.slice(0, 8) })),
      ...(aviso ? { aviso } : {}),
    };
  });
  if (modelos.length && q.length && !modelos.some((m) => m.coincideEstilo)) avisos.push(`Ningún modelo declara el estilo «${entrada.estilo}» en sus etiquetas: el orden es por resultados reales y nombre.`);
  avisos.push("La compatibilidad LoRA ↔ base se deduce de la familia declarada y no está verificada con ejecuciones reales salvo lo que muestre el historial.");
  return { tarea: entrada.tarea, modelos, avisos };
}

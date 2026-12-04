// Fase 9 (prioridad 5) — «Crear imagen»: plan PURO que une variantes por lote con semillas registradas, resolución válida
// por arquitectura, prompt negativo según arquitectura, referencias @n con papel → técnica (consultando un catálogo
// INYECTADO, nunca inventando disponibilidad), la selección de modelo/LoRA/workflow y el refinado secuencial.
// Depende al integrarse de: lib/lab/seleccion/planificador.ts (se recibe su PlanSeleccion ya calculado; aquí solo se importan
// tipos), lib/lab/edicion/imagen.ts (planRefinement/validateImageRequest), imagen-arquitectura.ts, y del motor ComfyUI
// (el catálogo de técnicas debe salir de los nodos/modelos realmente instalados).
// Falta verificar: ejecución real (sin GPU ni modelos aquí), nombres reales de las técnicas en el motor, calidad visual.
import type { PlanSeleccion, Tarea } from "../seleccion/planificador.ts";
import {
  PERFILES, derivarSemillas, estimarMemoriaEtapa, normalizarArquitectura, resolverNegativo, resolucionParaAspecto, validarDimensiones,
  type Arquitectura, type EstimacionMemoria, type NegativoResuelto, type VarianteSemilla,
} from "./imagen-arquitectura.ts";
import {
  planRefinement, validateImageRequest,
  type Capabilities, type ImageAccess, type ImageReference, type ImageRequest, type RefinementPlan, type ReferenceRole,
} from "./imagen.ts";

export type Tecnica =
  | "pulid" | "instantid" | "ip-adapter-face" | "ip-adapter" | "redux"
  | "controlnet-pose" | "controlnet-depth" | "controlnet-canny";
export type RolCapacidad = "identidad" | "estilo" | "composicion" | "objeto";
/** Catálogo inyectado: lo que el equipo realmente tiene instalado, por arquitectura. */
export type CatalogoTecnicas = { disponibles: { tecnica: Tecnica; arquitecturas: Arquitectura[] }[] };

const ROL_A_CAPACIDAD: Record<ReferenceRole, RolCapacidad> = {
  personaje: "identidad", estilo: "estilo", pose: "composicion", fondo: "composicion", objeto: "objeto", otro: "objeto",
};
/** Orden de preferencia (etiquetas de capacidad, no promesas de disponibilidad). */
const PREFERENCIA: Record<ReferenceRole, Tecnica[]> = {
  personaje: ["pulid", "instantid", "ip-adapter-face"],
  estilo: ["ip-adapter", "redux"],
  pose: ["controlnet-pose"],
  fondo: ["controlnet-depth", "controlnet-canny", "ip-adapter"],
  objeto: ["ip-adapter", "redux"],
  otro: ["ip-adapter", "redux"],
};

export type ReferenciaMapeada = {
  indice: number; rol: ReferenceRole; rolCapacidad: RolCapacidad;
  tecnica: Tecnica | null; estado: "disponible" | "no disponible"; motivo: string;
};
export function mapearReferencias(refs: ImageReference[], arq: Arquitectura, catalogo: CatalogoTecnicas): ReferenciaMapeada[] {
  return refs.map((r) => {
    const pref = PREFERENCIA[r.role] ?? PREFERENCIA.otro;
    const elegida = pref.find((t) => catalogo.disponibles.some((d) => d.tecnica === t && d.arquitecturas.includes(arq)));
    const base = { indice: r.index, rol: r.role, rolCapacidad: ROL_A_CAPACIDAD[r.role] ?? "objeto" };
    if (elegida) return { ...base, tecnica: elegida, estado: "disponible" as const, motivo: `@${r.index} (${r.role}) se aplicará con ${elegida}.` };
    return { ...base, tecnica: null, estado: "no disponible" as const, motivo: `@${r.index} (${r.role}): ninguna de estas técnicas está instalada para ${PERFILES[arq].nombre}: ${pref.join(", ")}. La referencia no se usará.` };
  });
}

export type OpcionesCrear = {
  aspecto: string | number;
  megapixeles?: number;
  variantes?: number; // 1..16 (por defecto 1)
  /** La semilla base la genera el servidor (esta función es pura) y se registra. */
  semillaBase: number;
  negativo?: string;
};
export type EntradaCrear = {
  req: ImageRequest; opciones: OpcionesCrear; caps: Capabilities; access: ImageAccess;
  catalogo: CatalogoTecnicas; seleccion: PlanSeleccion;
};
export type VarianteRegistrada = VarianteSemilla & { directorio: string };
export type PlanCrear = {
  ok: true;
  arquitectura: Arquitectura;
  width: number; height: number;
  negativo: NegativoResuelto;
  variantes: VarianteRegistrada[];
  referencias: ReferenciaMapeada[];
  refinado: RefinementPlan;
  memoria: EstimacionMemoria[];
  /** Pico por etapa: las etapas se ejecutan en secuencia con descarga entre ellas, así que el pico es el máximo, no la suma. */
  picoVramMB: number;
  registroSeleccion: string[];
  avisos: string[];
};
export type PlanCrearFallo = { ok: false; errores: string[]; avisos: string[] };

/** Traduce la petición a la tarea que consume planificarSeleccion (para quien la llame antes de este plan). */
export function tareaDesdePeticion(req: ImageRequest): Tarea {
  const caps: string[] = [];
  if ((req.references ?? []).some((r) => r.role === "personaje")) caps.push("identidad");
  if (req.quality !== "Normal") caps.push("detalle");
  return { tipo: req.sourceImageId ? "edicion" : "imagen", capacidades: caps, estilo: req.style, etapa: "base", texto: req.prompt };
}

export function planificarCrearImagen(e: EntradaCrear): PlanCrear | PlanCrearFallo {
  const errores: string[] = [], avisos: string[] = [];
  if (e.req.sourceImageId) errores.push("Esto es «Crear imagen»: para editar una imagen existente usa el plan de edición.");
  errores.push(...validateImageRequest(e.req, e.access));
  if (!e.seleccion.ok || !e.seleccion.modelo) errores.push(...(e.seleccion.bloqueos.length ? e.seleccion.bloqueos : ["No hay modelo utilizable para crear la imagen."]));
  const arq = normalizarArquitectura(e.seleccion.modelo?.resource.architecture);
  if (e.seleccion.modelo && !arq) errores.push(`No se reconoce la arquitectura del modelo (${e.seleccion.modelo.resource.architecture ?? "sin dato"}); no se puede calcular una resolución válida.`);
  const semillas = derivarSemillas(e.opciones.semillaBase, e.opciones.variantes ?? 1);
  if ("error" in semillas) errores.push(semillas.error);
  if (errores.length || !arq || "error" in semillas) return { ok: false, errores: [...new Set(errores)], avisos };

  let width: number, height: number;
  if (e.req.width !== undefined && e.req.height !== undefined) {
    width = e.req.width; height = e.req.height;
    errores.push(...validarDimensiones(arq, width, height));
  } else if (e.req.width !== undefined || e.req.height !== undefined) {
    errores.push("Indica ancho y alto a la vez, o solo la relación de aspecto.");
    width = 0; height = 0;
  } else {
    const r = resolucionParaAspecto(arq, e.opciones.aspecto, e.opciones.megapixeles);
    if ("error" in r) { errores.push(r.error); width = 0; height = 0; } else { width = r.width; height = r.height; avisos.push(...r.avisos); }
  }
  if (errores.length) return { ok: false, errores, avisos };

  const negativo = resolverNegativo(arq, e.opciones.negativo);
  avisos.push(...negativo.avisos);
  const referencias = mapearReferencias(e.req.references ?? [], arq, e.catalogo);
  for (const r of referencias) if (r.estado === "no disponible") avisos.push(r.motivo);
  avisos.push(...e.seleccion.avisos);

  const refinado = planRefinement({ ...e.req, width, height }, e.caps, e.access);
  if (!refinado.ok) return { ok: false, errores: refinado.errors, avisos };

  const pesos = e.seleccion.modelo!.resource.memory.measuredMB ?? e.seleccion.modelo!.resource.memory.estimatedMB;
  const nLoras = e.seleccion.loras.length;
  const memoria = refinado.stages.filter((s) => s.status === "disponible").map((s) =>
    estimarMemoriaEtapa(arq, `${s.order}-${s.kind}`, width * height, {
      pesosMB: s.kind === "verificacion" ? 500 : pesos, loras: s.kind === "base" ? nLoras : 0, ampliacion: s.kind === "ampliacion",
    }));
  avisos.push("Las cifras de memoria son ESTIMADAS (heurística), no medidas.");
  if ((e.opciones.variantes ?? 1) > 1) avisos.push("Las variantes se generan una tras otra (lote secuencial) para no multiplicar la memoria.");
  return {
    ok: true, arquitectura: arq, width, height, negativo,
    variantes: semillas.map((s) => ({ ...s, directorio: `variante-${String(s.indice + 1).padStart(2, "0")}` })),
    referencias, refinado, memoria, picoVramMB: Math.max(0, ...memoria.map((m) => m.vramMB)),
    registroSeleccion: e.seleccion.registro, avisos: [...new Set(avisos)],
  };
}

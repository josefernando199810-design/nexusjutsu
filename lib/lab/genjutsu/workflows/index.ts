/*
 * Genjutsu Control · plantillas de workflows (formato API de ComfyUI) y su validación contra /object_info.
 *
 * Qué hace: carga las plantillas JSON versionadas de esta carpeta (una por etapa/variante; manifiesto.json las describe con sus nodos,
 * paquetes y modelos «a confirmar en el PC»), sustituye los marcadores `{{x}}` (un campo que es SOLO el marcador conserva el tipo del valor:
 * número, booleano…) y valida el grafo contra el /object_info del ComfyUI conectado ANTES de enviarlo:
 *   - clase de nodo ausente  -> «falta el nodo X del paquete Y (repo)»  (la etapa queda bloqueada, nunca simulada);
 *   - entrada obligatoria que la plantilla no define -> se rellena SOLO con el valor por defecto que declara el propio nodo; si no lo
 *     hay, bloqueo con el motivo (no se inventa ningún valor);
 *   - valor de una lista (modelo/archivo) que no está entre las opciones instaladas -> «falta el modelo …» con las opciones disponibles.
 * Depende de: ./nodos.ts (esquemas verificados). Sin verificar: ejecución real en ComfyUI (GPU, pendiente de Codex).
 */
import { readFileSync } from "node:fs";
import { NODO_POR_CLASE } from "./nodos.ts";

export type NodoGrafo = { class_type: string; inputs: Record<string, unknown> };
export type GrafoApi = Record<string, NodoGrafo>;
export type Valores = Record<string, string | number | boolean>;

export type NodoManifiesto = { clase: string; paquete: string; repo: string; rama: string; archivo: string };
export type ModeloManifiesto = { categoria: string; carpeta: string; nombres: string[]; descargaAuto: boolean; estado: string };
export type WorkflowManifiesto = { id: string; version: string; archivo: string; etapa: string; titulo: string; variante: string; nodos: NodoManifiesto[]; marcadores: string[]; modelos: ModeloManifiesto[]; salidas: string[]; notas: string[] };
export type Manifiesto = { version: 1; actualizado: string; nota: string; workflows: WorkflowManifiesto[] };

const AQUI = new URL("./", import.meta.url);
let cacheManifiesto: Manifiesto | null = null;
const ID = /^[a-z0-9_]{1,64}$/;

export function leerManifiesto(): Manifiesto {
  cacheManifiesto ??= JSON.parse(readFileSync(new URL("manifiesto.json", AQUI), "utf8")) as Manifiesto;
  return cacheManifiesto;
}
export function idsDePlantillas(): string[] { return leerManifiesto().workflows.map((w) => w.id); }

/** Plantilla cruda (con marcadores). Copia nueva en cada llamada. */
export function cargarPlantilla(id: string): GrafoApi {
  if (!ID.test(id) || !leerManifiesto().workflows.some((w) => w.id === id)) throw new Error(`No existe la plantilla de workflow «${id}».`);
  return JSON.parse(readFileSync(new URL(`${id}.json`, AQUI), "utf8")) as GrafoApi;
}

const MARCADOR_ENTERO = /^\{\{([a-z0-9_]{1,40})\}\}$/;
const MARCADOR_EN_TEXTO = /\{\{([a-z0-9_]{1,40})\}\}/g;

/** Sustituye los marcadores. Lanza si falta algún valor o queda un marcador sin resolver. */
export function renderizarPlantilla(grafo: GrafoApi, valores: Valores): GrafoApi {
  const g = structuredClone(grafo);
  for (const [id, n] of Object.entries(g)) {
    for (const [k, v] of Object.entries(n.inputs)) {
      if (typeof v !== "string") continue;
      const entero = MARCADOR_ENTERO.exec(v);
      if (entero) {
        if (!(entero[1] in valores)) throw new Error(`Falta el valor «${entero[1]}» para el nodo ${id} (${n.class_type}), entrada «${k}».`);
        n.inputs[k] = valores[entero[1]];
        continue;
      }
      n.inputs[k] = v.replace(MARCADOR_EN_TEXTO, (_m, x: string) => {
        if (!(x in valores)) throw new Error(`Falta el valor «${x}» para el nodo ${id} (${n.class_type}), entrada «${k}».`);
        return String(valores[x]);
      });
    }
  }
  return g;
}

const esObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const esEnlace = (v: unknown): boolean => Array.isArray(v) && v.length === 2 && typeof v[0] === "string" && typeof v[1] === "number";

/** Opciones de un combo en /object_info (lista clásica o ["COMBO", {options}]); null si la entrada no es un combo. */
export function opcionesDeCombo(spec: unknown): unknown[] | null {
  if (!Array.isArray(spec) || spec.length === 0) return null;
  if (Array.isArray(spec[0])) return spec[0] as unknown[];
  if (spec[0] === "COMBO" && esObj(spec[1]) && Array.isArray(spec[1].options)) return spec[1].options as unknown[];
  return null;
}
function defectoDe(spec: unknown): { hay: boolean; valor?: unknown } {
  if (!Array.isArray(spec)) return { hay: false };
  const o = spec[1];
  if (esObj(o) && o.default !== undefined) return { hay: true, valor: o.default };
  return { hay: false };
}

export type ResultadoValidacion = { grafo: GrafoApi; avisos: string[]; bloqueos: string[] };

/**
 * Valida (y completa) un grafo ya renderizado contra el /object_info de ComfyUI. `bloqueos` vacío = se puede enviar. No muta la entrada.
 * `avisos` lista lo que se rellenó con el valor por defecto del propio nodo.
 */
export function validarContraObjectInfo(grafoEntrada: GrafoApi, info: Record<string, unknown>): ResultadoValidacion {
  const grafo = structuredClone(grafoEntrada);
  const avisos: string[] = [], bloqueos: string[] = [];
  const faltan = new Map<string, string>();
  for (const [id, n] of Object.entries(grafo)) {
    const esq = info[n.class_type];
    if (!esObj(esq) || !esObj(esq.input)) {
      const v = NODO_POR_CLASE.get(n.class_type);
      faltan.set(n.class_type, v ? `falta el nodo «${n.class_type}» del paquete ${v.paquete} (${v.repo})` : `falta el nodo «${n.class_type}» en ComfyUI (paquete sin identificar)`);
      continue;
    }
    const req = esObj(esq.input.required) ? esq.input.required : {};
    const opt = esObj(esq.input.optional) ? esq.input.optional : {};
    const archivos = new Set(NODO_POR_CLASE.get(n.class_type)?.entradasArchivo ?? []);
    for (const [k, spec] of Object.entries(req)) {
      if (k in n.inputs) continue;
      const d = defectoDe(spec);
      const lista = opcionesDeCombo(spec);
      if (d.hay) { n.inputs[k] = d.valor; avisos.push(`Nodo ${id} (${n.class_type}): «${k}» no estaba en la plantilla; se usa el valor por defecto del nodo instalado (${JSON.stringify(d.valor)}).`); }
      else if (lista && lista.length > 0 && !archivos.has(k) && lista.length === 1) { n.inputs[k] = lista[0]; avisos.push(`Nodo ${id} (${n.class_type}): «${k}» solo admite «${String(lista[0])}».`); }
      else bloqueos.push(`la versión instalada de «${n.class_type}» exige la entrada «${k}», que la plantilla no define y el nodo no trae valor por defecto (nodo ${id})`);
    }
    for (const [k, v] of Object.entries(n.inputs)) {
      if (esEnlace(v) || archivos.has(k)) continue;
      const spec = k in req ? req[k] : opt[k];
      const lista = opcionesDeCombo(spec);
      if (!lista) continue;
      if (lista.length === 0) { bloqueos.push(`falta el modelo/archivo para «${k}» del nodo «${n.class_type}»: ComfyUI no tiene ninguna opción instalada (nodo ${id})`); continue; }
      if (!lista.some((o) => o === v)) {
        const ver = lista.slice(0, 8).map(String).join(", ") + (lista.length > 8 ? ` … (${lista.length} en total)` : "");
        bloqueos.push(`falta el modelo/valor «${String(v)}» para «${k}» del nodo «${n.class_type}»: ComfyUI ofrece ${ver} (nodo ${id})`);
      }
    }
  }
  bloqueos.unshift(...faltan.values());
  return { grafo, avisos, bloqueos };
}

/** Comprueba la forma del grafo: cada enlace apunta a un nodo existente y a una salida que el nodo tiene (con los esquemas dados). */
export function comprobarEnlaces(grafo: GrafoApi, info: Record<string, unknown>): string[] {
  const errores: string[] = [];
  for (const [id, n] of Object.entries(grafo)) {
    for (const [k, v] of Object.entries(n.inputs)) {
      if (!esEnlace(v)) continue;
      const [dest, slot] = v as [string, number];
      const o = grafo[dest];
      if (!o) { errores.push(`El nodo ${id} («${k}») apunta al nodo inexistente ${dest}.`); continue; }
      const sal = esObj(info[o.class_type]) && Array.isArray((info[o.class_type] as Record<string, unknown>).output) ? ((info[o.class_type] as { output: unknown[] }).output) : null;
      if (sal && slot >= sal.length) errores.push(`El nodo ${id} («${k}») usa la salida ${slot} de ${o.class_type}, que solo tiene ${sal.length}.`);
    }
  }
  return errores;
}

/** Clases de nodo que usa un grafo. */
export function clasesDe(grafo: GrafoApi): string[] { return [...new Set(Object.values(grafo).map((n) => n.class_type))]; }

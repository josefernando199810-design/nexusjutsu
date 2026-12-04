// Conversión de workflows de ComfyUI del formato VISUAL (el que guarda la interfaz: nodes[]/links[]) al formato API
// ({id: {class_type, inputs}}), que es el que acepta POST /prompt.
// Qué hace (como graphToPrompt de la interfaz de ComfyUI): omite notas y nodos silenciados (mode 2); resuelve Reroute y
// nodos en bypass (mode 4) siguiendo su entrada del mismo tipo; sustituye PrimitiveNode por su valor literal; asigna
// widgets_values a los nombres de entrada en el ORDEN del esquema /object_info, saltando el valor extra de
// «control_after_generate» de seed/noise_seed. Un widget convertido en entrada y enlazado toma el enlace.
// Necesita el esquema (/object_info): sin él no se puede saber qué nombre tiene cada widget → error claro, no se inventa.
// No admite subgrafos (definitions.subgraphs) ni nodos de grupo: se informa como error.
// Sin verificar: workflows reales de nodos personalizados con widgets dinámicos (p. ej. VHS con widgets_values objeto se
// asigna por nombre; otros casos pueden diferir) y versiones de ComfyUI posteriores a las del contrato.
import { esObjeto } from "./formato.ts";
import type { EsquemaNodos } from "./validar.ts";

type NodoVisual = { id: number | string; type: string; mode?: number; inputs?: { name: string; type?: string; link: number | null; widget?: { name: string } }[]; outputs?: { name?: string; type?: string; links?: number[] | null }[]; widgets_values?: unknown[] | Record<string, unknown> };
type Enlace = { id: number; origen: string; slot: number; destino: string; slotDestino: number; tipo: string };
export type ResultadoConversion = { ok: true; api: Record<string, { class_type: string; inputs: Record<string, unknown>; _meta?: { title: string } }>; avisos: string[] } | { ok: false; errores: string[] };

const VIRTUALES = new Set(["Note", "MarkdownNote", "PrimitiveNode", "Reroute"]);
const TIPOS_WIDGET = new Set(["INT", "FLOAT", "STRING", "BOOLEAN", "COMBO"]);
const MAX_SALTOS = 256;

const esWidget = (spec: unknown): boolean => Array.isArray(spec) && (Array.isArray(spec[0]) || (typeof spec[0] === "string" && TIPOS_WIDGET.has(spec[0])));
const conControl = (nombre: string, spec: unknown) => {
  const op = Array.isArray(spec) && esObjeto(spec[1]) ? spec[1] : {};
  if (op.control_after_generate !== undefined) return Boolean(op.control_after_generate);
  return (nombre === "seed" || nombre === "noise_seed") && Array.isArray(spec) && spec[0] === "INT";
};

function leerEnlaces(links: unknown[]): Map<number, Enlace> {
  const m = new Map<number, Enlace>();
  for (const l of links) {
    if (Array.isArray(l) && l.length >= 5) m.set(Number(l[0]), { id: Number(l[0]), origen: String(l[1]), slot: Number(l[2]), destino: String(l[3]), slotDestino: Number(l[4]), tipo: String(l[5] ?? "*") });
    else if (esObjeto(l) && "origin_id" in l) m.set(Number(l.id), { id: Number(l.id), origen: String(l.origin_id), slot: Number(l.origin_slot), destino: String(l.target_id), slotDestino: Number(l.target_slot), tipo: String(l.type ?? "*") });
  }
  return m;
}

export function convertirVisualAApi(grafo: unknown, esquema: EsquemaNodos | undefined): ResultadoConversion {
  if (!esObjeto(grafo) || !Array.isArray(grafo.nodes) || !Array.isArray(grafo.links)) return { ok: false, errores: ["No es un workflow en formato visual (faltan nodes/links)."] };
  if (!esquema || !Object.keys(esquema).length) return { ok: false, errores: ["Para convertir hace falta el esquema de nodos de ComfyUI (/object_info): arranca ComfyUI y vuelve a intentarlo."] };
  const defs = esObjeto(grafo.definitions) ? grafo.definitions : null;
  if (defs && Array.isArray(defs.subgraphs) && defs.subgraphs.length) return { ok: false, errores: ["El workflow usa subgrafos: no se admiten en este conversor. Expórtalo desde ComfyUI con «Export (API)»."] };

  const nodos = new Map<string, NodoVisual>();
  for (const n of grafo.nodes as unknown[]) if (esObjeto(n) && (typeof n.id === "number" || typeof n.id === "string") && typeof n.type === "string") nodos.set(String(n.id), n as unknown as NodoVisual);
  const enlaces = leerEnlaces(grafo.links as unknown[]);
  const errores: string[] = [];
  const avisos: string[] = [];

  /** Sigue un enlace hasta un nodo real (saltando Reroute y bypass). null si acaba en nada (entrada sin conectar). */
  function origenReal(linkId: number): { nodo: string; slot: number } | { primitivo: unknown } | null {
    let l = enlaces.get(linkId);
    for (let saltos = 0; l && saltos < MAX_SALTOS; saltos++) {
      const n = nodos.get(l.origen);
      if (!n) return null;
      if (n.type === "PrimitiveNode") return { primitivo: Array.isArray(n.widgets_values) ? n.widgets_values[0] : undefined };
      if (n.mode === 2) return null; // silenciado: su salida no existe
      if (n.type === "Reroute" || n.mode === 4) {
        // Como graphToPrompt: Reroute → su única entrada; bypass → la entrada con el mismo índice que la salida si es del
        // tipo, si no la primera del tipo; si esa está desconectada, la entrada queda sin conectar.
        const tipo = n.outputs?.[l.slot]?.type ?? l.tipo;
        const ins = n.inputs ?? [];
        const ent = n.type === "Reroute" ? ins[0] : ins[l.slot]?.type === tipo ? ins[l.slot] : ins.find((i) => i.type === tipo);
        if (!ent || ent.link == null) return null;
        l = enlaces.get(ent.link);
        continue;
      }
      return { nodo: l.origen, slot: l.slot };
    }
    if (l) errores.push("Ciclo de Reroute/bypass demasiado largo.");
    return null;
  }

  const api: Record<string, { class_type: string; inputs: Record<string, unknown>; _meta?: { title: string } }> = {};
  for (const [id, n] of nodos) {
    if (VIRTUALES.has(n.type) || n.mode === 2 || n.mode === 4) continue;
    const def = esquema[n.type];
    if (!def) { errores.push(`Nodo ${id} (${n.type}): no está en el esquema de ComfyUI (¿nodo personalizado sin instalar?).`); continue; }
    const specs: [string, unknown][] = [...Object.entries(def.input?.required ?? {}), ...Object.entries(def.input?.optional ?? {})];
    const inputs: Record<string, unknown> = {};
    // 1) Widgets por orden del esquema (o por nombre si widgets_values es un objeto).
    const wv = n.widgets_values;
    if (esObjeto(wv)) {
      for (const [nombre, spec] of specs) if (esWidget(spec) && nombre in wv) inputs[nombre] = wv[nombre];
    } else if (Array.isArray(wv)) {
      let k = 0;
      for (const [nombre, spec] of specs) {
        if (!esWidget(spec)) continue;
        if (k >= wv.length) break;
        inputs[nombre] = wv[k++];
        if (conControl(nombre, spec) && typeof wv[k] === "string" && /^(fixed|increment|decrement|randomize)$/.test(wv[k] as string)) k++;
      }
      if (k < wv.length) avisos.push(`Nodo ${id} (${n.type}): sobran ${wv.length - k} valores de widget (versión distinta del nodo); revisa el resultado.`);
    }
    // 2) Entradas enlazadas (también widgets convertidos en entrada).
    for (const ent of n.inputs ?? []) {
      const nombre = ent.widget?.name ?? ent.name;
      if (ent.link == null) continue;
      const o = origenReal(ent.link);
      if (!o) { if (!ent.widget) delete inputs[nombre]; continue; }
      if ("primitivo" in o) { if (o.primitivo !== undefined) inputs[nombre] = o.primitivo; continue; }
      inputs[nombre] = [o.nodo, o.slot];
    }
    for (const [nombre, spec] of Object.entries(def.input?.required ?? {})) {
      if (!(nombre in inputs)) (esWidget(spec) ? avisos : errores).push(`Nodo ${id} (${n.type}): falta la entrada obligatoria «${nombre}».`);
    }
    const titulo = (n as { title?: unknown }).title;
    api[id] = { class_type: n.type, inputs, ...(typeof titulo === "string" ? { _meta: { title: titulo } } : {}) };
  }
  // Enlaces a nodos que no llegaron al resultado (p. ej. con errores) → error.
  for (const [id, nodo] of Object.entries(api)) for (const [k, v] of Object.entries(nodo.inputs)) {
    if (Array.isArray(v) && v.length === 2 && typeof v[0] === "string" && typeof v[1] === "number" && !api[v[0]]) errores.push(`Nodo ${id}: la entrada «${k}» apunta al nodo ${v[0]}, que no se pudo convertir.`);
  }
  if (!Object.keys(api).length) errores.push("No queda ningún nodo ejecutable tras la conversión.");
  return errores.length ? { ok: false, errores } : { ok: true, api, avisos };
}

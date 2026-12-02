// Utilidades puras para manipular grafos de ComfyUI en formato API (los de workflows/tools/*.api.json).
// Nada de aquí habla con ComfyUI: solo copia y modifica objetos.

export type Link = [string, number];
export type ApiNode = { class_type: string; inputs: Record<string, unknown>; _meta?: { title?: string } };
export type ApiGraph = Record<string, ApiNode>;

export const isLink = (value: unknown): value is Link =>
  Array.isArray(value) && value.length === 2 && typeof value[0] === "string" && typeof value[1] === "number";

export const cloneGraph = (graph: ApiGraph): ApiGraph => structuredClone(graph);

/** Nodos que producen un resultado (ComfyUI solo ejecuta lo que llega a uno de ellos). */
export const OUTPUT_CLASSES = new Set(["SaveImage", "SaveImageAdvanced", "SaveVideo", "SaveAnimatedWEBP", "SaveAudio", "PreviewImage", "PreviewAny", "MaskPreview", "SAM3_TrackPreview"]);
export const PREVIEW_CLASSES = new Set(["PreviewImage", "PreviewAny", "MaskPreview", "SAM3_TrackPreview"]);

export function ids(graph: ApiGraph, match: (node: ApiNode, id: string) => boolean): string[] {
  return Object.entries(graph).filter(([id, node]) => match(node, id)).map(([id]) => id);
}
export const byClass = (graph: ApiGraph, classType: string) => ids(graph, (node) => node.class_type === classType);
export const title = (node: ApiNode) => node._meta?.title ?? "";

/** Id del único nodo de esa clase (y título, si se da). Lanza si no hay exactamente uno: la plantilla cambió. */
export function only(graph: ApiGraph, classType: string, titleMatch?: RegExp): string {
  const found = ids(graph, (node) => node.class_type === classType && (!titleMatch || titleMatch.test(title(node))));
  if (found.length !== 1) throw new Error(`La plantilla no tiene exactamente un nodo ${classType}${titleMatch ? ` (${titleMatch})` : ""}: hay ${found.length}.`);
  return found[0];
}

export function node(graph: ApiGraph, id: string): ApiNode {
  const found = graph[id];
  if (!found) throw new Error(`La plantilla no tiene el nodo ${id}.`);
  return found;
}

/** Fija una entrada que ya existe en el nodo (si no existe, la plantilla no es la esperada). */
export function set(graph: ApiGraph, id: string, input: string, value: unknown): void {
  const target = node(graph, id);
  if (!(input in target.inputs)) throw new Error(`El nodo ${id} (${target.class_type}) no tiene la entrada ${input}.`);
  target.inputs[input] = value;
}

/** Quién consume cada nodo: id -> lista de [consumidor, entrada]. */
export function consumers(graph: ApiGraph): Map<string, [string, string][]> {
  const map = new Map<string, [string, string][]>();
  for (const [id, item] of Object.entries(graph)) {
    for (const [input, value] of Object.entries(item.inputs)) {
      if (isLink(value)) map.set(value[0], [...(map.get(value[0]) ?? []), [id, input]]);
    }
  }
  return map;
}

/** Borra nodos de salida y deja solo lo que alimenta a las salidas restantes. */
export function removeOutputs(graph: ApiGraph, outputIds: string[]): void {
  for (const id of outputIds) delete graph[id];
  prune(graph);
}

/** Quita los nodos que no llegan a ningún nodo de salida. Lanza si queda un enlace roto. */
export function prune(graph: ApiGraph): void {
  const keep = new Set<string>();
  const stack = Object.keys(graph).filter((id) => OUTPUT_CLASSES.has(graph[id].class_type));
  while (stack.length) {
    const id = stack.pop()!;
    if (keep.has(id) || !graph[id]) continue;
    keep.add(id);
    for (const value of Object.values(graph[id].inputs)) if (isLink(value)) stack.push(value[0]);
  }
  for (const id of Object.keys(graph)) if (!keep.has(id)) delete graph[id];
  assertLinks(graph);
}

export function assertLinks(graph: ApiGraph): void {
  for (const [id, item] of Object.entries(graph)) {
    for (const [input, value] of Object.entries(item.inputs)) {
      if (isLink(value) && !graph[value[0]]) throw new Error(`Enlace roto: ${id}.${input} apunta a ${value[0]}, que no existe.`);
    }
  }
}

/** Quita las previsualizaciones que nadie consume (no producen archivos útiles para la biblioteca). */
export function dropPreviews(graph: ApiGraph): void {
  const used = consumers(graph);
  removeOutputs(graph, ids(graph, (item, id) => PREVIEW_CLASSES.has(item.class_type) && !used.has(id)));
}

/** Copia un grupo de nodos (los que empiezan por `prefix:`) con otro prefijo, rehaciendo los enlaces internos. */
export function cloneGroup(graph: ApiGraph, prefix: string, newPrefix: string): Record<string, string> {
  const mapping: Record<string, string> = {};
  for (const id of Object.keys(graph)) if (id.startsWith(`${prefix}:`)) mapping[id] = `${newPrefix}:${id.slice(prefix.length + 1)}`;
  for (const [from, to] of Object.entries(mapping)) {
    const copy = structuredClone(graph[from]);
    for (const [input, value] of Object.entries(copy.inputs)) {
      if (isLink(value) && mapping[value[0]]) copy.inputs[input] = [mapping[value[0]], value[1]];
    }
    graph[to] = copy;
  }
  return mapping;
}

/** Sustituye todos los enlaces a `from` por enlaces a `to` (misma salida). */
export function relink(graph: ApiGraph, from: string, to: string): void {
  for (const item of Object.values(graph)) {
    for (const [input, value] of Object.entries(item.inputs)) if (isLink(value) && value[0] === from) item.inputs[input] = [to, value[1]];
  }
}

export function addNode(graph: ApiGraph, id: string, classType: string, inputs: Record<string, unknown>, nodeTitle?: string): string {
  if (graph[id]) throw new Error(`Ya existe el nodo ${id}.`);
  graph[id] = { class_type: classType, inputs, ...(nodeTitle ? { _meta: { title: nodeTitle } } : {}) };
  return id;
}

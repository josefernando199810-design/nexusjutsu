// Detección de formato y lectura segura de workflows JSON de ComfyUI (Fase 6.8).
// Qué hace: distingue "visual" (nodes[]/links[]), "api" ({id:{class_type,inputs}}) o "desconocido", y parsea JSON no fiable
// con límites (bytes, nodos, profundidad, valores) rechazando las claves __proto__ y constructor.
// Al integrarse: el inspector por lote de Codex debe llamar a analizarWorkflow() antes de cualquier otra cosa. Solo usa JS puro.
// Sin verificar: rendimiento con JSON de decenas de MB (los límites por defecto lo evitan) y grafos reales de otras versiones de ComfyUI.

export type Formato = "visual" | "api" | "desconocido";

export type Limites = { maxBytes: number; maxNodos: number; maxProfundidad: number; maxValores: number };

export const LIMITES_POR_DEFECTO: Limites = { maxBytes: 5 * 1024 * 1024, maxNodos: 5000, maxProfundidad: 64, maxValores: 500_000 };

export type Analisis = { ok: true; valor: unknown; formato: Formato } | { ok: false; error: string };

const CLAVES_PROHIBIDAS = new Set(["__proto__", "constructor"]);

export function esObjeto(valor: unknown): valor is Record<string, unknown> {
  return typeof valor === "object" && valor !== null && !Array.isArray(valor);
}

export function detectFormat(json: unknown): Formato {
  if (!esObjeto(json)) return "desconocido";
  if (Array.isArray(json.nodes) && Array.isArray(json.links)) return "visual";
  const valores = Object.values(json);
  if (valores.length > 0 && valores.every((nodo) => esObjeto(nodo) && typeof nodo.class_type === "string" && esObjeto(nodo.inputs))) return "api";
  return "desconocido";
}

// Recorrido iterativo (sin recursión) para no desbordar la pila con JSON muy anidado.
export function inspeccionarEstructura(valor: unknown, limites: Limites = LIMITES_POR_DEFECTO): { ok: true } | { ok: false; error: string } {
  const pila: Array<[unknown, number]> = [[valor, 1]];
  let total = 0;
  while (pila.length > 0) {
    const [actual, profundidad] = pila.pop()!;
    if (typeof actual !== "object" || actual === null) continue;
    if (profundidad > limites.maxProfundidad) return { ok: false, error: `El JSON supera la profundidad máxima permitida (${limites.maxProfundidad}).` };
    const hijos = Array.isArray(actual) ? actual : Object.keys(actual);
    if (!Array.isArray(actual)) {
      for (const clave of hijos as string[]) {
        if (CLAVES_PROHIBIDAS.has(clave)) return { ok: false, error: `El JSON contiene la clave prohibida "${clave}".` };
      }
    }
    total += hijos.length;
    if (total > limites.maxValores) return { ok: false, error: "El JSON tiene demasiados valores." };
    if (Array.isArray(actual)) for (const hijo of actual) pila.push([hijo, profundidad + 1]);
    else for (const clave of hijos as string[]) pila.push([(actual as Record<string, unknown>)[clave], profundidad + 1]);
  }
  return { ok: true };
}

export function contarNodos(json: unknown, formato: Formato): number {
  if (formato === "visual") return (json as { nodes: unknown[] }).nodes.length;
  if (formato === "api") return Object.keys(json as object).length;
  return 0;
}

// Acepta texto o un valor ya parseado (se inspecciona igual). Nunca lanza.
export function analizarWorkflow(entrada: string | unknown, limites: Limites = LIMITES_POR_DEFECTO): Analisis {
  let valor: unknown = entrada;
  if (typeof entrada === "string") {
    if (Buffer.byteLength(entrada, "utf8") > limites.maxBytes) return { ok: false, error: `El archivo supera el tamaño máximo permitido (${Math.round(limites.maxBytes / 1024)} KB).` };
    try {
      valor = JSON.parse(entrada, (clave, v) => {
        if (CLAVES_PROHIBIDAS.has(clave)) throw new Error("clave prohibida");
        return v;
      });
    } catch (error) {
      const mensaje = (error as Error).message;
      if (mensaje === "clave prohibida") return { ok: false, error: "El JSON contiene una clave prohibida (__proto__ o constructor)." };
      return { ok: false, error: "El archivo no es un JSON válido." };
    }
  } else {
    let tamano: number;
    try {
      tamano = JSON.stringify(entrada ?? null)?.length ?? 0;
    } catch {
      return { ok: false, error: "El valor no se puede convertir a JSON (referencia circular o valor no admitido)." };
    }
    if (tamano > limites.maxBytes) return { ok: false, error: "El JSON supera el tamaño máximo permitido." };
  }
  const estructura = inspeccionarEstructura(valor, limites);
  if (!estructura.ok) return estructura;
  const formato = detectFormat(valor);
  if (formato === "desconocido") return { ok: false, error: "No parece un workflow de ComfyUI (ni formato visual ni formato API)." };
  if (contarNodos(valor, formato) > limites.maxNodos) return { ok: false, error: `El workflow supera el máximo de ${limites.maxNodos} nodos.` };
  return { ok: true, valor, formato };
}

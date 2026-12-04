// Detección del formato de un workflow de ComfyUI (JSON) SIN ejecutar nada: solo JSON.parse de un archivo regular acotado.
//  - formato "ui": el que guarda la interfaz (objeto con `nodes` [{id,type,widgets_values…}] y normalmente `links`);
//  - formato "api": el exportado como «API» (objeto cuyas claves son ids de nodo y cuyos valores traen `class_type` + `inputs`);
//  - "no-workflow": JSON válido que no encaja (config.json, tokenizer.json…): el inventario lo ignora.
// Extrae la lista de tipos de nodo (para saber qué nodos personalizados hacen falta) y los nombres de modelos que referencia
// (cadenas que acaban en .safetensors/.gguf/…): son DEPENDENCIAS declaradas por el workflow, no se comprueba que existan.
// Nunca se interpreta contenido como código ni se siguen rutas. Límites: 16 MiB, 20 000 nodos, 300 tipos, 200 modelos.
// Por verificar: workflows con subgrafos (formato nuevo de la UI) y exportaciones de otras herramientas.
import { abrirArchivoRegular } from "../importador/rutas.ts";

export const MAX_BYTES_WORKFLOW = 16 * 1024 * 1024;
const MAX_NODOS = 20_000;
const RE_MODELO = /\.(?:safetensors|sft|gguf|ckpt|pt|pth|bin|onnx)$/i;

export type InfoWorkflow = {
  formato: "ui" | "api" | "no-workflow";
  nNodos: number;
  tiposNodos: string[];
  modelosReferenciados: string[];
  avisos: string[];
};

const esObjeto = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export function inspeccionarWorkflow(datos: unknown): InfoWorkflow {
  const tipos = new Set<string>();
  const modelos = new Set<string>();
  const avisos: string[] = [];
  const mirar = (v: unknown): void => {
    if (typeof v === "string" && v.length <= 260 && RE_MODELO.test(v) && modelos.size < 200) modelos.add(v);
  };
  const noWf: InfoWorkflow = { formato: "no-workflow", nNodos: 0, tiposNodos: [], modelosReferenciados: [], avisos: [] };
  if (!esObjeto(datos)) return noWf;
  let formato: "ui" | "api" | null = null;
  let n = 0;
  if (Array.isArray(datos.nodes) && datos.nodes.length > 0 && datos.nodes.every((x) => esObjeto(x) && typeof x.type === "string")) {
    formato = "ui";
    for (const nodo of (datos.nodes as Record<string, unknown>[]).slice(0, MAX_NODOS)) {
      n++;
      if (tipos.size < 300) tipos.add((nodo.type as string).slice(0, 80));
      if (Array.isArray(nodo.widgets_values)) for (const w of nodo.widgets_values.slice(0, 64)) mirar(w);
    }
  } else {
    const valores = Object.values(datos);
    const nodosApi = valores.filter((v) => esObjeto(v) && typeof v.class_type === "string" && esObjeto(v.inputs));
    if (valores.length > 0 && nodosApi.length === valores.length) {
      formato = "api";
      for (const nodo of (nodosApi as Record<string, unknown>[]).slice(0, MAX_NODOS)) {
        n++;
        if (tipos.size < 300) tipos.add((nodo.class_type as string).slice(0, 80));
        for (const v of Object.values(nodo.inputs as Record<string, unknown>).slice(0, 64)) mirar(v);
      }
    }
  }
  if (!formato) return noWf;
  if (n >= MAX_NODOS) avisos.push(`Workflow muy grande: solo se analizaron los primeros ${MAX_NODOS} nodos.`);
  return { formato, nNodos: n, tiposNodos: [...tipos].sort(), modelosReferenciados: [...modelos].sort(), avisos };
}

/** Lee un .json (archivo regular ≤ 16 MiB) y lo inspecciona. Devuelve null si no se pudo leer o no es JSON (se ignora). */
export async function leerWorkflow(ruta: string): Promise<InfoWorkflow | null> {
  let fh;
  try { fh = await abrirArchivoRegular(ruta); } catch { return null; }
  try {
    const { size } = await fh.stat();
    if (size === 0 || size > MAX_BYTES_WORKFLOW) return null;
    const buf = Buffer.alloc(size);
    let hecho = 0;
    while (hecho < size) { const { bytesRead } = await fh.read(buf, hecho, size - hecho, hecho); if (bytesRead === 0) break; hecho += bytesRead; }
    let datos: unknown;
    try { datos = JSON.parse(buf.toString("utf8", 0, hecho)); } catch { return null; }
    return inspeccionarWorkflow(datos);
  } catch { return null; } finally { await fh.close().catch(() => undefined); }
}

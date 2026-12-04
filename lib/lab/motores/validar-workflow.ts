// Bloque I (prioridad 3) — Validación de un grafo de ComfyUI (formato API) contra el /object_info REAL antes de enviarlo.
// Qué hace: comprueba que cada class_type exista (nodo instalado; si falta un paquete como ComfyUI-GGUF se dice cuál), que no falte ninguna
// entrada obligatoria, que los enlaces apunten a salidas del tipo correcto, que los valores de combo existan (nombres de modelo, LoRA, VAE,
// sampler, scheduler, `type` de CLIPLoader…) y que los números respeten tipo y mín/máx del nodo. Reutiliza lib/lab/workflows/validar.ts
// (validarWorkflow con la opción `valores`) y añade el veredicto «se puede enviar sí/no» con mensajes en español para la cola.
// Integración: lo llama lib/lab/app/ejecutores/imagen.ts antes de enviar cualquier grafo de imagen; sin /object_info (ComfyUI sin consultar)
// solo se valida la estructura y se avisa de que no se pudo comprobar contra los nodos instalados.
// Sin verificar: contra un /object_info real completo del PC (las pruebas usan un fixture construido del código de ComfyUI).
import { validarWorkflow, type EsquemaNodos, type Incidencia, type Informe } from "../workflows/validar.ts";

export type ResultadoValidacionGrafo = {
  ok: boolean;
  /** Motivos que impiden enviar el grafo (vacío si ok). */
  errores: string[];
  avisos: string[];
  /** true si se comparó con el /object_info; false = solo estructura. */
  contraEsquema: boolean;
  informe: Informe;
};

/** Paquetes de nodos conocidos y sus clases (para decir QUÉ instalar cuando falta una). Solo los verificados en código. */
const PAQUETE_DE_NODO: Record<string, string> = {
  UnetLoaderGGUF: "ComfyUI-GGUF (city96)", CLIPLoaderGGUF: "ComfyUI-GGUF (city96)", DualCLIPLoaderGGUF: "ComfyUI-GGUF (city96)",
  IPAdapterUnifiedLoader: "ComfyUI_IPAdapter_plus", IPAdapter: "ComfyUI_IPAdapter_plus",
};

const aEspanol = (i: Incidencia): string => {
  if (i.codigo === "nodo_desconocido") {
    const clase = /"([^"]+)"/.exec(i.mensaje)?.[1] ?? "";
    const paquete = PAQUETE_DE_NODO[clase];
    return paquete ? `${i.mensaje} Pertenece al paquete ${paquete}.` : i.mensaje;
  }
  return i.mensaje;
};

const CARGADORES_IMAGEN = ["LoadImage", "LoadImageMask"];
/**
 * Las imágenes que el laboratorio sube a ComfyUI justo antes de ejecutar (referencias, entrada, máscara) todavía no figuran en la lista de
 * LoadImage del /object_info: se añaden a esa lista (en una copia) para que no se marquen como inexistentes. Los modelos NO se tocan.
 */
function conImagenesSubidas(grafo: unknown, esquema: EsquemaNodos): EsquemaNodos {
  const nombres = new Set<string>();
  if (grafo && typeof grafo === "object") {
    for (const n of Object.values(grafo as Record<string, { class_type?: unknown; inputs?: Record<string, unknown> }>)) {
      if (n && typeof n.class_type === "string" && CARGADORES_IMAGEN.includes(n.class_type) && typeof n.inputs?.image === "string") nombres.add(n.inputs.image);
    }
  }
  if (!nombres.size) return esquema;
  const copia: EsquemaNodos = { ...esquema };
  for (const clase of CARGADORES_IMAGEN) {
    const def = copia[clase];
    const spec = def?.input?.required?.image;
    if (!def || !Array.isArray(spec)) continue;
    const opciones = Array.isArray(spec[0]) ? (spec[0] as string[]) : spec[0] === "COMBO" && spec[1] && typeof spec[1] === "object" && Array.isArray((spec[1] as { options?: unknown }).options) ? ((spec[1] as { options: string[] }).options) : null;
    if (!opciones) continue;
    const todas = [...new Set([...opciones, ...nombres])];
    const nuevoSpec = Array.isArray(spec[0]) ? [todas, ...spec.slice(1)] : ["COMBO", { ...(spec[1] as object), options: todas }];
    copia[clase] = { ...def, input: { ...def.input, required: { ...def.input!.required, image: nuevoSpec } } };
  }
  return copia;
}

export function validarGrafoAntesDeEnviar(grafo: unknown, esquema: EsquemaNodos | Record<string, unknown> | undefined): ResultadoValidacionGrafo {
  const contraEsquema = !!esquema && Object.keys(esquema).length > 0;
  const informe = validarWorkflow(grafo, contraEsquema ? conImagenesSubidas(grafo, esquema as EsquemaNodos) : undefined, { valores: true });
  const errores = informe.incidencias.filter((i) => i.nivel === "error").map(aEspanol);
  const avisos = informe.incidencias.filter((i) => i.nivel === "advertencia").map((i) => i.mensaje);
  if (!contraEsquema) avisos.push("No se pudo comprobar el grafo contra los nodos y modelos instalados en ComfyUI (no hay /object_info): solo se validó su estructura.");
  return { ok: errores.length === 0, errores, avisos, contraEsquema, informe };
}

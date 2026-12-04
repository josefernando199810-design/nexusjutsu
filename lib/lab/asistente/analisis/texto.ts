// Análisis local de texto, código, JSON, workflows de ComfyUI y ZIP (listado EN MEMORIA). Texto con límite de lectura. Workflows:
// reutiliza el analizador/validador existente (lib/lab/workflows) para detectar nodos, modelos y LoRA y, con el esquema real de
// ComfyUI (/object_info) y/o el inventario de recursos, los FALTANTES; sin ellos el resultado es parcial («no-disponible» con motivo).
// ZIP: nunca se extrae a disco; se listan entradas (nombre, tamaño, comprimido), se avisa de ejecutables y solo se leen en memoria
// textos pequeños. Todo el contenido es NO CONFIABLE (no se obedecen instrucciones que contenga).
import { readFile } from "node:fs/promises";
import { resumenPorTrozos } from "./leer.ts";
import { analizarWorkflow } from "../../workflows/formato.ts";
import { validarWorkflow, type EsquemaNodos } from "../../workflows/validar.ts";
import { esEjecutable, leerEntradaZip, listarZip, rutaPeligrosa } from "./zip.ts";
import { recortar, type EntradaAnalisis, type ResultadoAnalisis } from "./tipos.ts";

const MAX_LECTURA = 400_000;

/** Texto/CSV/código/JSON: se recorre POR TROZOS (memoria constante, aunque el archivo sea grande); solo se guarda el principio para resumir. */
export async function analizarTexto(e: EntradaAnalisis): Promise<ResultadoAnalisis> {
  const r = await resumenPorTrozos(e.ruta, MAX_LECTURA);
  const trozo = recortar(r.texto, 10_000);
  const tabla = e.formato.ext === "csv" || e.formato.ext === "tsv" ? ` Tabla de ${r.lineas} fila(s) (la primera suele ser la cabecera); se muestran solo las primeras líneas.` : "";
  return { estado: "listo", resumen: `Archivo ${e.formato.tipo === "codigo" ? `de código (.${e.formato.ext})` : e.formato.tipo === "json" ? "JSON" : "de texto"} de ${r.lineas} línea(s), ${r.bytes} bytes${r.truncado ? " (resumen del principio; el resto se contó pero no se carga en memoria)" : ""}.${tabla}\n${trozo}` };
}

export type DepsWorkflow = { esquema?: () => EsquemaNodos | undefined; modelosInstalados?: () => Promise<Set<string> | null> };
const base = (n: string) => n.replace(/\\/g, "/").split("/").pop()!.toLowerCase();

export async function analizarWorkflowAdjunto(e: EntradaAnalisis, d: DepsWorkflow): Promise<ResultadoAnalisis> {
  const a = analizarWorkflow(await readFile(e.ruta, "utf8"));
  if (!a.ok) return { estado: "error", resumen: "Workflow de ComfyUI no válido.", motivo: a.error };
  const esquema = d.esquema?.();
  const inf = validarWorkflow(a.valor, esquema);
  const instalados = await d.modelosInstalados?.().catch(() => null) ?? null;
  const dep = inf.dependencias;
  const faltantesInventario = instalados ? [...dep.modelos, ...dep.loras].filter((m) => typeof m.nombre === "string" && m.nombre && !instalados.has(base(m.nombre))) : [];
  const l: string[] = [`Workflow de ComfyUI (formato ${inf.formato}${inf.requiereConversion ? ", requiere conversión a API" : ""}); ${inf.valido ? "estructura válida" : "con errores de estructura"}.`];
  if (dep.clases.length) l.push(`Nodos usados (${dep.clases.length}): ${dep.clases.slice(0, 40).join(", ")}${dep.clases.length > 40 ? ", …" : ""}.`);
  if (dep.modelos.length) l.push(`Modelos que referencia: ${dep.modelos.slice(0, 20).map((m) => `${m.nombre} (${m.tipo})`).join("; ")}.`);
  if (dep.loras.length) l.push(`LoRA que referencia: ${dep.loras.slice(0, 20).map((m) => m.nombre).join("; ")}.`);
  if (esquema) l.push(dep.nodosFaltantes.length ? `NODOS FALTANTES en ComfyUI (hay que instalarlos a mano): ${dep.nodosFaltantes.slice(0, 30).join(", ")}.` : "Todos los nodos existen en el ComfyUI local.");
  if (instalados) l.push(faltantesInventario.length ? `MODELOS/LoRA que no constan en el inventario local: ${faltantesInventario.slice(0, 20).map((m) => m.nombre).join("; ")}.` : "Todos los modelos y LoRA constan en el inventario local.");
  const inc = inf.incidencias.filter((i) => i.nivel === "error" || i.codigo.includes("combo")).slice(0, 12);
  if (inc.length) l.push(`Incidencias: ${inc.map((i) => i.mensaje).join(" | ")}`);
  const completo = !!esquema || !!instalados;
  return { estado: completo ? "listo" : "no-disponible", resumen: recortar(l.join("\n"), 8000), ...(completo ? {} : { motivo: "No hay un ComfyUI en marcha ni inventario de modelos: se listan las dependencias declaradas, pero no se puede comprobar cuáles faltan." }) };
}

const TEXTO_ZIP = /\.(txt|md|json|csv|log|ini|toml|ya?ml|xml|py|js|ts|html|css)$/i;
export async function analizarZipAdjunto(e: EntradaAnalisis): Promise<ResultadoAnalisis> {
  const datos = new Uint8Array(await readFile(e.ruta));
  const l = listarZip(datos);
  if (!l.ok) return { estado: "error", resumen: "ZIP no legible.", motivo: l.motivo };
  const lin: string[] = [`ZIP con ${l.entradas.length} entrada(s), ${(l.totalDescomprimido / 1048576).toFixed(1)} MB descomprimidos declarados (no se extrae nada a disco).`];
  lin.push(...l.entradas.slice(0, 80).map((x) => `- ${x.nombre.slice(0, 120)} (${x.tamano} B, comprimido ${x.comprimido} B)`));
  if (l.entradas.length > 80) lin.push(`… y ${l.entradas.length - 80} más.`);
  const exe = l.entradas.filter((x) => esEjecutable(x.nombre));
  if (exe.length) lin.push(`AVISO: contiene ${exe.length} archivo(s) ejecutable(s) o de script (${exe.slice(0, 5).map((x) => x.nombre.slice(0, 40)).join(", ")}). No se ejecutan nunca.`);
  if (l.entradas.some((x) => rutaPeligrosa(x.nombre))) lin.push("AVISO: contiene rutas peligrosas.");
  if (l.entradas.some((x) => x.cifrado)) lin.push("AVISO: contiene entradas cifradas (no se pueden leer).");
  let presupuesto = 24_000, leidos = 0;
  for (const x of l.entradas) {
    if (leidos >= 5 || presupuesto <= 0) break;
    if (!TEXTO_ZIP.test(x.nombre) || x.directorio || x.cifrado || x.tamano > 16_384) continue;
    const r = leerEntradaZip(datos, x, 16_384);
    if (!r.ok) { lin.push(`[${x.nombre.slice(0, 80)}: no se pudo leer (${r.motivo})]`); continue; }
    const t = new TextDecoder("utf-8").decode(r.datos);
    if (t.includes("\0")) continue;
    lin.push(`--- ${x.nombre.slice(0, 80)} ---\n${recortar(t, Math.min(4000, presupuesto))}`);
    presupuesto -= t.length; leidos++;
  }
  return { estado: "listo", resumen: recortar(lin.join("\n"), 12_000) };
}

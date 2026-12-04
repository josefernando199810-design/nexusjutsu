// Rutas para los MOTORES sin copiar modelos: genera `extra_model_paths.yaml` de ComfyUI con VARIAS raíces por categoría (una sección por
// ubicación; un modelo puede venir de una unidad, el codificador de otra y el LoRA de otra) y los argumentos de Forge Neo. Reutiliza
// planCompartir / generarYamlComfy / generarArgumentosForge de lib/lab/modelos/compartir-motores.ts. Solo CONECTADAS y con archivos
// completos entran; no escribe nada salvo que se llame a escribirExtraModelPaths (con confirmación) desde la CLI.
import { generarArgumentosForge, generarYamlComfy, planCompartir, type PlanCompartir, type RegistroCompartible, type SalidaForge } from "../modelos/compartir-motores.ts";
import type { EstadoUbicacion, UbicacionFila } from "../modelos/ubicaciones.ts";
import type { Elemento, UbicacionAuditoria } from "./tipos.ts";

export type RutasMotores = { plan: PlanCompartir; yamlComfy: string; forge: SalidaForge };

export function rutasParaMotores(ubicaciones: readonly UbicacionAuditoria[], elementos: readonly Elemento[], desconectadas: ReadonlySet<string> = new Set(), plataforma: NodeJS.Platform = process.platform): RutasMotores {
  const ahora = new Date(0).toISOString();
  const entradas = ubicaciones.map((u) => {
    const fila: UbicacionFila = { id: u.id, ruta: u.ruta, tipo: "interna", etiqueta: u.etiqueta, prioridad: u.prioridad, soloLectura: u.soloLectura ?? false, uuid: null, volumen: null, firmaCarpeta: null, creadoEn: ahora, reasociada: null };
    const estado: EstadoUbicacion = { id: u.id, estado: desconectadas.has(u.id) ? "desconectada" : "conectada", motivo: null, ruta: u.ruta, avisos: [], comprobadaEn: ahora };
    return { ubicacion: fila, estado };
  });
  const registros: RegistroCompartible[] = elementos.map((e) => ({
    id: e.id, ubicacionId: e.ubicacionId, rutaRelativa: e.rutaRelativa, sizeBytes: e.tamano, clase: e.clase, familiaId: e.familia,
    ...(e.integridad === "incompleto" || e.integridad === "danado" ? { danado: e.problemas[0] ?? "Archivo incompleto o dañado." } : {}),
    ...(e.integridad === "inseguro" ? { rechazado: "Formato inseguro." } : {}),
  }));
  const plan = planCompartir(entradas, registros, { plataforma });
  return { plan, yamlComfy: generarYamlComfy(plan), forge: generarArgumentosForge(plan) };
}

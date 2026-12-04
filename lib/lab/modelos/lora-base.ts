// Vista «LoRA ↔ base compatible» (por la FAMILIA detectada en T8): para cada LoRA de la biblioteca, qué modelos base de la misma
// familia hay en cualquier ubicación (conectada o no) y un AVISO si ningún base la sirve.
// REGLA DE CONSERVACIÓN (usuario, 2026-12-04): todos los LoRA de imágenes y sus bases compatibles se CONSERVAN. Este módulo nunca
// propone borrar, mover ni «limpiar»: el resultado no tiene ninguna acción destructiva, solo estados informativos.
// Compatibilidad = igualdad de familia, con tolerancia para lo que T8 no puede distinguir: «wan» (Wan 2.1/2.2 no distinguibles)
// casa con wan2.1 y wan2.2; las variantes SDXL (Pony, Illustrious) se avisan como «base parcial» si solo hay SDXL genérico. La
// compatibilidad real depende de la arquitectura exacta y NO está verificada con archivos reales (ver skill modelos-lora).
// Sin E/S. Dependencias: tipos de ./estado-modelo.ts y ./ubicaciones.ts.
import { estadoDeRegistro, type RegistroModelo } from "./estado-modelo.ts";
import type { EstadoUbicacion, UbicacionFila } from "./ubicaciones.ts";

export type RegistroLoraBase = RegistroModelo & { clase?: string; familiaId?: string | null; familiaEtiqueta?: string };
export type EstadoLoraBase = "con-base" | "base-solo-desconectada" | "base-parcial" | "sin-base" | "familia-desconocida";
export type BaseCompatible = { id: string; nombre: string; ubicacion: string; ubicacionConectada: boolean; parcial: boolean };
export type FilaLoraBase = { lora: { id: string; nombre: string; familiaId: string | null; familiaEtiqueta: string | null; ubicacion: string | null }; estado: EstadoLoraBase; bases: BaseCompatible[]; aviso: string | null };

const CLASES_BASE = new Set(["checkpoint", "modelo-imagen", "modelo-video"]);
const SDXL = new Set(["sdxl", "sdxl-pony", "sdxl-illustrious"]);
const WAN = new Set(["wan", "wan2.1", "wan2.2"]);

/** 2 = misma familia, 1 = compatible con reservas (genérica ↔ variante), 0 = no. */
export function compatibilidadFamilia(lora: string, base: string): 0 | 1 | 2 {
  if (lora === base) return 2;
  if (WAN.has(lora) && WAN.has(base)) return lora === "wan" || base === "wan" ? 2 : 0;
  if (SDXL.has(lora) && SDXL.has(base)) return lora === "sdxl" || base === "sdxl" ? 1 : 0;
  return 0;
}

export function vistaLoraBase(registros: readonly RegistroLoraBase[], ubicaciones: readonly UbicacionFila[], estados: ReadonlyMap<string, EstadoUbicacion>): FilaLoraBase[] {
  const porId = new Map(ubicaciones.map((u) => [u.id, u]));
  const nombreUbic = (r: RegistroLoraBase) => (r.ubicacionId ? (porId.get(r.ubicacionId)?.etiqueta ?? "ubicación quitada del registro") : null);
  const conectada = (r: RegistroLoraBase) => estadoDeRegistro(r, r.ubicacionId ? porId.get(r.ubicacionId) : undefined, r.ubicacionId ? estados.get(r.ubicacionId) : undefined).estado !== "desconectado";
  const bases = registros.filter((r) => r.clase && CLASES_BASE.has(r.clase) && r.familiaId && !r.rechazado);
  const filas: FilaLoraBase[] = [];
  for (const l of registros) {
    if (l.clase !== "lora") continue;
    const info = { id: l.id, nombre: l.nombreArchivo ?? l.name ?? l.id, familiaId: l.familiaId ?? null, familiaEtiqueta: l.familiaEtiqueta ?? null, ubicacion: nombreUbic(l) };
    if (!l.familiaId) { filas.push({ lora: info, estado: "familia-desconocida", bases: [], aviso: "No se detectó la familia de este LoRA: no se puede comprobar su base. Se conserva." }); continue; }
    const lista: BaseCompatible[] = [];
    for (const b of bases) {
      const c = compatibilidadFamilia(l.familiaId, b.familiaId!);
      if (c === 0) continue;
      lista.push({ id: b.id, nombre: b.nombreArchivo ?? b.name ?? b.id, ubicacion: nombreUbic(b) ?? "carpeta heredada", ubicacionConectada: conectada(b), parcial: c === 1 });
    }
    const exactas = lista.filter((b) => !b.parcial);
    let estado: EstadoLoraBase; let aviso: string | null = null;
    if (!lista.length) { estado = "sin-base"; aviso = `Ningún modelo base de la familia «${l.familiaEtiqueta ?? l.familiaId}» está en ninguna ubicación (ni conectada ni desconectada). No lo borres: puede que falte descargar o conectar la base.`; }
    else if (!exactas.length) { estado = "base-parcial"; aviso = "Solo hay una base de una variante distinta de la misma familia (p. ej. SDXL genérico para un LoRA Pony/Illustrious): puede no ser adecuada."; }
    else if (!exactas.some((b) => b.ubicacionConectada)) { estado = "base-solo-desconectada"; aviso = `Su base solo está en ubicaciones desconectadas (${[...new Set(exactas.map((b) => b.ubicacion))].join(", ")}): conéctalas para usar este LoRA.`; }
    else estado = "con-base";
    filas.push({ lora: info, estado, bases: lista, aviso });
  }
  return filas.sort((a, b) => a.lora.nombre.localeCompare(b.lora.nombre));
}

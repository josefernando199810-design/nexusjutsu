// Dependencias entre modelos: LoRA → base (por familia, con la tolerancia de lib/lab/modelos/lora-base.ts) y base → VAE/codificadores
// de texto/CLIP visión (por arquitectura). La tabla de codificadores por familia es una HEURÍSTICA documentada (no verificada con
// archivos reales de cada arquitectura): sirve para PROTEGER (no mover) lo que otro modelo necesita, nunca para borrar.
import { compatibilidadFamilia } from "../modelos/lora-base.ts";
import type { Elemento } from "./tipos.ts";

const BASES = new Set(["checkpoint", "modelo-imagen", "modelo-video"]);
export const ENCODERS_POR_FAMILIA: Readonly<Record<string, readonly string[]>> = {
  sd15: ["clip-l"], sdxl: ["clip-l", "clip-g"], "sdxl-pony": ["clip-l", "clip-g"], "sdxl-illustrious": ["clip-l", "clip-g"],
  flux1: ["t5xxl", "clip-l"], flux2: ["qwen3", "llama"], hidream: ["t5xxl", "clip-l", "clip-g", "llama"],
  wan: ["umt5-xxl", "clip-vision-h"], "wan2.1": ["umt5-xxl", "clip-vision-h"], "wan2.2": ["umt5-xxl", "clip-vision-h"],
  "qwen-image": ["qwen2.5-vl"], "z-image": ["qwen3"], hunyuanvideo: ["llama", "clip-l"],
};
export type TipoDependencia = "base" | "vae" | "codificador";
export type Dependencia = { id: string; tipo: TipoDependencia };
export type VistaDependencias = { requiere: Dependencia[]; requeridoPor: string[]; avisos: string[] };

export const esLoraImagen = (e: Elemento): boolean => e.clase === "lora" && !(e.familia && /^(wan|hunyuanvideo)/.test(e.familia));
export const esBase = (e: Elemento): boolean => BASES.has(e.clase);
const familiaCompatible = (a: string | null, b: string | null): boolean => !!a && !!b && (a === b || compatibilidadFamilia(a, b) > 0 || (a.startsWith("sdxl") && b.startsWith("sdxl")));

export function calcularDependencias(elementos: readonly Elemento[], desconectadas: ReadonlySet<string> = new Set()): Map<string, VistaDependencias> {
  const vista = new Map<string, VistaDependencias>(elementos.map((e) => [e.id, { requiere: [], requeridoPor: [], avisos: [] }]));
  const enlazar = (consumidor: Elemento, proveedor: Elemento, tipo: TipoDependencia): void => {
    vista.get(consumidor.id)!.requiere.push({ id: proveedor.id, tipo });
    vista.get(proveedor.id)!.requeridoPor.push(consumidor.id);
  };
  const bases = elementos.filter(esBase);
  for (const l of elementos) {
    if (l.clase !== "lora") continue;
    if (!l.familia) { vista.get(l.id)!.avisos.push("Familia del LoRA desconocida: su base no se puede comprobar; se conserva."); continue; }
    const compat = bases.filter((b) => familiaCompatible(l.familia, b.familia));
    for (const b of compat) enlazar(l, b, "base");
    if (!compat.length) vista.get(l.id)!.avisos.push(`Ninguna base de la familia «${l.familia}» está inventariada${desconectadas.size ? " (hay ubicaciones desconectadas)" : ""}. No se borra: falta conectar o descargar la base.`);
  }
  for (const b of bases) {
    const fam = b.familia; if (!fam) continue;
    const pide = ENCODERS_POR_FAMILIA[fam] ?? [];
    for (const x of elementos) {
      if (x.clase === "vae" && familiaCompatible(x.familia, fam)) enlazar(b, x, "vae");
      else if (x.clase === "codificador-texto" && x.familia && pide.includes(x.familia)) enlazar(b, x, "codificador");
    }
  }
  return vista;
}

/** Ids protegidos por la regla permanente: LoRA de imagen (todos, incluidos duplicados) y las bases compatibles con ellos. */
export function protegidosPorLora(elementos: readonly Elemento[], dep: Map<string, VistaDependencias>): Map<string, string> {
  const p = new Map<string, string>();
  for (const l of elementos) {
    if (l.clase !== "lora") continue;
    if (esLoraImagen(l) || !l.familia) p.set(l.id, "LoRA de imagen: se conserva siempre (regla del usuario, 2026-12-04).");
  }
  for (const l of elementos) {
    if (!esLoraImagen(l) && l.familia) continue;
    for (const d of dep.get(l.id)?.requiere ?? []) if (d.tipo === "base" && !p.has(d.id)) p.set(d.id, `Base compatible con el LoRA «${l.nombre}»: se conserva siempre.`);
  }
  return p;
}

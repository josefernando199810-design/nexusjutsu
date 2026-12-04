// Aplicación de laboratorio — técnicas de referencia (@n) REALMENTE instaladas en ComfyUI, leídas de su /object_info.
// Qué hace: construye el CatalogoTecnicas que pide lib/lab/edicion/imagen-crear.ts (mapearReferencias) a partir del esquema
// de nodos real, y añade al grafo los nodos de la técnica elegida. Hoy integra IP-Adapter (paquete ComfyUI_IPAdapter_plus:
// nodos IPAdapterUnifiedLoader + IPAdapter) para SD 1.5 y SDXL; «ip-adapter-face» si el cargador ofrece un preset FACE.
// PuLID, InstantID, Redux y ControlNet no se detectan todavía → «no disponible» con su motivo (no se usan, no se fingen).
// Los valores de los combos (preset, weight_type) se eligen de las listas del propio esquema, nunca se suponen.
// Sin verificar: ejecución con ComfyUI_IPAdapter_plus real y sus modelos (CLIP Vision + ipadapter) en el PC con GPU.
import type { CatalogoTecnicas, ReferenciaMapeada } from "../../edicion/imagen-crear.ts";
import type { Arquitectura } from "../../edicion/imagen-arquitectura.ts";

type Esquema = Record<string, unknown> | undefined;
type Grafo = Record<string, { class_type: string; inputs: Record<string, unknown> }>;

const obj = (x: unknown): Record<string, unknown> => (x && typeof x === "object" && !Array.isArray(x) ? (x as Record<string, unknown>) : {});
/** Opciones de un combo del esquema: input.required[nombre][0] (lista) o la forma nueva ["COMBO", {options}]. */
export function opcionesCombo(esquema: Esquema, nodo: string, entrada: string): string[] {
  const def = obj(obj(esquema)[nodo]);
  const ins = { ...obj(obj(def.input).optional), ...obj(obj(def.input).required) };
  const spec = ins[entrada];
  if (!Array.isArray(spec)) return [];
  if (Array.isArray(spec[0])) return spec[0].map(String);
  if (spec[0] === "COMBO" && Array.isArray(obj(spec[1]).options)) return (obj(spec[1]).options as unknown[]).map(String);
  return [];
}
const tieneNodo = (esquema: Esquema, n: string) => Boolean(obj(esquema)[n]);

/** Presets del cargador unificado de IP-Adapter: general y de cara, elegidos de la lista real. */
function presets(esquema: Esquema): { general: string | null; cara: string | null } {
  const lista = opcionesCombo(esquema, "IPAdapterUnifiedLoader", "preset");
  return {
    general: lista.find((p) => /^PLUS \(/i.test(p)) ?? lista.find((p) => /^STANDARD/i.test(p)) ?? lista.find((p) => !/FACE/i.test(p)) ?? null,
    cara: lista.find((p) => /^PLUS FACE/i.test(p)) ?? lista.find((p) => /FACE/i.test(p)) ?? null,
  };
}

export function catalogoDesdeEsquema(esquema: Esquema): CatalogoTecnicas {
  const disponibles: CatalogoTecnicas["disponibles"] = [];
  // Además de los nodos, hacen falta modelos: CLIP Vision y algún modelo ipadapter en las listas reales del esquema
  // (si ComfyUI no lista esos cargadores, no se puede comprobar → no disponible).
  const hayModelos = opcionesCombo(esquema, "CLIPVisionLoader", "clip_name").length > 0 && opcionesCombo(esquema, "IPAdapterModelLoader", "ipadapter_file").length > 0;
  if (hayModelos && tieneNodo(esquema, "IPAdapterUnifiedLoader") && tieneNodo(esquema, "IPAdapter")) {
    const p = presets(esquema);
    const arqs: Arquitectura[] = ["sd15", "sdxl"];
    if (p.general) disponibles.push({ tecnica: "ip-adapter", arquitecturas: arqs });
    if (p.cara) disponibles.push({ tecnica: "ip-adapter-face", arquitecturas: arqs });
  }
  return { disponibles };
}

const PESO: Record<string, number> = { personaje: 0.85, estilo: 0.75, fondo: 0.5, objeto: 0.65, otro: 0.5 };

/**
 * Añade al grafo (formato API, con modelo en ["ckpt"|loraN, 0]) un IP-Adapter por referencia disponible, encadenados sobre
 * el modelo, y devuelve el nuevo origen del modelo. `imagenes[i]` = nombre de archivo subido a ComfyUI para refs[i].
 */
export function aplicarReferencias(g: Grafo, modelo: [string, number], refs: ReferenciaMapeada[], imagenes: string[], esquema: Esquema): [string, number] {
  const p = presets(esquema);
  const tipos = opcionesCombo(esquema, "IPAdapter", "weight_type");
  let actual = modelo;
  refs.forEach((r, i) => {
    if (r.estado !== "disponible" || (r.tecnica !== "ip-adapter" && r.tecnica !== "ip-adapter-face")) return;
    const preset = r.tecnica === "ip-adapter-face" ? p.cara : p.general;
    if (!preset) return;
    const n = i + 1;
    g[`ref${n}img`] = { class_type: "LoadImage", inputs: { image: imagenes[i] } };
    g[`ref${n}carga`] = { class_type: "IPAdapterUnifiedLoader", inputs: { model: actual, preset } };
    const tipo = r.rol === "estilo" ? tipos.find((t) => /style transfer/i.test(t)) : tipos.find((t) => /^standard$/i.test(t));
    g[`ref${n}ipa`] = {
      class_type: "IPAdapter",
      inputs: { model: [`ref${n}carga`, 0], ipadapter: [`ref${n}carga`, 1], image: [`ref${n}img`, 0], weight: PESO[r.rol] ?? 0.6, start_at: 0, end_at: 1, ...(tipo ? { weight_type: tipo } : {}) },
    };
    actual = [`ref${n}ipa`, 0];
  });
  return actual;
}

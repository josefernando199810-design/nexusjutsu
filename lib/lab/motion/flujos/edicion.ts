/*
 * Flujos de nodos de Motion Graphics — edición de los parámetros de texto de un nodo (pantalla Automatización, T14).
 * Qué hace: `camposEditables(flujo, nodoId)` dice qué campos puede editar el usuario en un nodo y con qué valor actual;
 *   `aplicarEdicion(flujo, nodoId, valores)` devuelve un flujo NUEVO con los valores cambiados o lanza ErrorFlujo (español).
 *   Nodos editables: los que `traducirFlujo` (ejecucion.ts) lee: Proyecto (nombre, canal), Tema, Guion (texto; en Publicidad se
 *   editan por campos marca/producto/precio/cta… y se reescriben como líneas «clave: valor», conservando las demás líneas),
 *   Personajes, Estilo (plantilla, paleta), Efectos (transición) y Exportación (calidad).
 * Validación: la del catálogo de nodos (`validarParametros` de tipos.ts, con «falta» incluido), los catálogos reales de las
 *   herramientas (plantillas, presets, paletas, transiciones) y la lectura de precios con el mismo criterio que ejecucion.ts. Sin
 *   caracteres de control. Lógica PURA e inmutable: no toca el disco (la pantalla guarda con `guardarFlujo`).
 * Integración: lib/lab/app/paginas/motion-automatizacion.ts. Sin verificar: flujos con varios nodos «Guion» (se editan por id).
 */
import { PALETAS, PLANTILLAS_HISTORIA, PLANTILLAS_PUBLICIDAD, PRESETS_CREATIVA, TRANSICIONES } from "../herramientas/index.ts";
import { ErrorFlujo, actualizarParametros, type Flujo, type NodoFlujo } from "./grafo.ts";
import { tipoNodo, validarParametros, type Parametros } from "./tipos.ts";

export interface CampoEditable {
  id: string; etiqueta: string; tipo: "linea" | "area" | "opcion"; valor: string; max: number;
  opciones?: string[]; ayuda?: string; requerido?: boolean;
}

const CAMPOS_NODO: Record<string, string[]> = {
  proyecto: ["nombre", "canal"], tema: ["tema"], guion: ["texto"], personajes: ["lista"], estilo: ["plantilla", "paleta"], efectos: ["transicion"], exportacion: ["calidad"],
};
/** Publicidad: campos del guion → clave de línea. Mismo vocabulario que `parsearGuionPublicidad`. */
const CAMPOS_PUBLICIDAD: { id: string; clave: string; etiqueta: string; numerico?: boolean; requerido?: boolean }[] = [
  { id: "marca", clave: "marca", etiqueta: "Marca", requerido: true }, { id: "producto", clave: "producto", etiqueta: "Producto", requerido: true },
  { id: "eslogan", clave: "eslogan", etiqueta: "Eslogan" }, { id: "oferta", clave: "oferta", etiqueta: "Oferta" },
  { id: "precio", clave: "precio", etiqueta: "Precio", numerico: true, requerido: true }, { id: "precioAnterior", clave: "precio anterior", etiqueta: "Precio anterior", numerico: true },
  { id: "moneda", clave: "moneda", etiqueta: "Moneda" }, { id: "cta", clave: "cta", etiqueta: "Llamada a la acción (CTA)", requerido: true },
];
const MAX_LINEA_PUB = 200;
const sinAcentos = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "");
const slug = (s: string) => sinAcentos(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
/** Claves de línea que la herramienta de Publicidad entiende (iguales a las de ejecucion.ts). */
const ALIAS_PUBLICIDAD = new Set(["marca", "producto", "eslogan", "lema", "oferta", "precio", "precio-anterior", "anterior", "moneda", "cta", "llamada-a-la-accion", "llamada"]);
const limpiar = (t: string) => t.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "");

const nodoDe = (f: Flujo, id: string): NodoFlujo => {
  const n = f.nodos.find((x) => x.id === id);
  if (!n) throw new ErrorFlujo("Ese nodo no existe en el flujo.");
  return n;
};
const esGuionPublicidad = (f: Flujo, n: NodoFlujo) => n.tipo === "guion" && f.herramienta === "publicidad";
const lineaClave = (l: string): string | null => { const m = /^([^:]{1,30}):\s*(.+)$/.exec(l.trim()); const k = m ? slug(m[1]) : ""; return m && ALIAS_PUBLICIDAD.has(k) ? k : null; };
const CLAVE_A_CAMPO: Record<string, string> = { marca: "marca", producto: "producto", eslogan: "eslogan", lema: "eslogan", oferta: "oferta", precio: "precio", "precio-anterior": "precioAnterior", anterior: "precioAnterior", moneda: "moneda", cta: "cta", "llamada-a-la-accion": "cta", llamada: "cta" };

function catalogoPlantillas(f: Flujo): string[] {
  return f.herramienta === "historias" ? Object.keys(PLANTILLAS_HISTORIA) : f.herramienta === "publicidad" ? Object.keys(PLANTILLAS_PUBLICIDAD) : f.herramienta === "creativa" ? Object.keys(PRESETS_CREATIVA) : [];
}

/** ¿Se puede editar este nodo? */
export const nodoEditable = (n: NodoFlujo): boolean => Object.hasOwn(CAMPOS_NODO, n.tipo);

export function camposEditables(f: Flujo, nodoId: string): CampoEditable[] {
  const n = nodoDe(f, nodoId);
  const def = tipoNodo(n.tipo);
  if (!def || !nodoEditable(n)) return [];
  if (esGuionPublicidad(f, n)) {
    const actual: Record<string, string> = {};
    for (const l of String(n.parametros.texto ?? "").split("\n")) { const k = lineaClave(l); if (k && !(CLAVE_A_CAMPO[k] in actual)) actual[CLAVE_A_CAMPO[k]] = l.slice(l.indexOf(":") + 1).trim(); }
    return CAMPOS_PUBLICIDAD.map((c) => ({ id: c.id, etiqueta: c.etiqueta, tipo: "linea" as const, valor: actual[c.id] ?? "", max: MAX_LINEA_PUB, requerido: c.requerido, ayuda: c.numerico ? "Un número, p. ej. 19,90" : undefined }));
  }
  return CAMPOS_NODO[n.tipo].map((id): CampoEditable => {
    const p = def.parametros.find((x) => x.id === id)!;
    const valor = n.parametros[id] === undefined ? "" : String(n.parametros[id]);
    const base = { id, etiqueta: p.etiqueta, valor, max: p.max ?? 4000, requerido: p.requerido };
    if (p.tipo === "opcion") return { ...base, tipo: "opcion", opciones: p.opciones };
    if (n.tipo === "estilo" && id === "plantilla") return { ...base, tipo: "linea", ayuda: `Opciones: ${catalogoPlantillas(f).join(", ") || "según la herramienta"}` };
    if (n.tipo === "estilo" && id === "paleta") return { ...base, tipo: "linea", ayuda: `Opciones: ${Object.keys(PALETAS).join(", ")} (solo se aplica en Animación creativa)` };
    if (n.tipo === "efectos") return { ...base, tipo: "linea", ayuda: `Opciones: ${TRANSICIONES.join(", ")}` };
    return { ...base, tipo: n.tipo === "guion" || n.tipo === "personajes" ? "area" : "linea" };
  });
}

/** Devuelve el flujo con el nodo editado. `valores` solo puede contener campos editables de ese nodo (los demás se rechazan). */
export function aplicarEdicion(f: Flujo, nodoId: string, valores: Record<string, string>): Flujo {
  const n = nodoDe(f, nodoId);
  const campos = camposEditables(f, nodoId);
  if (!campos.length) throw new ErrorFlujo("Ese nodo no tiene campos editables.");
  const permitidos = new Set(campos.map((c) => c.id));
  for (const k of Object.keys(valores)) if (!permitidos.has(k)) throw new ErrorFlujo(`Campo no editable: «${k.slice(0, 40)}».`);
  const v: Record<string, string> = {};
  for (const c of campos) {
    if (!(c.id in valores)) continue;
    const t = limpiar(String(valores[c.id]));
    v[c.id] = c.tipo === "area" ? t.trim() : t.replace(/\n/g, " ").trim();
    if (v[c.id].length > c.max) throw new ErrorFlujo(`«${c.etiqueta}» supera ${c.max} caracteres.`);
  }
  const nuevos: Parametros = { ...n.parametros };

  if (esGuionPublicidad(f, n)) {
    const lineas: string[] = [];
    const resto = String(n.parametros.texto ?? "").split("\n").filter((l) => lineaClave(l) === null && l.trim() !== "");
    for (const c of CAMPOS_PUBLICIDAD) {
      const val = c.id in v ? v[c.id] : campos.find((x) => x.id === c.id)!.valor;
      if (!val) { if (c.requerido && c.id in v) throw new ErrorFlujo(`Falta «${c.etiqueta}».`); continue; }
      if (c.numerico && !/^-?\d+(?:[.,]\d+)?$/.test(val.replace(/\s*(€|\$|eur|usd)\s*$/i, "").trim())) throw new ErrorFlujo(`«${c.etiqueta}» debe ser un número (p. ej. 19,90).`);
      lineas.push(`${c.clave}: ${val}`);
    }
    nuevos.texto = [...lineas, ...resto].join("\n");
  } else {
    for (const c of campos) {
      if (!(c.id in v)) continue;
      if (v[c.id] === "") delete nuevos[c.id]; else nuevos[c.id] = v[c.id];
    }
    if (n.tipo === "estilo") {
      const pl = nuevos.plantilla;
      if (typeof pl === "string" && !catalogoPlantillas(f).includes(pl)) throw new ErrorFlujo(`La plantilla «${pl.slice(0, 40)}» no existe para esta herramienta (opciones: ${catalogoPlantillas(f).join(", ")}).`);
      const pa = nuevos.paleta;
      if (typeof pa === "string" && !(pa in PALETAS)) throw new ErrorFlujo(`La paleta «${pa.slice(0, 40)}» no existe (opciones: ${Object.keys(PALETAS).join(", ")}).`);
    }
    if (n.tipo === "efectos" && typeof nuevos.transicion === "string" && !(TRANSICIONES as string[]).includes(nuevos.transicion)) throw new ErrorFlujo(`La transición «${nuevos.transicion.slice(0, 40)}» no existe (opciones: ${TRANSICIONES.join(", ")}).`);
  }
  const errores = validarParametros(tipoNodo(n.tipo)!, nuevos);
  if (errores.length) throw new ErrorFlujo(errores[0]);
  return actualizarParametros(f, nodoId, nuevos);
}

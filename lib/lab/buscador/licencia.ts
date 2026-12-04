// Clasificación de licencias de los resultados del buscador. Reconoce identificadores SPDX/Hugging Face habituales y nombres
// frecuentes; lo que no reconoce es «desconocida» (nunca se asume permisiva). Las restricciones regionales salen de una tabla
// propia SIN VERIFICAR contra el texto oficial (MiniMax: según docs/lab/investigacion/PLAN_DESCARGAS.md; Tencent Hunyuan: dato
// de memoria) y se resuelven con acceso/licencias.ts (decidir). Sin E/S.
import type { Region } from "../../contracts.ts";
import { decidir, type Autorizacion, type ConfigLicencias } from "../acceso/licencias.ts";
import type { ClaseLicencia, LicenciaClasificada } from "./tipos.ts";

const PERMISIVAS = /^(apache-2\.0|apache|mit|bsd(-\d-clause)?|isc|cc0-1\.0|cc0|unlicense|zlib|wtfpl|cc-by-4\.0|cc-by-3\.0|cc-by-2\.0|cc-by|artistic-2\.0|bsl-1\.0|mpl-2\.0)(?![a-z])/;
const COPYLEFT = /^(gpl|lgpl|agpl|cc-by-sa|mpl|eupl)/;
const NO_COMERCIAL = /(^cc-by-nc|sin-uso-comercial|non-?commercial|\bnc\b|noncommercial|research-only|research use only|flux-1-dev|flux\.1 \[dev\]|flux-dev)/;
const RESTRINGIDAS = /(openrail|creativeml|bigscience|llama|gemma|community-license|license-agreement|deepseek-license|stability-ai|stable-?diffusion|sai-community|proprietar|custom|tencent|hunyuan|minimax|qwen-license|tongyi|cc-by-nd)/;

/** Regiones excluidas conocidas (tabla propia, sin verificar contra el texto oficial). */
const EXCLUSIONES: readonly { patron: RegExp; regiones: Region[]; nota: string }[] = [
  { patron: /minimax/, regiones: ["EU", "US", "UK", "KR"], nota: "Según PLAN_DESCARGAS.md: la licencia de MiniMax-H3 excluye la UE, EE. UU., Reino Unido y Corea." },
  { patron: /hunyuan|tencent/, regiones: ["EU", "UK", "KR"], nota: "Dato de memoria sin verificar: la licencia comunitaria de Tencent Hunyuan excluye la UE, Reino Unido y Corea." },
];

export type ContextoLicencia = { config?: ConfigLicencias | null; autorizaciones?: readonly Autorizacion[]; recursoId?: string };

export function clasificarLicencia(original: string | null | undefined, extra?: string | null, ctx: ContextoLicencia = {}): LicenciaClasificada {
  const texto = (original ?? "").trim();
  const adicional = (extra ?? "").trim();
  const clave = `${texto} ${adicional}`.toLowerCase().replace(/[_\s]+/g, "-").trim();
  const avisos: string[] = [];
  let clase: ClaseLicencia;
  if (!texto && !adicional) clase = "desconocida";
  else if (/^(other|otra|unknown|none|null|n\/a|-)$/.test(texto.toLowerCase()) && !adicional) clase = "desconocida";
  else if (NO_COMERCIAL.test(clave)) clase = "no-comercial";
  else if (RESTRINGIDAS.test(clave)) clase = "restringida";
  else if (COPYLEFT.test(clave)) { clase = "permisiva"; avisos.push("Licencia con copyleft: revisa sus condiciones si vas a redistribuir."); }
  else if (PERMISIVAS.test(clave)) clase = "permisiva";
  else clase = "desconocida";
  if (clase === "desconocida" && texto) avisos.push(`Licencia «${texto.slice(0, 60)}» no reconocida: se trata como desconocida.`);

  const exclusion = EXCLUSIONES.find((e) => e.patron.test(clave));
  const regionesExcluidas = exclusion ? [...exclusion.regiones] : [];
  if (exclusion) avisos.push(exclusion.nota);

  let decision: LicenciaClasificada["decision"] = null;
  let bloqueada = false;
  if (regionesExcluidas.length && ctx.config) {
    try {
      decision = decidir(ctx.recursoId ?? "buscador", regionesExcluidas, ctx.config, ctx.autorizaciones ?? []);
      bloqueada = !decision.permitido;
    } catch (e) { avisos.push(`No se pudo comprobar el país de ejecución: ${(e as Error).message}`); }
  } else if (regionesExcluidas.length) avisos.push("No hay país de ejecución configurado: no se puede comprobar la restricción regional.");

  const etiqueta = { permisiva: "Permisiva", "no-comercial": "No comercial", restringida: "Restringida", desconocida: "Desconocida" }[clase];
  return { clase, original: texto || null, etiqueta, regionesExcluidas, decision, bloqueadaPorPais: bloqueada, avisos };
}

/** ¿Exige marcar la casilla explícita en la confirmación? (restringida o desconocida; nunca se asume permisiva). */
export const exigeCasillaLicencia = (l: LicenciaClasificada): boolean => l.clase === "restringida" || l.clase === "desconocida";

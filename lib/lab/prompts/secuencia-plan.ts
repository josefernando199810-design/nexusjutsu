// Planificación REGLAS (sin modelo) de una secuencia cinematográfica para la herramienta `planificarSecuencia` del asistente.
// Qué hace: a partir de un prompt general y N escenas (un número, o los textos de cada escena que el propio asistente ya redactó) devuelve la
// guía visual compartida y un prompt por escena en el formato de docs/lab/secuencia/CONTRATO_SECUENCIA.md, empaquetado como BORRADOR del
// destino «secuencia-cinematografica» (el usuario lo revisa y confirma; nada se crea ni se genera aquí). Es una PROPUESTA: lo que no se indicó
// (estilo, paleta, iluminación…) queda vacío y se lista en `supuestos`; nunca se inventan colores ni personajes.
// Determinista y sin E/S (probado sin Ollama). Cuando el módulo de secuencia exista, su propio `planificar` con modelo puede refinarlo.
import { createHash } from "node:crypto";
import { BLOQUEOS_GUIA, CALIDADES, ESTILOS, MAX_ESCENAS_PLAN, type Borrador, type Calidad, type Estilo, type PlanSecuenciaBorrador } from "./borradores.ts";

export type EntradaPlanSecuencia = {
  prompt: string;
  /** Número de escenas (1..12) o los textos de cada escena (el asistente ya los redactó). */
  escenas: number | string[];
  titulo?: string; estilo?: string; paleta?: string[]; iluminacion?: string; direccion?: string; personajes?: string[]; bloqueos?: string[];
  /** Estilo/calidad del borrador (los de Crear imagen). */
  estiloGeneral?: string; calidad?: string;
};
export type ResultadoPlanSecuencia = {
  plan: PlanSecuenciaBorrador; borrador: Borrador; origen: "escenas-del-asistente" | "reglas";
  /** Lo que se decidió por defecto o no se indicó: el usuario debe revisarlo. */
  supuestos: string[]; nota: string;
};

const ENCUADRES = ["plano general que sitúa el lugar", "plano medio de la acción principal", "primer plano de la emoción o el detalle clave", "plano detalle de un objeto importante", "contrapicado que da fuerza al personaje", "picado que muestra el espacio", "plano subjetivo desde el personaje", "plano de cierre amplio"] as const;
export const BLOQUEOS_POR_DEFECTO = ["identidad", "rostro", "proporciones", "vestimenta", "estilo", "paleta", "iluminacion"] as const;

/** Trozos narrativos del prompt: por frases, y dentro de ellas por conectores temporales («luego», «después», «entonces»). */
export function trocearNarracion(texto: string): string[] {
  return texto.split(/\n+|(?<=[.!?;])\s+/).flatMap((f) => f.split(/,?\s+(?:y luego|luego|después|despues|entonces|más tarde|finalmente)\s+/i)).map((x) => x.trim().replace(/[.;]+$/, "")).filter(Boolean);
}
/** Reparte `trozos` en exactamente `n` grupos contiguos (n ≤ trozos.length). */
function agrupar(trozos: string[], n: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < n; i++) out.push(trozos.slice(Math.floor((i * trozos.length) / n), Math.floor(((i + 1) * trozos.length) / n)).join(". "));
  return out;
}

export function semillaDe(texto: string): number { return createHash("sha256").update(texto).digest().readUInt32BE(0) % 2 ** 31; }

export function planificarSecuenciaReglas(e: EntradaPlanSecuencia): ResultadoPlanSecuencia {
  const prompt = e.prompt.trim();
  const supuestos: string[] = [];
  let beats: string[];
  let origen: ResultadoPlanSecuencia["origen"];
  if (Array.isArray(e.escenas)) {
    beats = e.escenas.map((x) => x.trim()).filter(Boolean).slice(0, MAX_ESCENAS_PLAN);
    origen = "escenas-del-asistente";
    if (!beats.length) throw new Error("La lista de escenas está vacía.");
  } else {
    const n = Math.max(1, Math.min(MAX_ESCENAS_PLAN, Math.round(e.escenas)));
    const trozos = trocearNarracion(prompt);
    origen = "reglas";
    if (trozos.length >= n) beats = agrupar(trozos, n);
    else {
      beats = Array.from({ length: n }, (_, i) => `${trozos[Math.floor((i * trozos.length) / n)] ?? prompt}. Encuadre: ${ENCUADRES[i % ENCUADRES.length]}`);
      supuestos.push(`El texto solo tiene ${trozos.length} momento(s) narrativo(s) para ${n} escenas: se repiten con encuadres distintos. Reescribe cada escena si necesitas más progresión.`);
    }
    supuestos.push("Las escenas salen de dividir el prompt por frases (reglas, sin modelo): revísalas y edítalas antes de generar.");
  }
  const n = beats.length;
  const bloqueos = (e.bloqueos?.length ? e.bloqueos : [...BLOQUEOS_POR_DEFECTO]).filter((b) => (BLOQUEOS_GUIA as readonly string[]).includes(b));
  if (!e.bloqueos?.length) supuestos.push(`Bloqueos de la guía por defecto (identidad, rostro, proporciones, vestimenta, estilo, paleta, iluminación): ajústalos si quieres variar algo entre escenas.`);
  if (!e.estilo?.trim()) supuestos.push("No se indicó estilo visual: la guía queda vacía (complétala para que las escenas sean coherentes).");
  if (!e.paleta?.length) supuestos.push("No se indicó paleta: queda vacía (no se inventan colores).");
  if (!e.iluminacion?.trim()) supuestos.push("No se indicó iluminación.");
  if (!e.personajes?.length) supuestos.push("No se indicaron personajes de la biblioteca: añádelos en la guía para mantener su identidad.");
  const titulo = (e.titulo?.trim() || prompt.replace(/\s+/g, " ").slice(0, 60)).slice(0, 120);
  const plan: PlanSecuenciaBorrador = {
    titulo,
    guia: { personajes: [...(e.personajes ?? [])], estilo: (e.estilo ?? "").trim().slice(0, 600), paleta: [...(e.paleta ?? [])], iluminacion: (e.iluminacion ?? "").trim().slice(0, 600), direccion: (e.direccion ?? "").trim().slice(0, 600), bloqueos, semillaBase: semillaDe(prompt) },
    escenas: beats.map((b, i) => ({ orden: i + 1, prompt: `Escena ${i + 1} de ${n}: ${b}. Mantén la identidad, el vestuario y el estilo de la guía visual compartida.`.slice(0, 1500) })),
  };
  const estilo = (ESTILOS as readonly string[]).includes(e.estiloGeneral ?? "") ? (e.estiloGeneral as Estilo) : "Auto";
  const calidad = (CALIDADES as readonly string[]).includes(e.calidad ?? "") ? (e.calidad as Calidad) : "Normal";
  return {
    plan, origen, supuestos,
    borrador: { destino: "secuencia-cinematografica", prompt: prompt.slice(0, 8000), referencias: [], estilo, calidad, plan },
    nota: "Es una PROPUESTA en borrador: no se ha creado ninguna secuencia ni generado ninguna imagen. El usuario debe revisar y confirmar; la generación la lanza él desde «Secuencia cinematográfica», escena a escena.",
  };
}

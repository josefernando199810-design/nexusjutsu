// Secuencia cinematográfica — del prompt general a los prompts individuales de cada escena.
// Dos caminos y NUNCA se inventa un resultado del asistente:
//   · «asistente»: si hay un modelo de lenguaje local (el mismo que usa «Creación de prompts», API OpenAI-compatible en 127.0.0.1) se le
//     pide un JSON con exactamente N prompts; si responde otra cosa, falla o no existe, se usa el camino de reglas y se AVISA.
//   · «reglas»: determinista y sin IA. Si el texto ya trae las escenas (líneas numeradas, viñetas, «---» o párrafos separados) se usan
//     tal cual; si es una sola idea, se reparte a lo largo de un arco narrativo fijo con tipos de plano (establecedor, medio, detalle…).
// El resultado son prompts EDITABLES por escena; la guía visual (estilo, personajes, paleta…) NO se repite aquí: se añade al generar.
import { MAX_ESCENAS } from "./tipos.ts";

export type FuentePlan = "reglas" | "asistente";
export type ResultadoPlan = { prompts: string[]; fuente: FuentePlan; aviso?: string };
/** Función de chat inyectada (el servidor la construye con el modelo local); devuelve el texto completo de la respuesta. */
export type ChatPlan = (sistema: string, usuario: string, senal?: AbortSignal) => Promise<string>;

export const ARCO: readonly { momento: string; plano: string }[] = [
  { momento: "apertura: presenta el lugar y la atmósfera", plano: "plano general establecedor" },
  { momento: "presentación del protagonista", plano: "plano medio" },
  { momento: "el protagonista empieza a actuar", plano: "plano americano" },
  { momento: "detalle significativo del entorno o del objeto clave", plano: "plano detalle" },
  { momento: "aparece el conflicto o el reto", plano: "plano medio corto" },
  { momento: "tensión creciente", plano: "plano contrapicado" },
  { momento: "reacción emocional", plano: "primer plano" },
  { momento: "punto álgido", plano: "plano general dinámico" },
  { momento: "giro o revelación", plano: "plano picado" },
  { momento: "consecuencia inmediata", plano: "plano medio" },
  { momento: "calma tras el clímax", plano: "plano conjunto" },
  { momento: "cierre y despedida", plano: "plano general final" },
];

/** Escenas ya escritas en el texto: líneas numeradas o con viñeta, bloques separados por «---», o párrafos separados por línea en blanco. */
export function escenasExplicitas(texto: string): string[] {
  const t = texto.replace(/\r/g, "").trim();
  if (!t) return [];
  const limpiar = (s: string) => s.replace(/^\s*(?:\d{1,2}\s*[.)\-:]|[-*•])\s*/, "").replace(/\s+/g, " ").trim();
  if (/^\s*-{3,}\s*$/m.test(t)) { const b = t.split(/^\s*-{3,}\s*$/m).map(limpiar).filter(Boolean); if (b.length >= 2) return b; }
  const lineas = t.split("\n").map((l) => l.trim()).filter(Boolean);
  const marcadas = lineas.filter((l) => /^(?:\d{1,2}\s*[.)\-:]|[-*•])\s+\S/.test(l));
  if (marcadas.length >= 2 && marcadas.length >= lineas.length / 2) return marcadas.map(limpiar);
  const parrafos = t.split(/\n\s*\n/).map(limpiar).filter(Boolean);
  return parrafos.length >= 2 ? parrafos : [];
}

export function planificarPorReglas(promptGeneral: string, cantidad: number): ResultadoPlan {
  const n = Math.max(1, Math.min(MAX_ESCENAS, Math.trunc(cantidad)));
  const texto = promptGeneral.trim();
  if (!texto) return { prompts: [], fuente: "reglas", aviso: "Escribe el prompt general de la secuencia." };
  const dadas = escenasExplicitas(texto);
  const avisos: string[] = [];
  if (dadas.length) {
    const prompts = dadas.slice(0, n);
    if (dadas.length > n) avisos.push(`El texto describe ${dadas.length} escenas y se pidieron ${n}: se usaron las ${n} primeras.`);
    if (dadas.length < n) {
      avisos.push(`El texto describe ${dadas.length} escenas y se pidieron ${n}: las ${n - dadas.length} restantes se completan con planos del arco narrativo.`);
      for (let i = dadas.length; i < n; i++) prompts.push(`${ARCO[i % ARCO.length].plano}, ${texto.split("\n")[0].slice(0, 200)}, ${ARCO[i % ARCO.length].momento}`);
    }
    return { prompts, fuente: "reglas", ...(avisos.length ? { aviso: avisos.join(" ") } : {}) };
  }
  const idea = texto.replace(/\s+/g, " ").slice(0, 400);
  const prompts = Array.from({ length: n }, (_, i) => {
    // Reparto uniforme del arco: con 7 escenas se cubren apertura, desarrollo, clímax y cierre.
    const k = n === 1 ? 0 : Math.round((i * (ARCO.length - 1)) / (n - 1));
    const b = ARCO[n > ARCO.length ? i % ARCO.length : k];
    return `${b.plano}: ${idea}. Momento de la secuencia ${i + 1} de ${n}: ${b.momento}.`;
  });
  return { prompts, fuente: "reglas" };
}

const SISTEMA = `Eres un director de fotografía. Divides una idea en escenas de una secuencia de imágenes cinematográficas coherentes.
Responde SOLO con un array JSON de cadenas de texto, sin explicaciones ni markdown. Cada cadena es el prompt de UNA imagen: describe sujeto,
acción, plano y encuadre. No repitas el estilo visual general ni la paleta (se añaden aparte). Mantén los mismos personajes en todas.`;

/** Extrae el primer array JSON de cadenas de una respuesta de modelo (tolera texto o cercos ``` alrededor). */
export function extraerArray(respuesta: string): string[] | null {
  const ini = respuesta.indexOf("["), fin = respuesta.lastIndexOf("]");
  if (ini < 0 || fin <= ini) return null;
  try {
    const v = JSON.parse(respuesta.slice(ini, fin + 1)) as unknown;
    if (!Array.isArray(v) || !v.every((x) => typeof x === "string")) return null;
    return v.map((x: string) => x.trim()).filter(Boolean);
  } catch { return null; }
}

export async function planificar(o: { promptGeneral: string; cantidad: number; guiaTexto?: string; chat?: ChatPlan | null; senal?: AbortSignal }): Promise<ResultadoPlan> {
  const n = Math.max(1, Math.min(MAX_ESCENAS, Math.trunc(o.cantidad)));
  if (!o.promptGeneral.trim()) return { prompts: [], fuente: "reglas", aviso: "Escribe el prompt general de la secuencia." };
  if (!o.chat) return { ...planificarPorReglas(o.promptGeneral, n), aviso: "Planificado con reglas (no hay asistente local disponible): no se ha usado ninguna IA." };
  try {
    const usuario = `Idea general: ${o.promptGeneral.trim().slice(0, 2000)}\n${o.guiaTexto ? `Guía visual (ya se añadirá a cada imagen): ${o.guiaTexto.slice(0, 600)}\n` : ""}Número exacto de escenas: ${n}.`;
    const lista = extraerArray(await o.chat(SISTEMA, usuario, o.senal));
    if (lista && lista.length === n && lista.every((p) => p.length <= 1500)) return { prompts: lista, fuente: "asistente" };
    const reglas = planificarPorReglas(o.promptGeneral, n);
    return { ...reglas, aviso: `El asistente local no devolvió exactamente ${n} prompts válidos; se usaron las reglas.` };
  } catch (e) {
    const reglas = planificarPorReglas(o.promptGeneral, n);
    return { ...reglas, aviso: `El asistente local no respondió (${(e as Error).message?.slice(0, 120) || "error"}); se usaron las reglas.` };
  }
}

/*
 * Genjutsu Control · anatomía: aviso claro al usuario cuando el sustituto se mueve con máscaras + flujo («modo flujo»).
 *
 * Qué hace: decisión del usuario (2026-12-04): cuando no existe un mapeo anatómico compatible (ave o serpentiforme sin
 * correspondencia de huesos explícita y válida, u «otro») se CONSERVA el modo de máscaras y flujo de movimiento, pero siempre se informa
 * de sus limitaciones: qué se controla, qué NO (articulaciones, alas, pose fina…), qué calidad esperar y qué control se deja de usar. El
 * texto sale de aquí para que la pantalla, etapas.json/plan y el resultado del trabajo digan exactamente lo mismo.
 * Reglas: nunca esqueleto humano para animales; ninguna rebaja de calidad en silencio (`controlesNoUsados` y `otrosAjustesDeCalidad`
 * lo declaran; hoy el plan no cambia ningún otro ajuste, y si algún motor lo hiciera debe añadirlo ahí).
 * Puro. Lo usan: genjutsu/etapas.ts (plan), app/ejecutores/genjutsu-etapas.ts (etapas.json, aviso-anatomia.json) y
 * app/paginas/genjutsu.ts (pantalla). Sin verificar: calidad real del modo flujo (ningún modelo se ha ejecutado aquí).
 */
import type { Anatomia } from "../personajes.ts";
import type { ControlReferencia } from "./topologias.ts";

export interface AvisoAnatomia {
  anatomia: Anatomia;
  modo: "flujo";
  titulo: string;
  resumen: string;
  seControla: string[];
  noSeControla: string[];
  calidadEsperada: string;
  /** Controles que el modo flujo NO usa y sí usaría un esqueleto (p. ej. «pose»). */
  controlesNoUsados: ControlReferencia[];
  /** Otros ajustes de menor calidad que implique este modo (hoy ninguno: el plan no los define). */
  otrosAjustesDeCalidad: string[];
  /** Cómo evitarlo (solo ave y serpentiforme tienen editor de correspondencias). */
  alternativa: string;
  /** El aviso completo en una sola cadena (archivo del resultado, registro). */
  texto: string;
}

const SE_CONTROLA = [
  "La silueta y la posición general del personaje en cada fotograma (máscaras por regiones).",
  "El ritmo y el desplazamiento global, tomados del movimiento del vídeo de origen (flujo de movimiento).",
];
const NO_SE_CONTROLA: Record<"ave" | "serpentiforme" | "otro", string[]> = {
  ave: [
    "Las articulaciones: no hay esqueleto del ave que las guíe (alas, patas, cuello).",
    "Las alas: abrirlas, plegarlas o batirlas con precisión. Los brazos de la persona NO se convierten en alas salvo que definas la correspondencia de huesos.",
    "La pose fina: posición de las patas, giro de la cabeza o del pico, cola.",
  ],
  serpentiforme: [
    "Las articulaciones: no hay cadena de puntos del cuerpo que las guíe.",
    "La curvatura exacta del cuerpo: cada ondulación la decide el modelo, no el movimiento de la persona.",
    "La pose fina: qué parte avanza primero (cabeza o cola), giro de la cabeza, enrollamientos.",
  ],
  otro: [
    "Las articulaciones: no se asume ningún esqueleto para este personaje.",
    "Partes concretas (extremidades, apéndices, alas…): se mueven como regiones de la imagen, no como huesos.",
    "La pose fina y la orientación exacta de cada parte.",
  ],
};
const CALIDAD = "Menor fidelidad de movimiento que con esqueleto: el resultado sigue la silueta y el ritmo, no la pose. Pueden aparecer partes que se deforman, se funden o se mueven de forma poco natural, y es más probable tener que repetir fragmentos. Es una estimación: no se ha validado con modelos reales.";

/** ¿Este destino se mueve con máscaras + flujo? ave/serpentiforme solo si NO hay un mapeo explícito válido; «otro» siempre. */
export function usaModoFlujo(anatomia: Anatomia, mapeoExplicitoValido: boolean): boolean {
  if (anatomia === "otro") return true;
  if (anatomia === "ave" || anatomia === "serpentiforme") return !mapeoExplicitoValido;
  return false;
}

/** Aviso del modo flujo para una anatomía (sin esqueleto). Para humanoide/cuadrúpedo (con esqueleto) y mapeo válido: null. */
export function avisoModoFlujo(anatomia: Anatomia, opciones: { mapeoExplicito?: boolean } = {}): AvisoAnatomia | null {
  if (!usaModoFlujo(anatomia, opciones.mapeoExplicito === true)) return null;
  const a = anatomia as "ave" | "serpentiforme" | "otro";
  const nombre = a === "ave" ? "un ave" : a === "serpentiforme" ? "un cuerpo serpentiforme" : "este tipo de personaje («otro»)";
  const alternativa = a === "otro"
    ? "Para este tipo de personaje no hay editor de correspondencias: se usa siempre este modo."
    : `Si necesitas más control, rellena la tabla de correspondencia de huesos (persona → ${a === "ave" ? "ave" : "serpentiforme"}): con una tabla válida se usa el mapeo explícito en lugar de este modo.`;
  const resumen = `No hay un mapeo anatómico compatible para ${nombre}${a === "otro" ? "" : " (mientras no definas la correspondencia de huesos)"}: se usa el modo de máscaras y movimiento (flujo). Se mantiene, pero con limitaciones. Nunca se aplica un esqueleto humano a un animal.`;
  const base: Omit<AvisoAnatomia, "texto"> = {
    anatomia, modo: "flujo", titulo: "Modo máscaras y movimiento (flujo): limitaciones", resumen,
    seControla: [...SE_CONTROLA], noSeControla: [...NO_SE_CONTROLA[a]], calidadEsperada: CALIDAD,
    controlesNoUsados: ["pose"], otrosAjustesDeCalidad: [], alternativa,
  };
  const texto = [
    base.titulo, resumen, "",
    "Qué se controla:", ...base.seControla.map((x) => `- ${x}`), "",
    "Qué NO se controla:", ...base.noSeControla.map((x) => `- ${x}`), "",
    `Calidad esperada: ${CALIDAD}`,
    "Control que no se usa en este modo: pose (solo se usan máscara, profundidad y flujo de movimiento).",
    "Otros ajustes de menor calidad: ninguno; este modo no cambia por sí mismo la resolución, los pasos ni el modelo (si algún motor lo hiciera, se anotaría aquí).",
    alternativa,
  ].join("\n");
  return { ...base, texto };
}

export interface AvisoDePlan extends AvisoAnatomia { origenId: string; destinoId: string }

/** Avisos de un plan: uno por asignación cuya transferencia salió en modo «flujo» (calculado por etapas.ts). */
export function avisosDeAsignaciones(asignaciones: Array<{ origenId: string; destinoId: string; anatomia: Anatomia; mapeo?: unknown }>, transferencias: Array<{ origenId: string; modo: string }>): AvisoDePlan[] {
  const out: AvisoDePlan[] = [];
  for (const a of asignaciones) {
    const t = transferencias.find((x) => x.origenId === a.origenId);
    if (t?.modo !== "flujo") continue;
    const av = avisoModoFlujo(a.anatomia, { mapeoExplicito: false });
    if (av) out.push({ origenId: a.origenId, destinoId: a.destinoId, ...av });
  }
  return out.sort((x, y) => (x.origenId < y.origenId ? -1 : 1));
}

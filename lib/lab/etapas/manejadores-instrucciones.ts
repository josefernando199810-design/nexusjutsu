// Manejador REAL de la etapa 7 «instrucciones» de GENJUTSU (CPU, sin GPU ni asistente: texto determinista).
// Qué hace: compone las instrucciones por personaje a partir de la instrucción de la persona, las referencias, la anatomía de cada destino,
// el modo de transferencia (esqueleto / máscaras + flujo) y lo que se debe preservar. Escribe `instrucciones.json` (campo `instruccion` =
// prompt global que lee la etapa 10: manejadores-fragmentos.ts `promptDeInstrucciones`; `personajes` = una instrucción por personaje y
// `negativo`) y `asignaciones.json` (origen -> destino, anatomía, modo, referencias, avisos). Si se inyecta `refinar` (p. ej. el asistente
// local) se le pide mejorar el texto: se acepta solo si responde algo razonable y se anota; sin él, o si falla, el texto determinista vale
// igual (nunca depende del asistente). El mismo texto sale siempre de las mismas entradas (reanudable y verificable por sha256).
// Depende de: ../genjutsu/control-pose.ts, ./ejecutar.ts. Sin verificar: calidad de los prompts con un modelo real de vídeo.
import { resolverControl } from "../genjutsu/control-pose.ts";
import type { MapeoExplicito } from "../genjutsu/anatomia/transferencia.ts";
import type { TopologiaId } from "../genjutsu/esqueletos.ts";
import type { Anatomia } from "../genjutsu/personajes.ts";
import type { Manejador } from "./ejecutar.ts";

export type AsignacionInstrucciones = { origenId: string; destinoId: string; anatomia: Anatomia; mapeo?: MapeoExplicito; referencias: string[] };
export type OpcionesInstrucciones = {
  asignaciones: AsignacionInstrucciones[];
  herramienta: "video_con_referencia" | "intercambio_movimiento";
  /** Refinado opcional (asistente local): devuelve el texto mejorado o null. Si lanza o devuelve algo inválido, se ignora. */
  refinar?: (texto: string) => Promise<string | null>;
};

export const NEGATIVO_POR_DEFECTO = "blurry, low quality, worst quality, deformed, extra limbs, distorted face, inconsistent identity, flickering, jpeg artifacts, subtitles, watermark";
const ANATOMIA_ES: Record<Anatomia, string> = { humanoide: "humano", cuadrupedo: "cuadrúpedo", ave: "ave", serpentiforme: "serpentiforme", otro: "objeto o criatura" };
const MAX = 2000;
const json = (v: unknown) => JSON.stringify(v, null, 1);
const esObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export function componerInstrucciones(o: OpcionesInstrucciones, instruccion: string, preservar: Record<string, boolean>, topologia: TopologiaId = "dwpose133") {
  const base = instruccion.trim();
  const personajes = o.asignaciones.map((a, i) => {
    let control: string, avisos: string[];
    try { const c = resolverControl(a, topologia); control = c.tipo === "esqueleto" ? `esqueleto ${c.topologiaDestino} (${c.modo})` : "máscaras + flujo (sin esqueleto)"; avisos = c.avisos; }
    catch (e) { control = "sin control válido"; avisos = [e instanceof Error ? e.message : String(e)]; }
    const sujeto = o.herramienta === "intercambio_movimiento" ? `Sustituir a «${a.origenId}» por el sujeto de la referencia ${i + 1}` : `Mostrar al sujeto de la referencia ${i + 1}`;
    const texto = `${sujeto} (${ANATOMIA_ES[a.anatomia]}), manteniendo su identidad, aspecto y proporciones; el movimiento sigue el vídeo de origen (${control}).`;
    return { origenId: a.origenId, destinoId: a.destinoId, anatomia: a.anatomia, referencia: i + 1, control, texto, avisos };
  });
  const conserva = [preservar.movimiento !== false ? "el ritmo y los gestos" : null, preservar.audio !== false ? "el audio" : null, preservar.camara !== false ? "el encuadre y el movimiento de cámara" : null, preservar.labios ? "los labios" : null].filter(Boolean).join(", ");
  const partes = [base, ...personajes.map((p) => p.texto), conserva ? `Conservar ${conserva} del vídeo original.` : ""].filter(Boolean);
  return { instruccion: partes.join(" ").slice(0, MAX), personajes, negativo: NEGATIVO_POR_DEFECTO };
}

export function manejadorInstrucciones(o: OpcionesInstrucciones): Record<string, Manejador> {
  return {
    async instrucciones(ctx) {
      const p = esObj(ctx.etapa.params) ? ctx.etapa.params : {};
      const instruccion = typeof p.instruccion === "string" ? p.instruccion : "";
      const preservar = esObj(p.preservar) ? Object.fromEntries(Object.entries(p.preservar).map(([k, v]) => [k, v === true])) : {};
      const topologia = esObj(ctx.etapa.params) && typeof (ctx.etapa.params as { topologia?: unknown }).topologia === "string" ? undefined : undefined;
      const c = componerInstrucciones(o, instruccion, preservar, topologia);
      let refinado: { usado: boolean; motivo: string } = { usado: false, motivo: "Texto determinista (sin asistente)." };
      let texto = c.instruccion;
      if (o.refinar) {
        try {
          const r = await o.refinar(c.instruccion);
          if (typeof r === "string" && r.trim().length >= 10 && r.trim().length <= MAX) { texto = r.trim(); refinado = { usado: true, motivo: "Refinado por el asistente local." }; }
          else refinado = { usado: false, motivo: "El asistente no devolvió un texto válido; se mantiene el determinista." };
        } catch (e) { refinado = { usado: false, motivo: `El asistente no estuvo disponible (${e instanceof Error ? e.message.slice(0, 80) : "error"}); se mantiene el determinista.` }; }
      }
      const asignaciones = o.asignaciones.map((a) => ({ origenId: a.origenId, destinoId: a.destinoId, anatomia: a.anatomia, referencias: a.referencias.length, control: c.personajes.find((x) => x.origenId === a.origenId)?.control ?? "", avisos: c.personajes.find((x) => x.origenId === a.origenId)?.avisos ?? [] }));
      return { archivos: [
        { nombre: "instrucciones.json", datos: json({ version: 1, herramienta: o.herramienta, instruccion: texto, instruccionDeterminista: c.instruccion, personajes: c.personajes, negativo: c.negativo, preservar, refinado,
          nota: "Un único prompt global para todos los fragmentos (la etapa 10 lo lee de `instruccion`); el texto por personaje va en `personajes`." }) },
        { nombre: "asignaciones.json", datos: json({ version: 1, asignaciones }) },
      ] };
    },
  };
}

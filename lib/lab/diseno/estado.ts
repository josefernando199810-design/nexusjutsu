// Estado de interacción del nuevo diseño (prioridad 4): reductores PUROS que convierten contratos del laboratorio en
// lo que pintan los componentes de ./componentes.ts. Sin React: se prueban con node:test y la interfaz los usa con
// useReducer. Integración: la página del asistente aplica `aplicarEvento` a cada evento SSE de asistente.ts; la de
// generación pasa el plan por `vistaPlan`; el editor de vídeo usa `editarRegiones`.
import type { EventoAsistente } from "../prompts/asistente.ts";
import type { PlanSeleccion } from "../seleccion/planificador.ts";
import type { BorradorVista, MensajeVista, PlanVista, RegionVista } from "./componentes.ts";

// ---- Conversación (borradores[].mensaje = índice del mensaje que lo propuso) ---------------------------------------------------------------------------------------------
export type EstadoChat = { mensajes: MensajeVista[]; borradores: (BorradorVista & { token: string | null; mensaje: number })[]; avisos: string[]; error: string | null; ocupado: boolean };
export const chatInicial = (): EstadoChat => ({ mensajes: [], borradores: [], avisos: [], error: null, ocupado: false });

export function enviarUsuario(s: EstadoChat, texto: string): EstadoChat {
  if (s.ocupado || !texto.trim()) return s;
  return { ...s, ocupado: true, error: null, avisos: [], mensajes: [...s.mensajes, { rol: "user", texto: texto.trim() }] };
}

export function aplicarEvento(s: EstadoChat, e: EventoAsistente): EstadoChat {
  const ultimo = s.mensajes.at(-1);
  const conUltimo = (f: (m: MensajeVista) => MensajeVista) =>
    ultimo?.rol === "assistant" ? { ...s, mensajes: [...s.mensajes.slice(0, -1), f(ultimo)] } : s;
  switch (e.tipo) {
    case "inicio": return { ...s, mensajes: [...s.mensajes, { rol: "assistant", texto: "", estado: "generando", consultas: [] }] };
    case "texto": return conUltimo((m) => ({ ...m, texto: m.texto + e.delta }));
    case "herramienta": return conUltimo((m) => ({ ...m, consultas: [...(m.consultas ?? []), { nombre: e.nombre, ok: e.ok }] }));
    case "aviso": return { ...s, avisos: [...s.avisos, e.mensaje] };
    case "error": return { ...s, error: e.mensaje };
    case "fin": return { ...conUltimo((m) => ({ ...m, estado: e.estado })), ocupado: false };
    case "borrador": {
      const b = e.borrador;
      const errores = [...e.validacion.errors, ...(e.error ? [e.error] : [])];
      return {
        ...s,
        borradores: [...s.borradores, {
          destino: b.destino, prompt: b.prompt, estilo: b.estilo, calidad: b.calidad, referencias: b.referencias.length,
          errores, avisos: e.validacion.warnings, coste: e.preparado ? `${e.preparado.estimatedCost.unidades} unidades (aproximado)` : null,
          listo: e.validacion.ok && !!e.preparado, token: e.preparado?.confirmationToken ?? null, mensaje: s.mensajes.length - 1,
        }],
      };
    }
  }
}

// ---- Plan de selección ----------------------------------------------------------------------------------------
export function vistaPlan(p: PlanSeleccion): PlanVista {
  return {
    ok: p.ok, modelo: p.modelo?.resource.name ?? null, modo: p.modelo?.modo, loras: p.loras.map((l) => ({ nombre: l.resource.name, peso: l.weight })),
    workflow: p.workflow ? (p.workflow.workflowId ?? "Nuevo (se construye y valida)") : null, registro: p.registro, bloqueos: p.bloqueos, avisos: p.avisos,
  };
}

// ---- Editor de regiones ---------------------------------------------------------------------------------------
export type AccionRegion =
  | { tipo: "añadir"; region: Omit<RegionVista, "numero"> }
  | { tipo: "quitar"; numero: number }
  | { tipo: "editar"; numero: number; cambios: Partial<Omit<RegionVista, "numero">> }
  | { tipo: "mover"; numero: number; hacia: -1 | 1 };

/** Mantiene la numeración 1..n sin huecos (la que usan los prompts y el planificador) y valida tiempos y fuerza. */
export function editarRegiones(regiones: RegionVista[], a: AccionRegion, duracion: number): { regiones: RegionVista[]; error: string | null } {
  const renumerar = (rs: RegionVista[]) => rs.map((r, i) => ({ ...r, numero: i + 1 }));
  const validar = (r: Omit<RegionVista, "numero">): string | null => {
    if (!(r.inicio >= 0 && r.fin <= duracion && r.fin > r.inicio)) return `El tramo debe estar entre 0 y ${duracion} s y terminar después de empezar.`;
    if (!(r.fuerza >= 0 && r.fuerza <= 1)) return "La fuerza va de 0 a 100 %.";
    if (r.prompt.length > 2000) return "El prompt de la región es demasiado largo.";
    return null;
  };
  const i = "numero" in a ? regiones.findIndex((r) => r.numero === a.numero) : -1;
  if ("numero" in a && i === -1) return { regiones, error: "Esa región no existe." };
  switch (a.tipo) {
    case "añadir": {
      if (regiones.length >= 12) return { regiones, error: "Máximo 12 regiones por vídeo." };
      const e = validar(a.region);
      return e ? { regiones, error: e } : { regiones: renumerar([...regiones, { ...a.region, numero: 0 }]), error: null };
    }
    case "quitar": return { regiones: renumerar(regiones.filter((_, k) => k !== i)), error: null };
    case "editar": {
      const nueva = { ...regiones[i], ...a.cambios };
      const e = validar(nueva);
      return e ? { regiones, error: e } : { regiones: regiones.map((r, k) => (k === i ? nueva : r)), error: null };
    }
    case "mover": {
      const j = i + a.hacia;
      if (j < 0 || j >= regiones.length) return { regiones, error: null };
      const copia = [...regiones];
      [copia[i], copia[j]] = [copia[j], copia[i]];
      return { regiones: renumerar(copia), error: null };
    }
  }
}

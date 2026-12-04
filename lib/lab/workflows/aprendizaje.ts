// Registro de ejecuciones y elección de estrategia de workflow (Fase 6.9).
// IMPORTANTE: esto NO es entrenamiento de modelos ni modifica código. Solo guarda métricas reales de ejecuciones (lo que no se
// midió queda sin valor, nunca inventado) y aplica reglas deterministas para decidir qué workflow reutilizar. "Guardar mejora"
// crea una versión nueva en la biblioteca; nunca sobrescribe.
// Al integrarse: registrarEjecucion() debe llamarse desde la cola (lib/queue) al terminar un trabajo con los datos medidos;
// `ejecuciones` se respalda con lib/store. Depende de biblioteca.ts (permisos). Sin verificar: valores de umbrales con uso real.
import type { Actor, Almacen, Biblioteca, Fila, TipoWorkflow, VersionFila, WorkflowFila } from "./biblioteca.ts";

export type Hardware = { gpu?: string; vramTotalMb?: number; ramMb?: number; so?: string };
export type VersionesEjecucion = { motor?: string; modelos?: Record<string, string> };
export type EjecucionFila = {
  id: string;
  workflowId: string;
  version: number;
  ownerId: string;
  duracionMs: number;
  vramPicoMb: number | null; // null = no se midió
  exito: boolean;
  error: string | null;
  valoracion: number | null; // 1-5
  hardware: Hardware;
  versiones: VersionesEjecucion;
  createdAt: string;
};
export type DatosEjecucion = {
  workflowId: string;
  version: number;
  duracionMs: number;
  vramPicoMb?: number;
  exito: boolean;
  error?: string;
  valoracion?: number;
  hardware?: Hardware;
  versiones?: VersionesEjecucion;
};

export class ErrorAprendizaje extends Error {
  constructor(mensaje: string) {
    super(mensaje);
    this.name = "ErrorAprendizaje";
  }
}

export const UMBRALES = { minExitos: 3, tasaExito: 0.8, valoracionMedia: 4, similitudMinima: 0.3 };

function numeroNoNegativo(v: unknown, campo: string): number {
  if (typeof v !== "number" || !Number.isFinite(v) || v < 0) throw new ErrorAprendizaje(`${campo} debe ser un número no negativo.`);
  return v;
}
function validarValoracion(v: unknown): number {
  if (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > 5) throw new ErrorAprendizaje("La valoración debe ser un entero de 1 a 5.");
  return v;
}

export function crearRegistro(deps: { ejecuciones: Almacen<EjecucionFila>; biblioteca: Biblioteca; ahora?: () => Date }) {
  return {
    async registrarEjecucion(actor: Actor, datos: DatosEjecucion): Promise<EjecucionFila> {
      const w = await deps.biblioteca.obtener(actor, datos.workflowId); // "no encontrado" si es ajeno
      if (!Number.isInteger(datos.version) || datos.version < 1 || datos.version > w.versionActual) throw new ErrorAprendizaje("La versión del workflow no existe.");
      return deps.ejecuciones.insert({
        workflowId: w.id,
        version: datos.version,
        ownerId: actor.id,
        duracionMs: numeroNoNegativo(datos.duracionMs, "La duración"),
        vramPicoMb: datos.vramPicoMb === undefined ? null : numeroNoNegativo(datos.vramPicoMb, "La VRAM pico"),
        exito: datos.exito === true,
        error: datos.exito ? null : (datos.error ?? "Error sin detalle").slice(0, 500),
        valoracion: datos.valoracion === undefined ? null : validarValoracion(datos.valoracion),
        hardware: datos.hardware ?? {},
        versiones: datos.versiones ?? {},
        createdAt: (deps.ahora ?? (() => new Date()))().toISOString(),
      });
    },

    async valorar(actor: Actor, ejecucionId: string, valoracion: number): Promise<EjecucionFila> {
      const e = await deps.ejecuciones.get(ejecucionId);
      if (!e || (e.ownerId !== actor.id && actor.role !== "admin")) throw new ErrorAprendizaje("Ejecución no encontrada.");
      return (await deps.ejecuciones.update(ejecucionId, { valoracion: validarValoracion(valoracion) }))!;
    },

    async candidatos(actor: Actor): Promise<Candidato[]> {
      const visibles = await deps.biblioteca.listar(actor);
      const ejecuciones = (await deps.ejecuciones.list()).filter((e) => e.ownerId === actor.id || actor.role === "admin");
      return armarCandidatos(visibles, ejecuciones);
    },

    async elegir(actor: Actor, objetivo: Objetivo): Promise<Decision> {
      return chooseStrategy(objetivo, await this.candidatos(actor));
    },

    // Crea una versión nueva con el workflow mejorado; la anterior queda intacta.
    async guardarMejora(actor: Actor, workflowId: string, contenido: unknown, nota: string): Promise<VersionFila> {
      return (await deps.biblioteca.guardarVersion(actor, workflowId, contenido, `Mejora: ${nota}`)).version;
    },
  };
}

export type Estadisticas = { ejecuciones: number; exitos: number; tasaExito: number; valoraciones: number; valoracionMedia: number | null; duracionMedianaMs: number | null; vramPicoMaxMb: number | null };

export function estadisticas(ejecuciones: readonly EjecucionFila[]): Estadisticas {
  const exitos = ejecuciones.filter((e) => e.exito);
  const valoradas = ejecuciones.filter((e) => e.valoracion !== null).map((e) => e.valoracion as number);
  const duraciones = exitos.map((e) => e.duracionMs).sort((a, b) => a - b);
  const vram = ejecuciones.map((e) => e.vramPicoMb).filter((v): v is number => v !== null);
  return {
    ejecuciones: ejecuciones.length,
    exitos: exitos.length,
    tasaExito: ejecuciones.length ? exitos.length / ejecuciones.length : 0,
    valoraciones: valoradas.length,
    valoracionMedia: valoradas.length ? valoradas.reduce((a, b) => a + b, 0) / valoradas.length : null,
    duracionMedianaMs: duraciones.length ? duraciones[Math.floor((duraciones.length - 1) / 2)] : null,
    vramPicoMaxMb: vram.length ? Math.max(...vram) : null,
  };
}

export type Candidato = { workflow: WorkflowFila; stats: Estadisticas };
export function armarCandidatos(workflows: readonly WorkflowFila[], ejecuciones: readonly EjecucionFila[]): Candidato[] {
  return workflows.map((workflow) => ({ workflow, stats: estadisticas(ejecuciones.filter((e) => e.workflowId === workflow.id)) }));
}

export type Objetivo = { tipo: TipoWorkflow; herramienta?: string; texto?: string; etiquetas?: string[]; nodos?: string[]; modelos?: string[] };
export type Estrategia = "reutilizar_privado" | "adaptar_privado" | "evaluar_externo" | "construir_nuevo";
export type Decision = { estrategia: Estrategia; workflowId: string | null; motivo: string };

function palabras(texto: string): string[] {
  return texto.toLowerCase().split(/[^a-z0-9áéíóúñ]+/).filter((p) => p.length > 2);
}
function similitud(w: WorkflowFila, o: Objetivo): number {
  const a = new Set([...w.etiquetas, ...w.nodos.map((n) => n.toLowerCase()), ...w.modelos.map((m) => m.toLowerCase()), ...palabras(w.nombre)]);
  const b = new Set([...(o.etiquetas ?? []).map((e) => e.toLowerCase()), ...(o.nodos ?? []).map((n) => n.toLowerCase()), ...(o.modelos ?? []).map((m) => m.toLowerCase()), ...palabras(o.texto ?? "")]);
  if (a.size === 0 || b.size === 0) return 0;
  let comunes = 0;
  for (const x of b) if (a.has(x)) comunes++;
  return comunes / b.size; // fracción de los términos del objetivo que cubre el workflow
}
const ejecutable = (c: Candidato) => c.workflow.activo && c.workflow.validacion.valido && !c.workflow.validacion.requiereConversion;
const puntuacion = (c: Candidato) => c.stats.tasaExito * 10 + (c.stats.valoracionMedia ?? 0) + Math.min(c.stats.exitos, 20) / 20;

// Orden fijo: 1) privado probado, 2) adaptar privado similar, 3) evaluar externo validado, 4) construir uno nuevo validado.
export function chooseStrategy(objetivo: Objetivo, biblioteca: readonly Candidato[]): Decision {
  const mismoTipo = biblioteca.filter((c) => c.workflow.tipo === objetivo.tipo && (!objetivo.herramienta || !c.workflow.herramienta || c.workflow.herramienta === objetivo.herramienta));
  const privados = mismoTipo.filter((c) => c.workflow.origen === "privado");

  const probados = privados
    .filter((c) => ejecutable(c) && c.stats.exitos >= UMBRALES.minExitos && c.stats.tasaExito >= UMBRALES.tasaExito && c.stats.valoracionMedia !== null && c.stats.valoracionMedia >= UMBRALES.valoracionMedia)
    .filter((c) => similitud(c.workflow, objetivo) > 0 || !(objetivo.texto || objetivo.etiquetas?.length || objetivo.nodos?.length || objetivo.modelos?.length))
    .sort((a, b) => puntuacion(b) - puntuacion(a) || (a.workflow.id < b.workflow.id ? -1 : 1));
  if (probados.length) {
    const c = probados[0];
    return { estrategia: "reutilizar_privado", workflowId: c.workflow.id, motivo: `Tu workflow privado «${c.workflow.nombre}» está probado: ${c.stats.exitos} ejecuciones correctas (${Math.round(c.stats.tasaExito * 100)} % de éxito) y valoración media ${c.stats.valoracionMedia!.toFixed(1)}/5. Se reutiliza tal cual.` };
  }

  const parecidos = privados
    .filter((c) => c.workflow.validacion.valido && !c.workflow.validacion.requiereConversion)
    .map((c) => ({ c, s: similitud(c.workflow, objetivo) }))
    .filter((x) => x.s >= UMBRALES.similitudMinima)
    .sort((a, b) => b.s - a.s || puntuacion(b.c) - puntuacion(a.c) || (a.c.workflow.id < b.c.workflow.id ? -1 : 1));
  if (parecidos.length) {
    const { c, s } = parecidos[0];
    return { estrategia: "adaptar_privado", workflowId: c.workflow.id, motivo: `No hay un workflow privado probado, pero «${c.workflow.nombre}» se parece al objetivo (similitud ${Math.round(s * 100)} %). Se adapta y, si mejora, se guarda como versión nueva.` };
  }

  const externos = mismoTipo
    .filter((c) => c.workflow.origen === "externo" && c.workflow.validacion.valido && !c.workflow.validacion.requiereConversion && c.workflow.validacion.nodosFaltantes.length === 0)
    .sort((a, b) => puntuacion(b) - puntuacion(a) || (a.workflow.id < b.workflow.id ? -1 : 1));
  if (externos.length) {
    const c = externos[0];
    return { estrategia: "evaluar_externo", workflowId: c.workflow.id, motivo: `No hay privados útiles; el externo «${c.workflow.nombre}» (procedencia: ${c.workflow.procedencia ?? "desconocida"}) pasó la validación. Hay que evaluarlo antes de confiar en él.` };
  }

  return { estrategia: "construir_nuevo", workflowId: null, motivo: "No hay ningún workflow privado probado o similar ni externo validado para este objetivo. Se construye un grafo nuevo y se valida antes de usarlo." };
}
export type { Fila };

/**
 * Canalizaciones secuenciales multimotor.
 *
 * Qué hace: planificarCanalizacion() asigna motor a cada paso con elegirMotor(),
 * ordena por artefactos (sin ciclos), inserta carga/descarga entre motores
 * pesados distintos (nunca dos pesados cargados a la vez), omite pasos
 * opcionales no pedidos ni justificados y define artefactos de entrada/salida
 * para reanudar. ejecutarCanalizacion() ejecuta el plan con ejecutores
 * inyectados, respeta AbortSignal, reintenta SOLO el paso fallido según una
 * política inyectada y deja registro. No lanza procesos por sí misma: los ejecutores
 * reales están en lib/lab/motores/adaptadores/ (ffmpeg real, ComfyUI, LightX2V, RIFE/FILM/SeedVR2 como nodos de ComfyUI).
 * Un ejecutor que lanza `ErrorBloqueado` (falta un nodo, un motor o un modelo) deja el paso «bloqueado» con su motivo: no se
 * reintenta ni se simula como éxito, y la canalización se detiene con estado «bloqueada». Un error cualquiera de un adaptador
 * (también uno que lance fuera de un Error) acaba en «fallida»: nunca se propaga como excepción a quien llama.
 *
 * Al integrarse: el registro puede ir a lib/queue/.
 *
 * Sin verificar: ejecución real con modelos/GPU. Las pruebas son simuladas.
 */
import type { DeclaracionMotor, Operacion } from "./declaracion.ts";
import { elegirMotor } from "./selector.ts";
import type { ContextoSeleccion, ResultadoSeleccion, TareaMotor } from "./selector.ts";

export type PasoCanalizacion = {
  id: string;
  operacion: Operacion;
  modelo?: string;
  lora?: { familia: string };
  calidadSolicitada?: number;
  motorForzado?: string;
  permitirExperimental?: boolean;
  aceptaMenorCalidad?: boolean;
  /** Artefactos que consume (ids lógicos). */
  entradas: string[];
  /** Artefactos que produce (ids lógicos). */
  salidas: string[];
  /** Opcional: solo se ejecuta si `solicitado` o `justificadoPorEvaluacion`. */
  opcional?: boolean;
  solicitado?: boolean;
  justificadoPorEvaluacion?: boolean;
};

export type PasoPlanificado = {
  paso: PasoCanalizacion;
  /** "omitido" = paso opcional no pedido; no se ejecuta. */
  estado: "listo" | "omitido" | "requiere-confirmacion" | "esperar" | "sin-motor";
  motorId?: string;
  seleccion?: ResultadoSeleccion;
  entradas: string[];
  salidas: string[];
  motivo: string;
};

export type AccionPlan = { tipo: "cargar" | "ejecutar" | "descargar"; motorId: string; pasoId?: string; motivo?: string };

export type PlanCanalizacion = {
  ok: boolean;
  errores: string[];
  pasos: PasoPlanificado[];
  acciones: AccionPlan[];
  /** Pasos cuya selección baja la calidad y requieren confirmación explícita. */
  confirmacionesPendientes: string[];
};

export function planificarCanalizacion(
  pasos: readonly PasoCanalizacion[],
  motores: readonly DeclaracionMotor[],
  contexto: ContextoSeleccion,
  artefactosIniciales: readonly string[] = [],
): PlanCanalizacion {
  const errores: string[] = [];
  const porId = new Map<string, PasoCanalizacion>();
  const productor = new Map<string, string>();
  for (const p of pasos) {
    if (!p.id) errores.push("Hay un paso sin identificador.");
    if (porId.has(p.id)) errores.push(`El paso "${p.id}" está repetido.`);
    porId.set(p.id, p);
    for (const s of p.salidas) {
      if (productor.has(s) || artefactosIniciales.includes(s)) errores.push(`El artefacto "${s}" lo produce más de un paso (o ya existe al inicio).`);
      else productor.set(s, p.id);
    }
  }

  // Pasos opcionales omitidos: sus salidas son alias de sus entradas.
  const omitido = new Set<string>();
  const alias = new Map<string, string>();
  for (const p of pasos) {
    if (p.opcional && !p.solicitado && !p.justificadoPorEvaluacion) {
      if (p.entradas.length !== p.salidas.length) {
        errores.push(`El paso opcional "${p.id}" no puede omitirse limpiamente: sus entradas y salidas no se corresponden una a una.`);
      } else {
        omitido.add(p.id);
        p.salidas.forEach((s, i) => alias.set(s, p.entradas[i]));
      }
    }
  }
  const resolver = (a: string): string => {
    let x = a;
    const vistos = new Set<string>();
    while (alias.has(x) && !vistos.has(x)) {
      vistos.add(x);
      x = alias.get(x) as string;
    }
    return x;
  };

  // Dependencias por artefactos y ciclos (Kahn estable).
  const deps = new Map<string, Set<string>>();
  for (const p of pasos) {
    const d = new Set<string>();
    for (const e of p.entradas.map(resolver)) {
      const prod = productor.get(e);
      if (prod !== undefined) {
        if (prod === p.id) errores.push(`El paso "${p.id}" consume un artefacto que produce él mismo ("${e}").`);
        else d.add(prod);
      } else if (!artefactosIniciales.includes(e)) {
        errores.push(`El paso "${p.id}" necesita el artefacto "${e}", que nadie produce ni existe al inicio.`);
      }
    }
    deps.set(p.id, d);
  }
  const orden: PasoCanalizacion[] = [];
  const hecho = new Set<string>();
  while (orden.length < pasos.length) {
    const sig = pasos.find((p) => !hecho.has(p.id) && [...(deps.get(p.id) ?? [])].every((d) => hecho.has(d)));
    if (!sig) {
      const resto = pasos.filter((p) => !hecho.has(p.id)).map((p) => p.id);
      errores.push(`Hay un ciclo entre los pasos: ${resto.join(", ")}.`);
      break;
    }
    hecho.add(sig.id);
    orden.push(sig);
  }

  const planificados: PasoPlanificado[] = [];
  const confirmacionesPendientes: string[] = [];
  const mapa = new Map(motores.map((m) => [m.id, m]));
  for (const p of orden) {
    const ent = p.entradas.map(resolver);
    if (omitido.has(p.id)) {
      planificados.push({ paso: p, estado: "omitido", entradas: ent, salidas: [], motivo: "Paso opcional: no se pidió ni la evaluación lo justifica; no se fuerza." });
      continue;
    }
    const tarea: TareaMotor = {
      operacion: p.operacion,
      modelo: p.modelo,
      lora: p.lora,
      calidadSolicitada: p.calidadSolicitada,
      motorForzado: p.motorForzado,
      permitirExperimental: p.permitirExperimental,
      aceptaMenorCalidad: p.aceptaMenorCalidad,
    };
    const sel = elegirMotor(tarea, motores, contexto);
    let estado: PasoPlanificado["estado"] = "listo";
    if (sel.estado === "no-disponible") {
      estado = "sin-motor";
      errores.push(`Paso "${p.id}" sin motor: ${sel.motivo} ${sel.remedio}`);
    } else if (sel.estado === "esperar") {
      estado = "esperar";
      errores.push(`Paso "${p.id}" debe esperar: ${sel.motivo} ${sel.remedio}`);
    } else if (sel.estado === "propuesta-confirmacion") {
      estado = "requiere-confirmacion";
      confirmacionesPendientes.push(p.id);
    }
    planificados.push({ paso: p, estado, motorId: sel.motorId, seleccion: sel, entradas: ent, salidas: [...p.salidas], motivo: sel.motivo });
  }

  // Acciones: nunca dos motores pesados cargados a la vez.
  const acciones: AccionPlan[] = [];
  let cargado: string | null = null;
  for (const pp of planificados) {
    if (pp.estado === "omitido" || !pp.motorId) continue;
    const m = mapa.get(pp.motorId);
    if (!m) continue;
    if (m.pesado) {
      if (cargado !== null && cargado !== m.id) {
        acciones.push({ tipo: "descargar", motorId: cargado, motivo: `Liberar memoria antes de cargar ${m.id}.` });
        cargado = null;
      }
      if (cargado === null) {
        acciones.push({ tipo: "cargar", motorId: m.id, pasoId: pp.paso.id });
        cargado = m.id;
      }
    }
    acciones.push({ tipo: "ejecutar", motorId: m.id, pasoId: pp.paso.id });
  }
  if (cargado !== null) acciones.push({ tipo: "descargar", motorId: cargado, motivo: "Fin de la canalización." });

  return { ok: errores.length === 0, errores, pasos: planificados, acciones, confirmacionesPendientes };
}

// ---------------------------------------------------------------- ejecución

/** Falta algo que no se arregla reintentando (nodo, motor, modelo): el paso queda «bloqueado» con este motivo. */
export class ErrorBloqueado extends Error {
  readonly bloqueado = true;
  constructor(motivo: string) { super(motivo); this.name = "ErrorBloqueado"; }
}
export const esErrorBloqueado = (e: unknown): e is ErrorBloqueado => typeof e === "object" && e !== null && (e as { bloqueado?: unknown }).bloqueado === true;

export type EjecutorMotor = {
  cargar(): Promise<void>;
  /** Devuelve las referencias (rutas/ids) de los artefactos producidos, por id lógico. */
  ejecutar(paso: PasoPlanificado, senal: AbortSignal | undefined, artefactos: Readonly<Record<string, string>>): Promise<Record<string, string>>;
  descargar(): Promise<void>;
};

export type PoliticaReintento = {
  maxIntentos: number;
  /** Decide si este error merece otro intento (p. ej. no reintentar OOM sin cambiar nada). */
  reintentable(error: unknown, intento: number, paso: PasoPlanificado): boolean;
  /** Pausa entre intentos (inyectada para no depender de tiempo real). */
  esperar?(intento: number, senal: AbortSignal | undefined): Promise<void>;
};

export type EntradaRegistro = {
  orden: number;
  momento: number;
  evento: "cargar" | "descargar" | "inicio" | "fin" | "fallo" | "reintento" | "omitido" | "reanudado" | "cancelado" | "error-descarga" | "bloqueado";
  pasoId?: string;
  motorId?: string;
  intento?: number;
  detalle?: string;
};

export type OpcionesEjecucion = {
  politica: PoliticaReintento;
  senal?: AbortSignal;
  /** Pasos con calidad menor que el usuario confirmó. */
  confirmados?: readonly string[];
  /** Artefactos ya existentes (reanudación): artefacto -> referencia. */
  artefactosExistentes?: Readonly<Record<string, string>>;
  ahora?: () => number;
};

export type ResultadoEjecucion = {
  estado: "completada" | "cancelada" | "fallida" | "rechazada" | "bloqueada";
  registro: EntradaRegistro[];
  artefactos: Record<string, string>;
  pasosCompletados: string[];
  pasoFallido?: string;
  /** Con estado «bloqueada»: el paso que no pudo ejecutarse (el motivo va en `error`, sin «falló»). */
  pasoBloqueado?: string;
  error?: string;
};

const mensajeDe = (e: unknown) => (e instanceof Error ? e.message : String(e));

export async function ejecutarCanalizacion(
  plan: PlanCanalizacion,
  ejecutores: Readonly<Record<string, EjecutorMotor>>,
  motores: readonly DeclaracionMotor[],
  opciones: OpcionesEjecucion,
): Promise<ResultadoEjecucion> {
  const registro: EntradaRegistro[] = [];
  const ahora = opciones.ahora ?? (() => Date.now());
  const log = (e: Omit<EntradaRegistro, "orden" | "momento">) => registro.push({ orden: registro.length + 1, momento: ahora(), ...e });
  const artefactos: Record<string, string> = { ...(opciones.artefactosExistentes ?? {}) };
  const completados: string[] = [];
  const base = (estado: ResultadoEjecucion["estado"], extra: Partial<ResultadoEjecucion> = {}): ResultadoEjecucion => ({
    estado,
    registro,
    artefactos,
    pasosCompletados: completados,
    ...extra,
  });

  if (!plan.ok) {
    return base("rechazada", { error: `El plan no es ejecutable: ${plan.errores.join(" ")}` });
  }
  const sinConfirmar = plan.confirmacionesPendientes.filter((id) => !(opciones.confirmados ?? []).includes(id));
  if (sinConfirmar.length > 0) {
    return base("rechazada", { error: `Faltan confirmaciones de calidad menor para: ${sinConfirmar.join(", ")}.` });
  }
  const pesado = new Map(motores.map((m) => [m.id, m.pesado]));
  const senal = opciones.senal;
  let cargado: string | null = null;

  const descargarActual = async (motivo: string) => {
    if (cargado === null) return;
    const id = cargado;
    cargado = null;
    try {
      await ejecutores[id]?.descargar();
      log({ evento: "descargar", motorId: id, detalle: motivo });
    } catch (e) {
      log({ evento: "error-descarga", motorId: id, detalle: mensajeDe(e) });
    }
  };

  try {
    for (const pp of plan.pasos) {
      const id = pp.paso.id;
      if (pp.estado === "omitido") {
        log({ evento: "omitido", pasoId: id, detalle: pp.motivo });
        continue;
      }
      if (senal?.aborted) {
        log({ evento: "cancelado", pasoId: id });
        return base("cancelada");
      }
      // Reanudación: si todas las salidas ya existen, no se repite el paso.
      if (pp.salidas.length > 0 && pp.salidas.every((s) => artefactos[s] !== undefined)) {
        log({ evento: "reanudado", pasoId: id, detalle: "Salidas ya disponibles; paso no repetido." });
        completados.push(id);
        continue;
      }
      const motorId = pp.motorId as string;
      const ejecutor = ejecutores[motorId];
      if (!ejecutor) {
        log({ evento: "fallo", pasoId: id, motorId, detalle: "No hay ejecutor para el motor." });
        return base("fallida", { pasoFallido: id, error: `No hay ejecutor registrado para el motor ${motorId}.` });
      }
      if (pesado.get(motorId)) {
        if (cargado !== null && cargado !== motorId) await descargarActual(`Liberar memoria antes de cargar ${motorId}.`);
        if (cargado === null) {
          try {
            await ejecutor.cargar();
          } catch (e) {
            if (esErrorBloqueado(e)) {
              log({ evento: "bloqueado", pasoId: id, motorId, detalle: e.message });
              return base("bloqueada", { pasoBloqueado: id, error: `Bloqueado: ${e.message}` });
            }
            log({ evento: "fallo", pasoId: id, motorId, detalle: `Carga: ${mensajeDe(e)}` });
            return base("fallida", { pasoFallido: id, error: `No se pudo cargar ${motorId}: ${mensajeDe(e)}` });
          }
          cargado = motorId;
          log({ evento: "cargar", motorId, pasoId: id });
        }
      }

      let intento = 0;
      for (;;) {
        intento += 1;
        if (senal?.aborted) {
          log({ evento: "cancelado", pasoId: id, motorId });
          return base("cancelada");
        }
        log({ evento: "inicio", pasoId: id, motorId, intento });
        try {
          const salida = await ejecutor.ejecutar(pp, senal, artefactos);
          for (const s of pp.salidas) {
            if (typeof salida[s] !== "string") throw new Error(`El motor no devolvió el artefacto "${s}".`);
            artefactos[s] = salida[s];
          }
          log({ evento: "fin", pasoId: id, motorId, intento });
          completados.push(id);
          break;
        } catch (e) {
          if (senal?.aborted) {
            log({ evento: "cancelado", pasoId: id, motorId, detalle: mensajeDe(e) });
            return base("cancelada");
          }
          if (esErrorBloqueado(e)) {
            log({ evento: "bloqueado", pasoId: id, motorId, intento, detalle: e.message });
            return base("bloqueada", { pasoBloqueado: id, error: `Bloqueado: ${e.message}` });
          }
          log({ evento: "fallo", pasoId: id, motorId, intento, detalle: mensajeDe(e) });
          if (intento >= opciones.politica.maxIntentos || !opciones.politica.reintentable(e, intento, pp)) {
            return base("fallida", { pasoFallido: id, error: `El paso "${id}" falló: ${mensajeDe(e)}` });
          }
          log({ evento: "reintento", pasoId: id, motorId, intento: intento + 1 });
          try {
            await opciones.politica.esperar?.(intento, senal);
          } catch {
            log({ evento: "cancelado", pasoId: id, motorId, detalle: "Espera interrumpida." });
            return base("cancelada");
          }
        }
      }
    }
    return base("completada");
  } finally {
    await descargarActual("Fin o interrupción de la canalización.");
  }
}

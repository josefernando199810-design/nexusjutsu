/**
 * Declaración de motores de "Nexus AI Engine" (multimotor).
 *
 * Qué hace: define el tipo DeclaracionMotor (qué sabe hacer un motor, con qué
 * pesos, qué necesita y cuánta validación real tiene) y validarDeclaracion().
 * ComfyUI y LightX2V son aliados, no sustitutos: cada uno se declara aparte.
 *
 * Al integrarse: debería convivir con lib/engine/ (ComfyUI) y lib/system/hardware.ts
 * (lectura real de VRAM/RAM). La disponibilidad NO se guarda aquí: se comprueba
 * en ejecución y se pasa al selector por contexto.
 *
 * Sin verificar: ninguna cifra de requisitos de los catálogos está medida en
 * hardware real; las marcadas `estimado: true` son suposiciones.
 */

export const NIVELES_VALIDACION = [
  "Implementado",
  "Integrado",
  "Probado automáticamente",
  "Probado mediante simulación",
  "Probado con hardware real",
  "Pendiente de Windows",
  "Pendiente de GPU",
  "Experimental",
  "No compatible",
] as const;
export type NivelValidacion = (typeof NIVELES_VALIDACION)[number];

export const TIPOS_MOTOR = ["generacion", "postproceso", "utilidad"] as const;
export type TipoMotor = (typeof TIPOS_MOTOR)[number];

export const FORMATOS_PESOS = ["bf16", "fp16", "fp8", "int8", "nvfp4", "gguf"] as const;
export type FormatoPesos = (typeof FORMATOS_PESOS)[number];

export const OPERACIONES = [
  "texto-a-imagen",
  "imagen-a-imagen",
  "texto-a-video",
  "imagen-a-video",
  "video-a-video",
  "animar-personaje",
  "interpolar",
  "restaurar",
  "ampliar",
  "unir",
  "codificar",
  "preparar",
  "refinar",
] as const;
export type Operacion = (typeof OPERACIONES)[number];

export const OPTIMIZACIONES = [
  "offload-bloque",
  "offload-cpu",
  "teacache",
  "magcache",
  "sage-attn",
  "flash-attn",
  "vae-tiling",
  "lightvae",
  "lighttae",
  "pocos-pasos",
  "cuantizacion",
] as const;
export type Optimizacion = (typeof OPTIMIZACIONES)[number];

export type SistemaOperativo = "windows" | "linux" | "macos";

export type Dependencia = {
  tipo: "nodo" | "paquete" | "binario" | "modelo";
  nombre: string;
  /** Verificada en un entorno real; por defecto se asume que no. */
  verificada?: boolean;
};

export type Requisito = {
  operacion: Operacion;
  /** Ausente en utilidades sin pesos (p. ej. ffmpeg). */
  formato?: FormatoPesos;
  /** Optimizaciones que esta configuración activa (reducen VRAM o aceleran). */
  optimizaciones?: Optimizacion[];
  vramMinMB: number;
  ramMinMB: number;
  /** true = cifra supuesta, no medida. */
  estimado: boolean;
  /** Arquitectura CUDA mínima (p. ej. 120 = sm_120) para esta configuración, si aplica. */
  arquitecturaMin?: number;
};

export type CompatibilidadLora = {
  soporta: boolean;
  /** Familias de modelo con LoRA admitido. */
  familias: string[];
};

export type DeclaracionMotor = {
  id: string;
  nombre: string;
  tipo: TipoMotor;
  /** Aliado: no sustituye a otros motores. */
  aliado: boolean;
  /** Pesado = carga modelos grandes en GPU; nunca dos pesados cargados a la vez. */
  pesado: boolean;
  /** Familias/modelos admitidos. Vacío = agnóstico al modelo (utilidades). */
  modelos: string[];
  formatos: FormatoPesos[];
  operaciones: Operacion[];
  dependencias: Dependencia[];
  requisitos: Requisito[];
  /** Arquitecturas CUDA (sm_XX como número, p. ej. 89 = sm_89); se exige la menor de la lista o superior. Vacío = no usa CUDA. */
  arquitecturasCuda: number[];
  sistemas: SistemaOperativo[];
  optimizaciones: Optimizacion[];
  lora: CompatibilidadLora;
  cancelacion: boolean;
  reanudacion: "ninguna" | "paso" | "punto-de-control";
  /** Calidad esperada 0-100 (relativa, con el mejor formato). */
  calidadEsperada: number;
  /** Velocidad relativa 1-10 (solo desempata al final). */
  velocidadRelativa: number;
  disponibilidad: { sonda: string };
  validacion: NivelValidacion;
  notas?: string;
};

export type ResultadoValidacion = { valida: boolean; errores: string[] };

const SMS_VALIDOS = (n: number) => Number.isInteger(n) && n >= 50 && n <= 200;

function esLista(x: unknown): x is unknown[] {
  return Array.isArray(x);
}

export function validarDeclaracion(d: unknown): ResultadoValidacion {
  const errores: string[] = [];
  if (typeof d !== "object" || d === null) {
    return { valida: false, errores: ["La declaración del motor debe ser un objeto."] };
  }
  const m = d as Partial<DeclaracionMotor>;
  const id = typeof m.id === "string" && m.id ? m.id : "(sin id)";
  const err = (t: string) => errores.push(`Motor ${id}: ${t}`);

  if (typeof m.id !== "string" || !/^[a-z0-9][a-z0-9-]*$/.test(m.id)) {
    errores.push("Motor: el id es obligatorio y solo admite minúsculas, números y guiones.");
  }
  if (typeof m.nombre !== "string" || !m.nombre.trim()) err("falta el nombre.");
  if (!(TIPOS_MOTOR as readonly string[]).includes(m.tipo as string)) {
    err(`tipo no válido (use ${TIPOS_MOTOR.join(", ")}).`);
  }
  if (typeof m.aliado !== "boolean") err("indique si es aliado (true/false).");
  if (typeof m.pesado !== "boolean") err("indique si es pesado (true/false).");

  if (!esLista(m.modelos) || m.modelos.some((x) => typeof x !== "string" || !x)) {
    err("'modelos' debe ser una lista de textos (puede estar vacía).");
  }
  if (!esLista(m.formatos) || m.formatos.some((f) => !(FORMATOS_PESOS as readonly string[]).includes(f as string))) {
    err(`'formatos' solo admite: ${FORMATOS_PESOS.join(", ")}.`);
  }
  if (!esLista(m.operaciones) || m.operaciones.length === 0) {
    err("debe declarar al menos una operación.");
  } else if (m.operaciones.some((o) => !(OPERACIONES as readonly string[]).includes(o as string))) {
    err(`operación desconocida (admitidas: ${OPERACIONES.join(", ")}).`);
  }
  if (!esLista(m.dependencias)) err("'dependencias' debe ser una lista.");
  else {
    for (const dep of m.dependencias) {
      if (!dep || !["nodo", "paquete", "binario", "modelo"].includes(dep.tipo) || !dep.nombre) {
        err("una dependencia es inválida (necesita tipo nodo/paquete/binario/modelo y nombre).");
        break;
      }
    }
  }
  if (!esLista(m.requisitos)) err("'requisitos' debe ser una lista.");
  else {
    const ops = new Set<string>(esLista(m.operaciones) ? (m.operaciones as string[]) : []);
    for (const r of m.requisitos) {
      if (!r || typeof r !== "object") {
        err("un requisito no es un objeto.");
        continue;
      }
      if (!ops.has(r.operacion)) err(`el requisito de '${String(r.operacion)}' no corresponde a una operación declarada.`);
      if (r.formato !== undefined) {
        if (!(FORMATOS_PESOS as readonly string[]).includes(r.formato)) err(`formato de requisito no válido: ${String(r.formato)}.`);
        else if (esLista(m.formatos) && !m.formatos.includes(r.formato)) {
          err(`el requisito usa el formato ${r.formato}, que el motor no declara.`);
        }
      }
      if (!Number.isFinite(r.vramMinMB) || r.vramMinMB < 0 || !Number.isFinite(r.ramMinMB) || r.ramMinMB < 0) {
        err(`requisito de '${r.operacion}': VRAM/RAM mínimas deben ser números ≥ 0 (MB).`);
      }
      if (typeof r.estimado !== "boolean") err(`requisito de '${r.operacion}': indique si la cifra es estimada.`);
      if (r.optimizaciones && r.optimizaciones.some((o) => !(OPTIMIZACIONES as readonly string[]).includes(o))) {
        err(`requisito de '${r.operacion}': optimización desconocida.`);
      }
    }
    if (esLista(m.operaciones)) {
      for (const op of m.operaciones as string[]) {
        if (!m.requisitos.some((r) => r?.operacion === op)) err(`la operación '${op}' no tiene requisitos declarados.`);
      }
    }
  }
  if (!esLista(m.arquitecturasCuda) || m.arquitecturasCuda.some((n) => !SMS_VALIDOS(n as number))) {
    err("'arquitecturasCuda' debe listar números tipo 89 (sm_89); vacío si no aplica.");
  }
  if (!esLista(m.sistemas) || m.sistemas.length === 0 || m.sistemas.some((s) => !["windows", "linux", "macos"].includes(s as string))) {
    err("'sistemas' debe incluir windows, linux o macos.");
  }
  if (!esLista(m.optimizaciones) || m.optimizaciones.some((o) => !(OPTIMIZACIONES as readonly string[]).includes(o as string))) {
    err("'optimizaciones' contiene un valor desconocido.");
  }
  if (!m.lora || typeof m.lora.soporta !== "boolean" || !esLista(m.lora.familias)) {
    err("falta la compatibilidad de LoRA ({ soporta, familias }).");
  } else if (m.lora.soporta && m.lora.familias.length === 0) {
    err("declara soporte de LoRA pero sin ninguna familia compatible.");
  }
  if (typeof m.cancelacion !== "boolean") err("indique si admite cancelación.");
  if (!["ninguna", "paso", "punto-de-control"].includes(m.reanudacion as string)) {
    err("'reanudacion' debe ser ninguna, paso o punto-de-control.");
  }
  if (typeof m.calidadEsperada !== "number" || m.calidadEsperada < 0 || m.calidadEsperada > 100) {
    err("la calidad esperada debe estar entre 0 y 100.");
  }
  if (typeof m.velocidadRelativa !== "number" || m.velocidadRelativa < 1 || m.velocidadRelativa > 10) {
    err("la velocidad relativa debe estar entre 1 y 10.");
  }
  if (!m.disponibilidad || typeof m.disponibilidad.sonda !== "string" || !m.disponibilidad.sonda) {
    err("falta describir cómo se comprueba la disponibilidad en ejecución.");
  }
  if (!(NIVELES_VALIDACION as readonly string[]).includes(m.validacion as string)) {
    err(`nivel de validación no válido (use exactamente: ${NIVELES_VALIDACION.join(" | ")}).`);
  }
  return { valida: errores.length === 0, errores };
}

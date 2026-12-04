/**
 * Selector de motor (función pura y determinista).
 *
 * Qué hace: dada una tarea, los motores declarados y el contexto medido
 * (VRAM/RAM libres, SO, GPU, disponibilidad real), filtra por operación,
 * modelo, LoRA, formato, recursos y disponibilidad, y ordena por
 * calidad efectiva > estabilidad del historial > nivel de validación y SOLO al
 * final velocidad; si la mejor configuración alcanzable en el equipo no cabe
 * ahora en la memoria libre, elegir otra peor exige confirmación. Reglas duras: nunca elige por velocidad; "Experimental" no
 * desplaza a un motor validado salvo petición explícita; si nada cabe devuelve
 * "esperar" o "no-disponible" con motivo y remedio; nunca baja la calidad en
 * silencio (devuelve "propuesta-confirmacion").
 *
 * Al integrarse: el contexto debe salir de lib/system/hardware.ts y de las
 * sondas reales de cada motor; el historial, de historial.ts persistido.
 *
 * Sin verificar: con hardware real. Las pruebas son simuladas.
 */
import type { DeclaracionMotor, FormatoPesos, NivelValidacion, Operacion, Optimizacion, Requisito, SistemaOperativo } from "./declaracion.ts";
import { puntuarEstabilidad } from "./historial.ts";
import type { LectorHistorial } from "./historial.ts";

export type TareaMotor = {
  operacion: Operacion;
  modelo?: string;
  lora?: { familia: string };
  /** Calidad mínima exigida 0-100 (por defecto 0). */
  calidadSolicitada?: number;
  formatosPermitidos?: FormatoPesos[];
  /** El usuario pide expresamente este motor (permite incluso uno experimental). */
  motorForzado?: string;
  /** El usuario autoriza explícitamente motores experimentales. */
  permitirExperimental?: boolean;
  /** El usuario ya aceptó una calidad menor a la solicitada. */
  aceptaMenorCalidad?: boolean;
};

export type ContextoSeleccion = {
  vramLibreMB: number;
  ramLibreMB: number;
  /** Si falta, se asume igual a lo libre (no se puede decir "esperar"). */
  vramTotalMB?: number;
  ramTotalMB?: number;
  sistema?: SistemaOperativo;
  /** Arquitectura CUDA de la GPU (89 = sm_89). null = sin GPU NVIDIA; undefined = desconocida. */
  arquitecturaCuda?: number | null;
  /** Disponibilidad comprobada en ejecución, por id de motor. */
  disponibles: Record<string, boolean>;
  /** Formatos de pesos presentes en disco para el modelo pedido (si se conoce). */
  formatosEnDisco?: FormatoPesos[];
  historial?: LectorHistorial;
};

export type EstadoSeleccion = "elegido" | "propuesta-confirmacion" | "esperar" | "no-disponible";

export type Candidato = {
  motorId: string;
  formato?: FormatoPesos;
  optimizaciones: Optimizacion[];
  vramMB: number;
  ramMB: number;
  calidadEfectiva: number;
  velocidad: number;
  estabilidad: number;
  /** Duración media MEDIDA en el historial (ms); null = sin datos (no se inventa). */
  duracionMediaMs?: number | null;
  validacion: NivelValidacion;
  estimado: boolean;
};

export type ResultadoSeleccion = {
  estado: EstadoSeleccion;
  motorId?: string;
  formato?: FormatoPesos;
  optimizaciones: Optimizacion[];
  calidadEfectiva?: number;
  requiereConfirmacion: boolean;
  motivo: string;
  remedio: string;
  explicacion: string[];
  ranking: Candidato[];
};

export const RANGO_VALIDACION: Record<NivelValidacion, number> = {
  "Probado con hardware real": 8,
  "Probado automáticamente": 7,
  "Probado mediante simulación": 6,
  Integrado: 5,
  Implementado: 4,
  "Pendiente de Windows": 3,
  "Pendiente de GPU": 3,
  Experimental: 1,
  "No compatible": 0,
};

const PENALIZACION_FORMATO: Record<FormatoPesos, number> = { bf16: 0, fp16: 0, fp8: 3, int8: 5, gguf: 5, nvfp4: 5 };
// Toda optimización que cambia el resultado (cachés de pasos, pasos reducidos, VAE ligero, cuantización) resta calidad;
// las que solo cambian CÓMO se ejecuta (offload, tiling, atenciones) no restan, solo afectan a la velocidad.
const PENALIZACION_OPT: Partial<Record<Optimizacion, number>> = { teacache: 2, magcache: 2, "pocos-pasos": 3, lightvae: 2, lighttae: 2, cuantizacion: 3 };

function calidadEfectiva(m: DeclaracionMotor, r: Requisito): number {
  let q = m.calidadEsperada;
  if (r.formato) q -= PENALIZACION_FORMATO[r.formato];
  for (const o of r.optimizaciones ?? []) q -= PENALIZACION_OPT[o] ?? 0;
  return Math.max(0, q);
}

function velocidad(m: DeclaracionMotor, r: Requisito): number {
  let v = m.velocidadRelativa;
  for (const o of r.optimizaciones ?? []) {
    if (o === "offload-bloque" || o === "offload-cpu") v -= 2;
    if (o === "teacache" || o === "magcache" || o === "sage-attn" || o === "pocos-pasos") v += 1;
  }
  return v;
}

type Rechazo = { motorId: string; categoria: string; texto: string };

export function elegirMotor(tarea: TareaMotor, motores: readonly DeclaracionMotor[], contexto: ContextoSeleccion): ResultadoSeleccion {
  const explicacion: string[] = [];
  const rechazos: Rechazo[] = [];
  const rechazar = (m: DeclaracionMotor, categoria: string, texto: string) => {
    rechazos.push({ motorId: m.id, categoria, texto });
  };
  const lista = [...motores].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const solicitada = tarea.calidadSolicitada ?? 0;
  const vramTotal = Math.max(contexto.vramTotalMB ?? contexto.vramLibreMB, contexto.vramLibreMB);
  const ramTotal = Math.max(contexto.ramTotalMB ?? contexto.ramLibreMB, contexto.ramLibreMB);

  explicacion.push(
    `Paso 1: tarea "${tarea.operacion}"${tarea.modelo ? ` con modelo ${tarea.modelo}` : ""}, calidad mínima ${solicitada}; ${lista.length} motor(es) declarados.`,
  );

  const viables: Candidato[] = [];
  const esperables: Candidato[] = [];
  // Techo de calidad alcanzable en ESTE equipo (con toda la memoria, no solo la libre ahora), por motor no experimental.
  const techos: number[] = [];

  for (const m of lista) {
    if (tarea.motorForzado && m.id !== tarea.motorForzado) continue;
    if (m.validacion === "No compatible") {
      rechazar(m, "no-compatible", `${m.nombre} está marcado como no compatible.`);
      continue;
    }
    if (!m.operaciones.includes(tarea.operacion)) {
      rechazar(m, "operacion", `${m.nombre} no realiza "${tarea.operacion}".`);
      continue;
    }
    if (tarea.modelo && m.modelos.length > 0 && !m.modelos.includes(tarea.modelo)) {
      rechazar(m, "modelo", `${m.nombre} no admite el modelo ${tarea.modelo}.`);
      continue;
    }
    if (tarea.lora && (!m.lora.soporta || !m.lora.familias.includes(tarea.lora.familia))) {
      rechazar(m, "lora", `${m.nombre} no admite LoRA de la familia ${tarea.lora.familia}.`);
      continue;
    }
    if (m.validacion === "Experimental" && !(tarea.motorForzado === m.id || tarea.permitirExperimental)) {
      rechazar(m, "experimental", `${m.nombre} es experimental y no se usa salvo que lo pida expresamente.`);
      continue;
    }
    if (contexto.sistema && !m.sistemas.includes(contexto.sistema)) {
      rechazar(m, "sistema", `${m.nombre} no está declarado para ${contexto.sistema}.`);
      continue;
    }
    const minSm = m.arquitecturasCuda.length > 0 ? Math.min(...m.arquitecturasCuda) : null;
    if (minSm !== null) {
      if (contexto.arquitecturaCuda === null) {
        rechazar(m, "gpu", `${m.nombre} necesita una GPU NVIDIA y no se detecta ninguna.`);
        continue;
      }
      if (contexto.arquitecturaCuda === undefined) {
        rechazar(m, "gpu", `${m.nombre} necesita GPU NVIDIA y no se pudo determinar la arquitectura.`);
        continue;
      }
      if (contexto.arquitecturaCuda < minSm) {
        rechazar(m, "gpu", `${m.nombre} requiere arquitectura sm_${minSm} o superior (GPU actual: sm_${contexto.arquitecturaCuda}).`);
        continue;
      }
    }
    if (contexto.disponibles[m.id] !== true) {
      rechazar(m, "indisponible", `${m.nombre} no está disponible ahora mismo (comprobación en ejecución).`);
      continue;
    }

    const modeloH = tarea.modelo ?? "";
    const hist = contexto.historial?.(m.id, modeloH, tarea.operacion);
    const estabilidad = hist ? puntuarEstabilidad(hist) : 0.5;

    const configs = m.requisitos.filter((r) => {
      if (r.operacion !== tarea.operacion) return false;
      if (r.formato) {
        if (tarea.formatosPermitidos && !tarea.formatosPermitidos.includes(r.formato)) return false;
        if (contexto.formatosEnDisco && !contexto.formatosEnDisco.includes(r.formato)) return false;
      }
      if (r.arquitecturaMin !== undefined && (typeof contexto.arquitecturaCuda !== "number" || contexto.arquitecturaCuda < r.arquitecturaMin)) {
        return false;
      }
      return true;
    });
    if (configs.length === 0) {
      rechazar(m, "formato", `${m.nombre} no tiene una configuración con los formatos/GPU permitidos para "${tarea.operacion}".`);
      continue;
    }

    const cands: Candidato[] = configs.map((r) => ({
      motorId: m.id,
      formato: r.formato,
      optimizaciones: [...(r.optimizaciones ?? [])],
      // Un pico medido mayor que el estimado manda sobre la estimación.
      vramMB: Math.max(r.vramMinMB, hist?.picoVramMB ?? 0),
      ramMB: Math.max(r.ramMinMB, hist?.picoRamMB ?? 0),
      calidadEfectiva: calidadEfectiva(m, r),
      velocidad: velocidad(m, r),
      estabilidad,
      duracionMediaMs: hist?.duracionMediaMs ?? null,
      validacion: m.validacion,
      estimado: r.estimado,
    }));
    const mejor = (arr: Candidato[]) =>
      [...arr].sort(
        (a, b) =>
          b.calidadEfectiva - a.calidadEfectiva ||
          a.vramMB - b.vramMB ||
          b.velocidad - a.velocidad ||
          ((a.formato ?? "") < (b.formato ?? "") ? -1 : 1),
      )[0];
    const ahora = cands.filter((c) => c.vramMB <= contexto.vramLibreMB && c.ramMB <= contexto.ramLibreMB);
    const total = cands.filter((c) => c.vramMB <= vramTotal && c.ramMB <= ramTotal);
    if (total.length > 0 && m.validacion !== "Experimental") techos.push(mejor(total).calidadEfectiva);
    if (ahora.length > 0) {
      viables.push(mejor(ahora));
      continue;
    }
    if (total.length > 0) {
      const b = mejor(total);
      esperables.push(b);
      rechazar(
        m,
        "memoria-ahora",
        `${m.nombre} necesitaría ${b.vramMB} MB de VRAM y ${b.ramMB} MB de RAM; ahora hay ${contexto.vramLibreMB} MB y ${contexto.ramLibreMB} MB libres.`,
      );
    } else {
      const menor = [...cands].sort((a, b) => a.vramMB - b.vramMB)[0];
      rechazar(
        m,
        "memoria-total",
        `${m.nombre} necesita al menos ${menor.vramMB} MB de VRAM y ${menor.ramMB} MB de RAM; este equipo no llega ni vaciado.`,
      );
    }
  }

  explicacion.push(`Paso 2: filtros duros (operación, modelo, LoRA, formato, SO/GPU, disponibilidad, memoria): ${viables.length} motor(es) viables.`);
  for (const r of rechazos) explicacion.push(`  - Descartado ${r.motorId}: ${r.texto}`);

  const vacio = { optimizaciones: [] as Optimizacion[], requiereConfirmacion: false, ranking: [] as Candidato[] };

  if (tarea.motorForzado && !lista.some((m) => m.id === tarea.motorForzado)) {
    const motivo = `El motor pedido (${tarea.motorForzado}) no existe en el catálogo.`;
    explicacion.push(`Paso 3: ${motivo}`);
    return { ...vacio, estado: "no-disponible", motivo, remedio: "Elija un motor del catálogo o deje que Nexus lo seleccione automáticamente.", explicacion };
  }

  if (viables.length === 0) {
    if (esperables.length > 0) {
      const motivo = "Hay motores compatibles, pero ahora no hay memoria libre suficiente.";
      const remedio = "Espere a que termine la tarea en curso, cierre otras aplicaciones que usen la GPU o descargue modelos cargados, y reintente.";
      explicacion.push(`Paso 3: ${motivo} Se propone esperar.`);
      return { ...vacio, estado: "esperar", motivo, remedio, explicacion };
    }
    const prioridad = ["indisponible", "gpu", "sistema", "formato", "lora", "modelo", "memoria-total", "operacion", "experimental", "no-compatible"];
    const remedios: Record<string, string> = {
      indisponible: "Inicie o instale el motor necesario y compruebe su disponibilidad.",
      gpu: "Use un equipo con GPU NVIDIA compatible o elija una operación que no la necesite.",
      sistema: "Use un sistema operativo compatible con el motor.",
      formato: "Descargue pesos en un formato compatible o amplíe los formatos permitidos.",
      lora: "Quite el LoRA o use uno de una familia compatible.",
      modelo: "Elija un modelo compatible con algún motor instalado.",
      "memoria-total": "Elija una variante cuantizada o más pequeña, o use un equipo con más memoria.",
      operacion: "Ningún motor declarado realiza esta operación; instale uno que la soporte.",
      experimental: "Si de verdad desea probar un motor experimental, pídalo expresamente.",
      "no-compatible": "Elija otro motor.",
    };
    const cat = prioridad.find((c) => rechazos.some((r) => r.categoria === c)) ?? "operacion";
    const motivo = rechazos.length > 0 ? `Ningún motor puede realizar esta tarea: ${rechazos.find((r) => r.categoria === cat)?.texto ?? ""}` : "No hay motores declarados.";
    explicacion.push(`Paso 3: ${motivo}`);
    return { ...vacio, estado: "no-disponible", motivo, remedio: remedios[cat] ?? remedios.operacion, explicacion };
  }

  // Nunca se baja la calidad en silencio: si la mejor configuración alcanzable en este equipo (otra cuantización, sin
  // pocos pasos, otro motor) no cabe en la memoria libre AHORA, elegir una peor exige confirmación (o esperar).
  const techo = techos.length > 0 ? Math.max(...techos) : 0;
  const umbral = tarea.aceptaMenorCalidad ? solicitada : Math.max(solicitada, techo);
  const buenos = viables.filter((c) => c.calidadEfectiva >= umbral);
  // Entre compatibles manda la CALIDAD; después estabilidad/validación (historial) y solo al final la velocidad.
  const ordenar = (arr: Candidato[]) => {
    // Rendimiento real: solo si TODOS los candidatos tienen duración medida (si no, se usa la velocidad declarada).
    const usarMedida = arr.length > 1 && arr.every((c) => typeof c.duracionMediaMs === "number");
    return [...arr].sort(
      (a, b) =>
        Number(a.validacion === "Experimental") - Number(b.validacion === "Experimental") || // un experimental nunca desplaza a uno validado
        b.calidadEfectiva - a.calidadEfectiva ||
        b.estabilidad - a.estabilidad ||
        RANGO_VALIDACION[b.validacion] - RANGO_VALIDACION[a.validacion] ||
        (usarMedida ? (a.duracionMediaMs as number) - (b.duracionMediaMs as number) : 0) ||
        b.velocidad - a.velocidad ||
        (a.motorId < b.motorId ? -1 : a.motorId > b.motorId ? 1 : 0) ||
        ((a.formato ?? "") < (b.formato ?? "") ? -1 : 1),
    );
  };

  if (buenos.length === 0) {
    const ranking = ordenar(viables);
    const p = ranking[0];
    const opcion = `${p.motorId}${p.formato ? `, ${p.formato}` : ""}${p.optimizaciones.length ? `, ${p.optimizaciones.join("+")}` : ""}`;
    const aviso =
      umbral > solicitada
        ? `La mejor opción viable ahora (${opcion}) ofrece calidad ${p.calidadEfectiva}, por debajo de la mejor alcanzable en este equipo (${techo}), que ahora no cabe en la memoria libre.`
        : `La mejor opción viable (${opcion}) ofrece calidad ${p.calidadEfectiva}, por debajo de la solicitada (${solicitada}).`;
    explicacion.push(`Paso 3: ninguna opción alcanza la calidad exigida. ${aviso}`);
    if (tarea.aceptaMenorCalidad) {
      explicacion.push("Paso 4: el usuario ya aceptó una calidad menor; se usa esa opción.");
      return { estado: "elegido", motorId: p.motorId, formato: p.formato, optimizaciones: p.optimizaciones, calidadEfectiva: p.calidadEfectiva, requiereConfirmacion: false, motivo: aviso, remedio: "", explicacion, ranking };
    }
    explicacion.push("Paso 4: no se baja la calidad en silencio; se devuelve como propuesta que requiere confirmación.");
    return {
      estado: "propuesta-confirmacion",
      motorId: p.motorId,
      formato: p.formato,
      optimizaciones: p.optimizaciones,
      calidadEfectiva: p.calidadEfectiva,
      requiereConfirmacion: true,
      motivo: aviso,
      remedio: "Confirme la calidad menor, o espere / libere memoria / use otro formato de pesos para alcanzar la calidad pedida.",
      explicacion,
      ranking,
    };
  }

  const ranking = ordenar(buenos);
  const g = ranking[0];
  explicacion.push(`Paso 3: ${buenos.length} opción(es) cumplen la calidad ≥ ${solicitada}.`);
  explicacion.push("Paso 4: orden por calidad efectiva, luego estabilidad del historial y nivel de validación; la velocidad solo desempata al final.");
  ranking.forEach((c, i) =>
    explicacion.push(
      `  ${i + 1}. ${c.motorId}${c.formato ? ` (${c.formato})` : ""}: estabilidad ${c.estabilidad}, validación "${c.validacion}", calidad ${c.calidadEfectiva}, velocidad ${c.velocidad}${c.estimado ? ", requisitos estimados" : ""}.`,
    ),
  );
  explicacion.push(`Paso 5: elegido ${g.motorId}${g.formato ? ` con pesos ${g.formato}` : ""}.`);
  return {
    estado: "elegido",
    motorId: g.motorId,
    formato: g.formato,
    optimizaciones: g.optimizaciones,
    calidadEfectiva: g.calidadEfectiva,
    requiereConfirmacion: false,
    motivo: `Se elige ${g.motorId} por calidad, estabilidad y validación, no por velocidad.`,
    remedio: "",
    explicacion,
    ranking,
  };
}

// Control de admisión de trabajos (Fase 5, recursos).
// Qué hace: admitir(trabajo, estado, reservas) decide "admitir" | "esperar" | "rechazar" con motivo y remedio en español.
//   Reglas: nunca saturar RAM y VRAM a la vez; nunca dos motores pesados simultáneos; los procesos externos en la GPU se
//   respetan (su VRAM ya está descontada en la medición; se ESPERA, jamás se matan); disco temporal insuficiente -> esperar
//   (o rechazar si ni vacío cabría); GPU caliente -> esperar a que se enfríe (no se tocan límites). JAMÁS baja la calidad:
//   si solo cabe con menor calidad (precisión de pesos no aceptada, resolución, duración, modelo) se RECHAZA con opciones para
//   el usuario marcadas con lowersQuality. Las palancas de memoria (descarga a RAM, teselas, fp8/int8 de pesos si la herramienta
//   lo permite y el usuario lo aceptó) sí se usan, vía strategyLadder/evaluateStrategy/resolveProfile de perfiles.ts.
// Al integrarse: lo llamaría la cola (lib/queue/) antes de pasar un trabajo al árbitro; el estado sale de hardware.ts
//   (inventarioASnapshot) y del árbitro (pesadosActivos). Función pura: no ejecuta nada.
// Falta verificar: todas las cifras de memoria son ESTIMADAS (heredadas de perfiles.ts y reservas.ts); el umbral de saturación
//   conjunta (85 %) es una estimación. Las pruebas usan datos simulados.

import type { GpuProcess } from "./hardware.ts";
import { externalVramMB } from "./hardware.ts";
import type { UserOption } from "./oom.ts";
import { resolveProfile, type MemoryStrategy, type ProfileName, type ToolNeeds } from "./perfiles.ts";
import type { Reservas } from "./reservas.ts";
import type { MemorySnapshot } from "./snapshot.ts";

export type ClaseTrabajo = "pesado" | "ligero";

export type TrabajoAdmision = {
  id: string;
  clase: ClaseTrabajo;
  needs?: ToolNeeds; // obligatorio para los pesados
  perfil?: ProfileName; // por defecto "automatico"
  precisionAceptada?: boolean; // el usuario aceptó pesos fp8/int8 (solo si needs.allowedPrecisions los permite)
  dynamicVram?: boolean;
  ligeroRamMB?: number; // RAM estimada de un trabajo ligero (por defecto 512)
  discoTemporalMB?: number; // disco temporal que escribirá el trabajo
};

export type EstadoAdmision = {
  snapshot: MemorySnapshot; // medido AHORA (la VRAM libre ya excluye a los procesos externos)
  procesosExternosGpu?: GpuProcess[];
  pesadosActivos: number;
  discoTemporalLibreMB: number | null; discoTemporalTotalMB?: number | null;
  propioVramMB?: number; // VRAM de nuestro motor anterior que el gancho del árbitro descargará antes de conceder
  enfriando?: boolean; // ya se estaba esperando por temperatura: se exige bajar de tempGpuReanudarC
};

export type CodigoAdmision =
  | "ok" | "sin-estimacion" | "sin-gpu" | "motor-pesado-activo" | "gpu-caliente" | "disco-insuficiente" | "disco-imposible"
  | "memoria-ocupada" | "saturacion-conjunta" | "no-cabe-sin-bajar-calidad";

export type DecisionAdmision = {
  decision: "admitir" | "esperar" | "rechazar";
  codigo: CodigoAdmision;
  motivo: string; remedio: string;
  estrategia: MemoryStrategy | null; // solo al admitir un pesado
  opciones: UserOption[]; // solo al rechazar por memoria; las que bajan calidad llevan lowersQuality
  vramExternaMB: number; // VRAM ocupada por procesos externos (informativo)
  matarProcesosExternos: false; // nunca
};

const LIGERO_RAM_MB = 512;
const SATURACION = 0.85; // ESTIMADO: fracción de uso proyectado a partir de la cual RAM y VRAM juntas se consideran saturadas

const decision = (d: Partial<DecisionAdmision> & Pick<DecisionAdmision, "decision" | "codigo" | "motivo" | "remedio">, vramExternaMB: number): DecisionAdmision =>
  ({ estrategia: null, opciones: [], vramExternaMB, matarProcesosExternos: false, ...d });

// Memoria utilizable tras descontar las reservas para Windows y el escritorio.
function conReservas(s: MemorySnapshot, r: Reservas): MemorySnapshot {
  return { ...s, ramAvailableMB: Math.max(0, s.ramAvailableMB - r.ramWindowsMB), vramFreeMB: s.vramFreeMB === null ? null : Math.max(0, s.vramFreeMB - r.vramEscritorioMB) };
}
// Equipo ideal: sin nada más en marcha (para distinguir "no cabe NUNCA" de "no cabe AHORA").
function vacio(s: MemorySnapshot, r: Reservas): MemorySnapshot {
  return conReservas({ ...s, ramAvailableMB: s.ramUsableMB, vramFreeMB: s.vramTotalMB, cpuLoadPct: 0 }, r);
}

function opcionesUsuario(needs: ToolNeeds, precisionDisponible: boolean): UserOption[] {
  const out: UserOption[] = [];
  if (precisionDisponible) out.push({ id: "lower-precision", label: "Usar pesos fp8/int8 (baja la precisión y puede bajar la calidad; solo si tú lo confirmas).", lowersQuality: true });
  if (needs.megapixels !== undefined) out.push({ id: "lower-resolution", label: "Reducir la resolución (baja la calidad; solo si tú lo confirmas).", lowersQuality: true });
  if (needs.frames !== undefined && needs.frames > 1) out.push({ id: "shorter-duration", label: "Acortar la duración o los fotogramas (baja la calidad; solo si tú lo confirmas).", lowersQuality: true });
  out.push({ id: "lighter-model", label: "Usar un modelo más ligero (cambia el resultado; solo si tú lo confirmas).", lowersQuality: true });
  out.push({ id: "cancel", label: "Cancelar el trabajo.", lowersQuality: false });
  return out;
}

export function admitir(trabajo: TrabajoAdmision, estado: EstadoAdmision, reservas: Reservas): DecisionAdmision {
  const snap = estado.snapshot;
  const ext = externalVramMB(estado.procesosExternosGpu ?? []);
  const vramExterna = ext.usedMB;
  const pesado = trabajo.clase === "pesado";
  const dec = (d: Parameters<typeof decision>[0]) => decision(d, vramExterna);

  // 1) Rechazos permanentes
  if (pesado && !trabajo.needs) return dec({ decision: "rechazar", codigo: "sin-estimacion", motivo: "El trabajo pesado no trae una estimación de memoria, y sin ella no se puede garantizar que quepa.", remedio: "Indica los requisitos de memoria de la herramienta antes de encolar el trabajo." });
  if (pesado && snap.vramTotalMB === null) return dec({ decision: "rechazar", codigo: "sin-gpu", motivo: "No se detectó una GPU con VRAM dedicada.", remedio: "Comprueba el controlador de NVIDIA (nvidia-smi) y reinicia Nexusjutsu." });

  const discoNecesario = (trabajo.discoTemporalMB ?? 0) + reservas.discoTemporalMinMB;
  const discoTotal = estado.discoTemporalTotalMB ?? null;
  if (discoTotal !== null && discoNecesario > discoTotal) {
    return dec({ decision: "rechazar", codigo: "disco-imposible", motivo: `El trabajo necesita ${discoNecesario} MB de disco temporal (incluida la reserva) y el disco solo tiene ${discoTotal} MB en total.`, remedio: "Elige otra carpeta temporal en un disco más grande o reduce la reserva de disco temporal en la configuración." });
  }

  let memoria: { espera?: DecisionAdmision; estrategia?: MemoryStrategy; rechazo?: DecisionAdmision } = {};
  if (pesado && trabajo.needs) memoria = evaluarMemoriaPesado(trabajo, trabajo.needs, estado, reservas, ext, dec);
  else if (!pesado) {
    const ram = trabajo.ligeroRamMB ?? LIGERO_RAM_MB;
    const libre = conReservas(snap, reservas).ramAvailableMB;
    if (ram > libre) memoria.espera = dec({ decision: "esperar", codigo: "memoria-ocupada", motivo: `Queda poca RAM libre (${Math.round(libre)} MB tras reservar la de Windows) para un trabajo ligero de unos ${ram} MB.`, remedio: "Se reintentará solo cuando haya RAM libre; si tarda, cierra aplicaciones que usen mucha memoria." });
  }
  if (memoria.rechazo) return memoria.rechazo;

  // 2) Esperas, por orden de importancia
  if (pesado) {
    const limite = estado.enfriando ? reservas.tempGpuReanudarC : reservas.tempGpuMaxC;
    if (snap.gpuTempC !== null && (estado.enfriando ? snap.gpuTempC >= limite : snap.gpuTempC > limite)) {
      return dec({ decision: "esperar", codigo: "gpu-caliente", motivo: `La GPU está a ${snap.gpuTempC} °C y se espera a que baje de ${limite} °C antes de empezar. No se cambia ningún límite de la GPU.`, remedio: "Espera a que se enfríe; si ocurre a menudo, revisa la ventilación de la caja." });
    }
    if (estado.pesadosActivos >= 1) return dec({ decision: "esperar", codigo: "motor-pesado-activo", motivo: "Ya hay un motor pesado en marcha; nunca se ejecutan dos a la vez.", remedio: "El trabajo empezará solo cuando termine el actual." });
  }
  if (estado.discoTemporalLibreMB === null) return dec({ decision: "esperar", codigo: "disco-insuficiente", motivo: "No se pudo leer el espacio libre del disco temporal.", remedio: "Comprueba que la carpeta temporal existe y es accesible." });
  if (estado.discoTemporalLibreMB < discoNecesario) {
    return dec({ decision: "esperar", codigo: "disco-insuficiente", motivo: `Falta disco temporal: hay ${Math.round(estado.discoTemporalLibreMB)} MB libres y se necesitan ${discoNecesario} MB (trabajo más reserva).`, remedio: "Libera espacio en el disco temporal (por ejemplo, borra temporales viejos desde la aplicación) y el trabajo seguirá solo." });
  }
  if (memoria.espera) return memoria.espera;

  return dec({ decision: "admitir", codigo: "ok", motivo: pesado ? "Cabe en la memoria con las reservas aplicadas, sin bajar la calidad." : "Cabe con las reservas aplicadas.", remedio: "", estrategia: memoria.estrategia ?? null });
}

function evaluarMemoriaPesado(trabajo: TrabajoAdmision, needs: ToolNeeds, estado: EstadoAdmision, reservas: Reservas, ext: { usedMB: number; unknownCount: number },
  dec: (d: Parameters<typeof decision>[0]) => DecisionAdmision) {
  const perfil = trabajo.perfil ?? "automatico";
  // `precisionAceptada` llega a resolveProfile: en automático es la única vía para bajar la precisión (perfiles.ts).
  const opts = { dynamicVram: trabajo.dynamicVram, ownVramMB: estado.propioVramMB ?? 0, precisionAceptada: trabajo.precisionAceptada };
  const precisionPosible = (needs.allowedPrecisions ?? ["native"]).some((p) => p !== "native");
  const needsEf: ToolNeeds = trabajo.precisionAceptada ? needs : { ...needs, allowedPrecisions: ["native"] };
  const ahora = conReservas(estado.snapshot, reservas);
  const res = resolveProfile(ahora, perfil, needsEf, opts);

  if (res.fits) {
    const s = estado.snapshot, st = res.strategy;
    const ramUsada = s.ramUsableMB - ahora.ramAvailableMB + st.estimatedRamMB;
    const vramUsada = (s.vramTotalMB ?? 0) - (ahora.vramFreeMB ?? 0) - (opts.ownVramMB) + st.estimatedVramMB;
    const ramPct = s.ramUsableMB > 0 ? ramUsada / s.ramUsableMB : 0, vramPct = s.vramTotalMB ? vramUsada / s.vramTotalMB : 0;
    if (ramPct >= SATURACION && vramPct >= SATURACION) {
      return { espera: dec({ decision: "esperar", codigo: "saturacion-conjunta", motivo: `Con este trabajo la RAM (${Math.round(ramPct * 100)} %) y la VRAM (${Math.round(vramPct * 100)} %) quedarían casi llenas a la vez (cifras estimadas); nunca se saturan las dos.`, remedio: "Se reintentará cuando baje el uso de memoria; cierra aplicaciones pesadas si tarda." }) };
    }
    return { estrategia: st };
  }

  const ideal = resolveProfile(vacio(estado.snapshot, reservas), perfil, needsEf, { dynamicVram: trabajo.dynamicVram, precisionAceptada: trabajo.precisionAceptada });
  if (ideal.fits) {
    const quien = ext.usedMB > 0 || ext.unknownCount > 0
      ? ` Otros programas usan la GPU (${ext.usedMB} MB de VRAM${ext.unknownCount ? ` y ${ext.unknownCount} proceso(s) sin cifra` : ""}); se respetan y no se cierran.`
      : "";
    return { espera: dec({ decision: "esperar", codigo: "memoria-ocupada", motivo: `Ahora mismo no hay memoria libre suficiente.${quien} ${res.reason}`.trim(), remedio: "El trabajo empezará solo cuando se libere memoria. Si quieres acelerarlo, cierra tú las aplicaciones que usen la GPU." }) };
  }
  // No cabría ni con el equipo vacío con las palancas de memoria permitidas.
  let precisionDisponible = false;
  if (!trabajo.precisionAceptada && precisionPosible) precisionDisponible = resolveProfile(vacio(estado.snapshot, reservas), perfil, needs, { dynamicVram: trabajo.dynamicVram, precisionAceptada: true }).fits;
  const motivo = precisionDisponible
    ? "Solo cabe en este equipo bajando la precisión de los pesos (fp8/int8), y eso puede bajar la calidad: no se hace sin tu confirmación."
    : `No cabe en este equipo sin bajar la calidad. ${res.reason}`.trim();
  return { rechazo: dec({ decision: "rechazar", codigo: "no-cabe-sin-bajar-calidad", motivo, remedio: "Elige una de las opciones; las que bajan la calidad solo se aplican si tú las confirmas.", opciones: opcionesUsuario(needs, precisionDisponible) }) };
}

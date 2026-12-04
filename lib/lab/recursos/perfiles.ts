// Perfiles de memoria y estrategia (Fase 5.3).
// Qué hace: dada una instantánea medida y la estimación de memoria de una etapa, elige una estrategia de memoria. NUNCA cambia
//   resolución, duración, pasos ni modelo: solo palancas de memoria. Separa:
//   - engineFlags: flags de ARRANQUE de ComfyUI (cambiarlos exige reiniciar el motor, solo con la cola vacía).
//   - perJobLevers: palancas por trabajo/etapa (VAE por teselas, descargar modelos entre etapas, precisión de pesos en el grafo).
//   Con DynamicVRAM activo (por defecto en NVIDIA, ComfyUI v0.47.0, verificado en comfy/cli_args.py; ver docs/lab/investigacion/F5_MEMORIA_COMFYUI.md) `--lowvram` NO se usa; solo si dynamicVram=false.
// Al integrarse: sustituir/alimentar los argumentos de arranque de lib/engine/ y el grafo de lib/tools/ con la estrategia; el
//   descargado entre etapas sería POST /free {unload_models:true, free_memory:true}.
// Falta verificar: TODAS las cifras (resident 30 %, factores de precisión, márgenes) son ESTIMADAS, no medidas; hay que calibrarlas
//   con mediciones reales en la RTX 5070 Ti. Los flags no se han probado contra un ComfyUI real.

import type { MemorySnapshot } from "./snapshot.ts";

export type ProfileName = "automatico" | "economico" | "equilibrado" | "maxima-calidad-segura";
export type ResolvedProfile = Exclude<ProfileName, "automatico">;
export type WeightsPrecision = "native" | "fp8" | "int8";

export type ToolNeeds = {
  weightsVramMB: number; // pesos en VRAM con la precisión nativa
  activationMBPerMegapixel?: number; megapixels?: number; // activaciones por megapíxel
  activationMBPerFrame?: number; frames?: number; // y/o por fotograma (se suman)
  vaeMB?: number; // pico del decodificador VAE sin teselas
  textEncoderMB?: number; // encoder de texto (VRAM si no se descarga entre etapas)
  offloadRamMB: number; // RAM necesaria si los pesos se descargan a la RAM
  allowedPrecisions?: WeightsPrecision[]; // precisiones que la herramienta acepta (por defecto solo nativa)
};

export type EngineFlags = {
  reserveVramGB: number; // --reserve-vram
  vramHeadroomGB: number | null; // --vram-headroom (DynamicVRAM)
  cacheNone: boolean; // --cache-none
  fp8TextEnc: boolean; // --fp8_e4m3fn-text-enc
  lowvram: boolean; // --lowvram: solo si dynamicVram=false
};
export type PerJobLevers = { weightsPrecision: WeightsPrecision; vaeTiling: boolean; unloadBetweenStages: boolean };

export type MemoryStrategy = {
  level: number;
  engineFlags: EngineFlags;
  perJobLevers: PerJobLevers;
  offloadsToRam: boolean; // el motor descarga parte de los pesos a la RAM (DynamicVRAM o lowvram)
  estimatedVramMB: number; estimatedRamMB: number; // ESTIMADAS
};

export type Evaluation = {
  fits: boolean; vramOk: boolean; ramOk: boolean;
  vramNeedMB: number; vramBudgetMB: number; ramNeedMB: number; ramBudgetMB: number;
  vramMarginMB: number; ramMarginMB: number; reasons: string[]; // en español
};

/** `precisionAceptada`: el usuario YA decidió explícitamente aceptar bajar la precisión (fp8/int8, fp8 del codificador de texto). */
export type ResolveOptions = { dynamicVram?: boolean; ownVramMB?: number; precisionAceptada?: boolean };

/** ¿La estrategia solo cambia CÓMO se ejecuta (tiling, offload, caché, descarga entre etapas) y no la precisión? */
export const conservaCalidad = (s: MemoryStrategy): boolean => s.perJobLevers.weightsPrecision === "native" && !s.engineFlags.fp8TextEnc;

const PRECISION_FACTOR: Record<WeightsPrecision, number> = { native: 1, fp8: 0.5, int8: 0.5 }; // ESTIMADO
const RESIDENT_FRACTION = 0.3; // ESTIMADO: parte de los pesos que queda en VRAM al descargar a la RAM
const VAE_TILING_FACTOR = 0.25; // ESTIMADO
const FIXED_VRAM_MARGIN_MB = 1024, PCT_VRAM_MARGIN = 0.08;
const FIXED_RAM_MARGIN_MB = 2048, PCT_RAM_MARGIN = 0.1;

const PROFILE_RULES: Record<ResolvedProfile, { minLevel: number; maxLevel: number; marginFactor: number; label: string }> = {
  "maxima-calidad-segura": { minLevel: 0, maxLevel: 2, marginFactor: 1.5, label: "Máxima calidad segura" }, // sin bajar precisión de pesos
  equilibrado: { minLevel: 0, maxLevel: 5, marginFactor: 1, label: "Equilibrado" },
  economico: { minLevel: 1, maxLevel: 5, marginFactor: 1.5, label: "Económico" },
};
const AUTO_ORDER: ResolvedProfile[] = ["maxima-calidad-segura", "equilibrado", "economico"];

export const profileLevelRange = (profile: ResolvedProfile) => ({ minLevel: PROFILE_RULES[profile].minLevel, maxLevel: PROFILE_RULES[profile].maxLevel });
export const profileLabel = (profile: ResolvedProfile) => PROFILE_RULES[profile].label;

const activationsMB = (n: ToolNeeds) => (n.activationMBPerMegapixel ?? 0) * (n.megapixels ?? 0) + (n.activationMBPerFrame ?? 0) * (n.frames ?? 0);

// Escalera de estrategias de menos a más conservadora. Los niveles de precisión solo existen si la herramienta los permite.
export function strategyLadder(needs: ToolNeeds, snapshot: MemorySnapshot, options: ResolveOptions = {}): MemoryStrategy[] {
  const dynamic = options.dynamicVram ?? true;
  const allowed = needs.allowedPrecisions ?? ["native"];
  const vramTotal = snapshot.vramTotalMB ?? 0;
  const reserveGB = Math.ceil((Math.max(FIXED_VRAM_MARGIN_MB, PCT_VRAM_MARGIN * vramTotal) / 1024) * 2) / 2;
  const base: EngineFlags = { reserveVramGB: reserveGB, vramHeadroomGB: null, cacheNone: false, fp8TextEnc: false, lowvram: false };
  const job: PerJobLevers = { weightsPrecision: "native", vaeTiling: false, unloadBetweenStages: false };
  const defs: { engine: Partial<EngineFlags>; job: Partial<PerJobLevers>; offload: boolean }[] = [
    { engine: {}, job: {}, offload: false },
    { engine: {}, job: { vaeTiling: true, unloadBetweenStages: true }, offload: false },
    { engine: { cacheNone: true, vramHeadroomGB: dynamic ? reserveGB : null, lowvram: !dynamic }, job: { vaeTiling: true, unloadBetweenStages: true }, offload: true },
  ];
  if (allowed.includes("fp8")) {
    defs.push({ engine: { cacheNone: true, vramHeadroomGB: dynamic ? reserveGB : null, lowvram: !dynamic, fp8TextEnc: true }, job: { vaeTiling: true, unloadBetweenStages: true }, offload: true });
    defs.push({ engine: { cacheNone: true, vramHeadroomGB: dynamic ? reserveGB : null, lowvram: !dynamic, fp8TextEnc: true }, job: { vaeTiling: true, unloadBetweenStages: true, weightsPrecision: "fp8" }, offload: true });
  }
  if (allowed.includes("int8")) {
    defs.push({ engine: { cacheNone: true, vramHeadroomGB: dynamic ? reserveGB : null, lowvram: !dynamic, fp8TextEnc: allowed.includes("fp8") }, job: { vaeTiling: true, unloadBetweenStages: true, weightsPrecision: "int8" }, offload: true });
  }
  // Los niveles se numeran por posición en la escalera completa (0..5) para que los perfiles sean estables aunque falten pasos.
  return defs.map((def, level) => {
    const strategy: MemoryStrategy = { level, engineFlags: { ...base, ...def.engine }, perJobLevers: { ...job, ...def.job }, offloadsToRam: def.offload, estimatedVramMB: 0, estimatedRamMB: 0 };
    const need = estimateStrategy(strategy, needs);
    strategy.estimatedVramMB = need.vram; strategy.estimatedRamMB = need.ram;
    return strategy;
  });
}

export function estimateStrategy(strategy: MemoryStrategy, needs: ToolNeeds) {
  const factor = PRECISION_FACTOR[strategy.perJobLevers.weightsPrecision];
  const weights = needs.weightsVramMB * factor;
  const resident = strategy.offloadsToRam ? weights * RESIDENT_FRACTION : weights;
  const textEncoderRaw = needs.textEncoderMB ?? 0;
  const textEncoder = strategy.perJobLevers.unloadBetweenStages ? 0 : textEncoderRaw * (strategy.engineFlags.fp8TextEnc ? 0.5 : 1);
  const vae = (needs.vaeMB ?? 0) * (strategy.perJobLevers.vaeTiling ? VAE_TILING_FACTOR : 1);
  const vram = Math.round(resident + textEncoder + activationsMB(needs) + vae);
  const ram = strategy.offloadsToRam ? Math.round(needs.offloadRamMB * factor) : 0;
  return { vram, ram };
}

export function memoryMargins(snapshot: MemorySnapshot, marginFactor = 1) {
  const vramMarginMB = Math.round(Math.max(FIXED_VRAM_MARGIN_MB, PCT_VRAM_MARGIN * (snapshot.vramTotalMB ?? 0)) * marginFactor);
  const loadExtra = (snapshot.cpuLoadPct ?? 0) > 85 ? 1024 : (snapshot.cpuLoadPct ?? 0) > 60 ? 512 : 0;
  const ramMarginMB = Math.round(Math.max(FIXED_RAM_MARGIN_MB, PCT_RAM_MARGIN * snapshot.ramUsableMB) * marginFactor + loadExtra);
  return { vramMarginMB, ramMarginMB };
}

// Compara la necesidad con lo medido AHORA. La VRAM libre ya excluye lo que ocupan otros procesos; `ownVramMB` es lo que
// ocupa nuestro propio motor y que se liberaría al descargar.
export function evaluateStrategy(snapshot: MemorySnapshot, needs: ToolNeeds, strategy: MemoryStrategy, marginFactor = 1, options: ResolveOptions = {}): Evaluation {
  const { vramMarginMB, ramMarginMB } = memoryMargins(snapshot, marginFactor);
  const need = estimateStrategy(strategy, needs);
  const vramBudgetMB = snapshot.vramFreeMB === null ? 0 : snapshot.vramFreeMB + (options.ownVramMB ?? 0) - vramMarginMB;
  const ramBudgetMB = snapshot.ramAvailableMB - ramMarginMB;
  const reasons: string[] = [];
  const vramOk = snapshot.vramFreeMB !== null && need.vram <= vramBudgetMB;
  const ramOk = need.ram <= ramBudgetMB;
  if (snapshot.vramTotalMB === null || snapshot.vramFreeMB === null) reasons.push("No se detectó una GPU con VRAM dedicada: esta etapa no se puede ejecutar en la GPU.");
  else if (!vramOk) reasons.push(`La VRAM libre (${snapshot.vramFreeMB} MB) no alcanza: la etapa necesita unos ${need.vram} MB más un margen de ${vramMarginMB} MB.`);
  if (!ramOk) reasons.push(`La RAM disponible (${snapshot.ramAvailableMB} MB) no aguanta descargar pesos a la RAM: harían falta unos ${need.ram} MB más un margen de ${ramMarginMB} MB. No se traslada presión de VRAM a la RAM.`);
  return { fits: vramOk && ramOk, vramOk, ramOk, vramNeedMB: need.vram, vramBudgetMB, ramNeedMB: need.ram, ramBudgetMB, vramMarginMB, ramMarginMB, reasons };
}

export type ProfileResolution =
  | { fits: true; requested: ProfileName; profile: ResolvedProfile; strategy: MemoryStrategy; evaluation: Evaluation; notes: string[] }
  | { fits: false; requested: ProfileName; reason: string; suggestedProfile: ResolvedProfile | null; evaluation: Evaluation | null };

function tryProfile(profile: ResolvedProfile, snapshot: MemorySnapshot, needs: ToolNeeds, options: ResolveOptions, soloSinBajarCalidad = false) {
  const rules = PROFILE_RULES[profile];
  const candidates = strategyLadder(needs, snapshot, options).filter((s) => s.level >= rules.minLevel && s.level <= rules.maxLevel && (!soloSinBajarCalidad || conservaCalidad(s)));
  const evaluations = candidates.map((strategy) => ({ strategy, evaluation: evaluateStrategy(snapshot, needs, strategy, rules.marginFactor, options) }));
  const chosen = evaluations.find((e) => e.evaluation.fits) ?? null;
  return { chosen, evaluations };
}

export function resolveProfile(snapshot: MemorySnapshot, requested: ProfileName, needs: ToolNeeds, options: ResolveOptions = {}): ProfileResolution {
  const order = requested === "automatico" ? AUTO_ORDER : [requested];
  // En automático NUNCA se baja la precisión sin decisión explícita del usuario (`options.precisionAceptada`); un perfil
  // pedido a mano se respeta tal cual.
  const soloSinBajarCalidad = requested === "automatico" && !options.precisionAceptada;
  let lastEvals: ReturnType<typeof tryProfile>["evaluations"] = [];
  for (const profile of order) {
    const { chosen, evaluations } = tryProfile(profile, snapshot, needs, options, soloSinBajarCalidad);
    lastEvals = evaluations;
    if (chosen) {
      const notes = [conservaCalidad(chosen.strategy)
        ? "Resolución, duración, pasos, modelo y precisión no se modifican: solo cambian palancas de memoria (cifras estimadas)."
        : "Resolución, duración, pasos y modelo no se modifican, pero SE BAJA LA PRECISIÓN (fp8/int8) por una decisión tuya o de tu perfil: puede bajar la calidad (cifras estimadas)."];
      if (chosen.strategy.engineFlags.lowvram) notes.push("Se usa --lowvram porque DynamicVRAM está desactivado.");
      return { fits: true, requested, profile, strategy: chosen.strategy, evaluation: chosen.evaluation, notes };
    }
  }
  const first = lastEvals[0]?.evaluation ?? null, last = lastEvals[lastEvals.length - 1]?.evaluation ?? null;
  const reasons = [...new Set([...(first?.reasons ?? []), ...(last?.reasons ?? [])])];
  // ¿Algún perfil (con todas sus palancas) sí cabría? Se sugiere para que la interfaz PREGUNTE; nunca se aplica solo en automático.
  const suggestedProfile: ResolvedProfile | null = AUTO_ORDER.find((p) => p !== requested && tryProfile(p, snapshot, needs, options).chosen) ?? null;
  const base = requested === "automatico" ? "No cabe en este equipo ahora mismo sin bajar la calidad." : `No cabe con el perfil «${PROFILE_RULES[requested].label}».`;
  const sugerencia = soloSinBajarCalidad && suggestedProfile
    ? ` Solo cabría con el perfil «${PROFILE_RULES[suggestedProfile].label}», que baja la precisión de los pesos (fp8/int8) y puede bajar la calidad: no se aplica sin tu confirmación.`
    : "";
  return { fits: false, requested, reason: `${base} ${reasons.join(" ")}${sugerencia}`.trim(), suggestedProfile, evaluation: last };
}

// ---- Tabla por clase de hardware: ESTIMADA (no medida) ----
export type HardwareClassEntry = { vramGB: number; ramGB: number; profile: ResolvedProfile; note: string; estimated: true };
export const ESTIMATED_PROFILE_BY_HARDWARE: HardwareClassEntry[] = [
  { vramGB: 8, ramGB: 16, profile: "economico", note: "ESTIMADO: poca VRAM y poca RAM; casi todo con descarga y teselas.", estimated: true },
  { vramGB: 12, ramGB: 32, profile: "equilibrado", note: "ESTIMADO: cabe lo mediano; los modelos grandes de vídeo necesitan descarga a RAM.", estimated: true },
  { vramGB: 16, ramGB: 32, profile: "equilibrado", note: "ESTIMADO: equipo del dueño (RTX 5070 Ti); la RAM limita la descarga de modelos grandes.", estimated: true },
  { vramGB: 16, ramGB: 64, profile: "maxima-calidad-segura", note: "ESTIMADO: equipo genérico con 64 GB (no es el del dueño): hay margen de RAM para descargar sin apretar el sistema.", estimated: true },
  { vramGB: 24, ramGB: 64, profile: "maxima-calidad-segura", note: "ESTIMADO: la mayoría de las etapas caben sin palancas.", estimated: true },
];

// Perfil orientativo de la tabla (la entrada más alta que no supera el hardware); null sin GPU. No sustituye a resolveProfile.
export function estimatedProfileFor(snapshot: MemorySnapshot): HardwareClassEntry | null {
  if (snapshot.vramTotalMB === null) return null;
  const vramGB = Math.round(snapshot.vramTotalMB / 1024), ramGB = snapshot.ramInstalledNominalGB ?? 0;
  const fitting = ESTIMATED_PROFILE_BY_HARDWARE.filter((e) => e.vramGB <= vramGB && e.ramGB <= ramGB);
  return fitting.sort((a, b) => b.vramGB - a.vramGB || b.ramGB - a.ramGB)[0] ?? ESTIMATED_PROFILE_BY_HARDWARE[0];
}

// ---- Perfil del hardware REAL, calculado de lo DETECTADO (no fijo) ----
// Qué hace: a partir de la instantánea medida (RAM instalada, VRAM, GPU) y de lo que se sepa del equipo (CPU, plataforma, discos),
//   calcula la reserva para el sistema, el presupuesto de RAM para descargar pesos (offloading), si conviene procesar por
//   fragmentos, cuánta RAM dedicar a caché/reutilización y si la cuantización se PODRÍA ofrecer. La cuantización nunca se aplica
//   sola: solo si el usuario ya aceptó bajar la precisión (`precisionAceptada`). Ejemplo de referencia del dueño: Ryzen 7 7800X3D,
//   RTX 5070 Ti 16 GB, 32 GB de RAM DEFINITIVOS (el usuario confirmó el 2026-12-04 que no ampliará a 64 GB), Windows, SSD interno + externo; si el equipo detectado coincide
//   solo se indica, el cálculo es el mismo para cualquier equipo.
// Falta verificar: todas las cifras son ESTIMADAS (fórmulas prudentes) y hay que calibrarlas con mediciones en el PC real.
export type DeteccionEquipo = {
  cpuModel?: string | null; plataforma?: string | null;
  discos?: { etiqueta: string; tipo?: "interna" | "externa" | "evaluacion" | string; libreMB?: number | null }[];
};
export type PerfilHardware = {
  estimado: true;
  equipo: { gpu: string | null; vramGB: number | null; ramGB: number | null; cpu: string | null; plataforma: string | null; discos: number; coincideConReferenciaDelDueno: boolean };
  /** RAM que se deja al sistema operativo y a otras aplicaciones (nunca se usa para pesos). */
  reservaSistemaMB: number;
  /** RAM utilizable por Nexusjutsu = instalada utilizable - reserva. */
  ramParaModelosMB: number;
  offloading: { permitido: boolean; ramMaxMB: number; motivo: string };
  fragmentos: { recomendado: boolean; motivo: string };
  cache: { reutilizar: boolean; ramCacheMB: number; motivo: string };
  cuantizacion: { ofrecible: boolean; aplicada: false; motivo: string };
  perfilSugerido: ResolvedProfile | null;
  notas: string[];
};

const GB = 1024;
/** Reserva para Windows/otras apps: 6 GB como mínimo (Windows 11 + navegador + ComfyUI inactivo) o el 12,5 % de la RAM, hasta 10 GB. ESTIMADO. */
export const reservaSistemaMB = (ramUsableMB: number): number => Math.round(Math.min(10 * GB, Math.max(6 * GB, ramUsableMB * 0.125)));

export function perfilHardware(snapshot: MemorySnapshot, deteccion: DeteccionEquipo = {}, options: { precisionAceptada?: boolean } = {}): PerfilHardware {
  const ramMB = snapshot.ramUsableMB, ramGB = snapshot.ramInstalledNominalGB;
  const vramGB = snapshot.vramTotalMB === null ? null : Math.round(snapshot.vramTotalMB / GB);
  const reserva = reservaSistemaMB(ramMB);
  const paraModelos = Math.max(0, ramMB - reserva);
  const notas: string[] = ["Cifras ESTIMADAS a partir de lo detectado; hay que calibrarlas en el PC real."];

  const offPermitido = vramGB !== null && paraModelos >= 12 * GB;
  const offloading = {
    permitido: offPermitido, ramMaxMB: offPermitido ? Math.round(paraModelos * 0.75) : 0,
    motivo: vramGB === null ? "Sin GPU con VRAM dedicada: no hay nada que descargar a la RAM."
      : offPermitido ? `Se pueden descargar pesos a la RAM hasta unos ${Math.round((paraModelos * 0.75) / GB)} GB (75 % de lo que queda tras reservar ${Math.round(reserva / GB)} GB al sistema).`
      : `Tras reservar ${Math.round(reserva / GB)} GB al sistema quedan menos de 12 GB de RAM: descargar pesos a la RAM apretaría a Windows, no se recomienda.`,
  };
  const vramPequena = vramGB !== null && vramGB < 24;
  const fragmentos = {
    recomendado: vramGB === null || vramPequena || paraModelos < 24 * GB,
    motivo: vramGB === null ? "Sin GPU: todo por fragmentos y en CPU será muy lento."
      : vramPequena ? `Con ${vramGB} GB de VRAM los vídeos largos y las resoluciones altas se procesan mejor por fragmentos (sin cambiar resolución ni duración final).`
      : "La VRAM es holgada: los fragmentos solo se usan si el trabajo no cabe.",
  };
  const cacheMB = Math.round(Math.max(0, paraModelos - (offloading.ramMaxMB || 0)) * 0.5);
  const cache = {
    reutilizar: cacheMB >= 2 * GB, ramCacheMB: cacheMB,
    motivo: cacheMB >= 2 * GB ? `Se pueden reutilizar en RAM hasta unos ${Math.round(cacheMB / GB)} GB (codificadores de texto, VAE, resultados intermedios) para no recargar de disco.` : "Poca RAM sobrante: la caché en RAM queda desactivada y se recarga desde el disco (más lento, mismo resultado).",
  };
  const cuantizacion = {
    ofrecible: options.precisionAceptada === true, aplicada: false as const,
    motivo: options.precisionAceptada === true
      ? "El usuario aceptó bajar la precisión: se podrían usar fp8/int8 SOLO cuando no quepa de otra forma."
      : "No se baja la precisión (fp8/int8) sin tu autorización explícita; antes se usan offloading, fragmentos y caché, que no cambian el resultado.",
  };
  const clave = estimatedProfileFor(snapshot);
  const perfilSugerido: ResolvedProfile | null = clave?.profile ?? null;
  if (ramGB !== null && ramGB <= 32 && vramGB !== null && vramGB <= 16) notas.push("Con 32 GB de RAM y 16 GB de VRAM el presupuesto de offloading y de caché es el que hay (no se planifica ninguna ampliación): se prioriza procesar por fragmentos y descargar entre etapas antes que acumular modelos en RAM.");
  if (deteccion.plataforma === "win32") notas.push("Windows: la reserva de RAM incluye el uso del escritorio y el navegador; sin sensor de temperatura de CPU propio.");
  const cpu = deteccion.cpuModel ?? null, gpu = snapshot.gpuName;
  const discos = deteccion.discos ?? [];
  if (discos.some((d) => d.tipo === "externa")) notas.push("Hay un disco externo: los modelos que viven allí se cargan más despacio; conviene mantener los más usados en el SSD interno y no iniciar descargas si el disco está desconectado.");
  return {
    estimado: true,
    equipo: { gpu, vramGB, ramGB, cpu, plataforma: deteccion.plataforma ?? null, discos: discos.length, coincideConReferenciaDelDueno: /7800x3d/i.test(cpu ?? "") && /5070\s*ti/i.test(gpu ?? "") },
    reservaSistemaMB: reserva, ramParaModelosMB: paraModelos, offloading, fragmentos, cache, cuantizacion, perfilSugerido, notas,
  };
}

/** Resuelve la estrategia con el perfil automático: NUNCA baja la precisión salvo `precisionAceptada`; la respuesta incluye el perfil de hardware. */
export function resolverConPerfilHardware(snapshot: MemorySnapshot, needs: ToolNeeds, deteccion: DeteccionEquipo = {}, options: ResolveOptions = {}) {
  const hardware = perfilHardware(snapshot, deteccion, { precisionAceptada: options.precisionAceptada });
  const resolucion = resolveProfile(snapshot, "automatico", needs, options);
  return { hardware, resolucion };
}

/** Función GENÉRICA de comparación: qué cambiaría si la RAM instalada fuera `ramNuevaGB`. La aplicación ya NO la usa para planificar ni mostrar ampliaciones (el equipo del usuario se queda en 32 GB); queda para comparar otros equipos. */
export function proyeccionAmpliacion(snapshot: MemorySnapshot, ramNuevaGB: number, deteccion: DeteccionEquipo = {}): { antes: PerfilHardware; despues: PerfilHardware; cambios: string[] } {
  const antes = perfilHardware(snapshot, deteccion);
  const simulada: MemorySnapshot = { ...snapshot, ramInstalledNominalGB: ramNuevaGB, ramUsableMB: Math.round(ramNuevaGB * GB * 0.97), ramAvailableMB: Math.round(ramNuevaGB * GB * 0.97 - (snapshot.ramUsableMB - snapshot.ramAvailableMB)) };
  const despues = perfilHardware(simulada, deteccion);
  const cambios: string[] = [];
  const g = (mb: number) => `${Math.round(mb / GB)} GB`;
  if (despues.ramParaModelosMB !== antes.ramParaModelosMB) cambios.push(`RAM utilizable por los modelos: ${g(antes.ramParaModelosMB)} → ${g(despues.ramParaModelosMB)}.`);
  if (despues.offloading.ramMaxMB !== antes.offloading.ramMaxMB) cambios.push(`Offloading permitido: ${g(antes.offloading.ramMaxMB)} → ${g(despues.offloading.ramMaxMB)}.`);
  if (despues.cache.ramCacheMB !== antes.cache.ramCacheMB) cambios.push(`Caché en RAM: ${g(antes.cache.ramCacheMB)} → ${g(despues.cache.ramCacheMB)}.`);
  if (antes.fragmentos.recomendado !== despues.fragmentos.recomendado) cambios.push(`Procesar por fragmentos: ${antes.fragmentos.recomendado ? "recomendado" : "solo si hace falta"} → ${despues.fragmentos.recomendado ? "recomendado" : "solo si hace falta"}.`);
  if (antes.perfilSugerido !== despues.perfilSugerido) cambios.push(`Perfil orientativo: ${antes.perfilSugerido ?? "—"} → ${despues.perfilSugerido ?? "—"}.`);
  return { antes, despues, cambios };
}

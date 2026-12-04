// Reservas configurables de recursos (Fase 5, recursos).
// Qué hace: define cuánta RAM se deja a Windows, cuánta VRAM al escritorio, cuánto disco temporal debe quedar libre y a qué
//   temperatura de GPU se ESPERA (nunca se cambian límites térmicos ni eléctricos; solo se espera a que baje). Valida con
//   mensajes en español y ajusta los valores a partir de MEDICIONES en reposo (calibrarReservas). Sin muestras no cambia nada.
// Al integrarse: los valores del usuario vivirían en los ajustes de Nexusjutsu (lib/store); admision.ts y monitor.ts las leen.
// Falta verificar: TODOS los valores por defecto son ESTIMADOS (no medidos en la RTX 5070 Ti / Windows 11); hay que calibrarlos
//   con muestras reales en reposo. Las pruebas usan datos simulados.

export type Reservas = {
  ramWindowsMB: number; // RAM que se deja libre para Windows y otras aplicaciones
  vramEscritorioMB: number; // VRAM que se deja libre para el escritorio/navegador
  discoTemporalMinMB: number; // espacio libre mínimo que debe quedar en el disco temporal
  tempGpuMaxC: number; // a partir de esta temperatura de GPU NO se admiten trabajos nuevos (se espera)
  tempGpuReanudarC: number; // se reanuda al bajar de esta temperatura (histéresis)
};

// Valores por defecto prudentes, ESTIMADOS:
export const RESERVAS_POR_DEFECTO: Readonly<Reservas> = Object.freeze({
  ramWindowsMB: 6144, // ESTIMADO: Windows 11 + navegador + ComfyUI inactivo suelen rondar 5-6 GB en 32 GB; con 64 GB se puede subir.
  vramEscritorioMB: 1536, // ESTIMADO: el escritorio con un navegador con aceleración suele ocupar 0,8-1,5 GB de VRAM.
  discoTemporalMinMB: 20480, // ESTIMADO: 20 GB para frames/latentes intermedios de un vídeo largo sin llenar el disco.
  tempGpuMaxC: 83, // ESTIMADO: umbral de ESPERA, no un límite del hardware (el boost de las RTX 50 ya se autorregula por encima).
  tempGpuReanudarC: 75, // ESTIMADO: histéresis de 8 °C para no oscilar entre esperar y reanudar.
});

export type ContextoValidacion = { ramTotalMB?: number | null; vramTotalMB?: number | null };
export type ResultadoValidacion = { ok: boolean; reservas: Reservas; errores: string[] };

const ETIQUETAS: Record<keyof Reservas, string> = {
  ramWindowsMB: "La RAM reservada para Windows", vramEscritorioMB: "La VRAM reservada para el escritorio",
  discoTemporalMinMB: "El disco temporal mínimo", tempGpuMaxC: "La temperatura máxima de la GPU", tempGpuReanudarC: "La temperatura para reanudar",
};

// Completa con los valores por defecto lo que falte y valida. Si algo es inválido, ese campo vuelve al valor por defecto y se informa.
export function validarReservas(entrada: Partial<Record<keyof Reservas, unknown>> = {}, contexto: ContextoValidacion = {}): ResultadoValidacion {
  const errores: string[] = [];
  const out: Reservas = { ...RESERVAS_POR_DEFECTO };
  for (const key of Object.keys(RESERVAS_POR_DEFECTO) as (keyof Reservas)[]) {
    const raw = entrada[key];
    if (raw === undefined || raw === null) continue;
    if (typeof raw !== "number" || !Number.isFinite(raw)) { errores.push(`${ETIQUETAS[key]} debe ser un número.`); continue; }
    out[key] = raw;
  }
  const bad = (key: keyof Reservas, message: string) => { errores.push(message); out[key] = RESERVAS_POR_DEFECTO[key]; };
  if (out.ramWindowsMB < 2048) bad("ramWindowsMB", "La RAM reservada para Windows no puede ser menor de 2048 MB: Windows se volvería inestable.");
  if (contexto.ramTotalMB && out.ramWindowsMB > contexto.ramTotalMB * 0.5) bad("ramWindowsMB", "La RAM reservada para Windows no puede superar la mitad de la RAM instalada: no quedaría memoria para trabajar.");
  if (out.vramEscritorioMB < 256) bad("vramEscritorioMB", "La VRAM reservada para el escritorio no puede ser menor de 256 MB.");
  if (contexto.vramTotalMB && out.vramEscritorioMB > contexto.vramTotalMB * 0.5) bad("vramEscritorioMB", "La VRAM reservada para el escritorio no puede superar la mitad de la VRAM de la GPU.");
  if (out.discoTemporalMinMB < 1024) bad("discoTemporalMinMB", "El disco temporal mínimo no puede ser menor de 1024 MB.");
  if (out.tempGpuMaxC < 60 || out.tempGpuMaxC > 90) bad("tempGpuMaxC", "La temperatura máxima de la GPU para esperar debe estar entre 60 y 90 °C.");
  if (out.tempGpuReanudarC < 40 || out.tempGpuReanudarC >= out.tempGpuMaxC) {
    errores.push("La temperatura para reanudar debe estar entre 40 °C y por debajo de la temperatura máxima.");
    out.tempGpuReanudarC = Math.min(RESERVAS_POR_DEFECTO.tempGpuReanudarC, out.tempGpuMaxC - 5);
  }
  return { ok: errores.length === 0, reservas: out, errores };
}

// ---- Calibración con mediciones reales ----
export type MuestraReposo = { ramUsadaMB: number; vramUsadaMB: number | null }; // uso medido con el equipo en reposo (sin trabajos)
export type ResultadoCalibracion = { reservas: Reservas; cambios: string[]; muestrasUsadas: number };

export const MIN_MUESTRAS_CALIBRACION = 5;
const MARGEN_CALIBRACION = 1.15; // 15 % por encima del percentil 95 en reposo (ESTIMADO)
const REDONDEO_MB = 256;

export function percentil(valores: number[], p: number): number | null {
  const v = valores.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (v.length === 0) return null;
  const idx = Math.min(v.length - 1, Math.max(0, Math.ceil((p / 100) * v.length) - 1));
  return v[idx];
}

const redondeaArriba = (mb: number) => Math.ceil(mb / REDONDEO_MB) * REDONDEO_MB;

// Ajusta ramWindowsMB y vramEscritorioMB al p95 del uso medido en reposo + 15 %. Nunca por debajo de los mínimos válidos.
// Sin muestras suficientes devuelve las reservas actuales sin tocar.
export function calibrarReservas(actual: Reservas, muestras: MuestraReposo[], contexto: ContextoValidacion = {}): ResultadoCalibracion {
  const validas = muestras.filter((m) => Number.isFinite(m.ramUsadaMB) && m.ramUsadaMB >= 0);
  if (validas.length === 0) return { reservas: { ...actual }, cambios: ["Sin mediciones: se conservan las reservas actuales."], muestrasUsadas: 0 };
  if (validas.length < MIN_MUESTRAS_CALIBRACION) return { reservas: { ...actual }, cambios: [`Hacen falta al menos ${MIN_MUESTRAS_CALIBRACION} mediciones en reposo (hay ${validas.length}): se conservan las reservas actuales.`], muestrasUsadas: validas.length };
  const cambios: string[] = [];
  const candidato: Reservas = { ...actual };
  const ramP95 = percentil(validas.map((m) => m.ramUsadaMB), 95)!;
  candidato.ramWindowsMB = Math.max(2048, redondeaArriba(ramP95 * MARGEN_CALIBRACION));
  const vrams = validas.map((m) => m.vramUsadaMB).filter((x): x is number => x !== null && Number.isFinite(x) && x >= 0);
  if (vrams.length >= MIN_MUESTRAS_CALIBRACION) candidato.vramEscritorioMB = Math.max(256, redondeaArriba(percentil(vrams, 95)! * MARGEN_CALIBRACION));
  const check = validarReservas(candidato, contexto);
  const final = check.ok ? check.reservas : { ...actual }; // un ajuste inválido se descarta entero
  for (const e of check.errores) cambios.push(`Ajuste descartado: ${e}`);
  if (final.ramWindowsMB !== actual.ramWindowsMB) cambios.push(`RAM para Windows: de ${actual.ramWindowsMB} MB a ${final.ramWindowsMB} MB (p95 en reposo ${Math.round(ramP95)} MB + 15 %).`);
  if (final.vramEscritorioMB !== actual.vramEscritorioMB) cambios.push(`VRAM para el escritorio: de ${actual.vramEscritorioMB} MB a ${final.vramEscritorioMB} MB (p95 en reposo + 15 %).`);
  if (cambios.length === 0) cambios.push("Las mediciones coinciden con las reservas actuales: no hay cambios.");
  return { reservas: final, cambios, muestrasUsadas: validas.length };
}

// Configuración del gestor de motores: inactividad (global y por motor), máximo de pesados y márgenes (Fase 5, recursos).
// Qué hace: valida y normaliza la configuración que el gestor (motores.ts) persiste en el almacén de ajustes existente
//   (fila «gestor-recursos» de la tabla «ajustes», ver app/servicios.ts). Funciones puras, sin temporizadores ni E/S.
// Reglas: inactividad por defecto 3 min (ESTIMADO); precedencia porMotor > valor propio del motor > global. Un valor inválido
//   se descarta con aviso y se conserva el anterior; nunca se lanza al normalizar datos leídos de disco.
// Falta verificar: los valores por defecto son ESTIMADOS (no medidos en la RTX 5070 Ti). Pruebas: test/lab/gestor-recursos*.test.ts.

export const INACTIVIDAD_POR_DEFECTO_MS = 3 * 60_000;
export const INACTIVIDAD_MAX_MS = 24 * 60 * 60_000;
export const MAX_PESADOS_LIMITE = 4;

export type ConfigGestor = {
  /** Inactividad global (ms) tras la que se libera un motor sin uso. */
  inactividadMs: number;
  /** Inactividad por motor (gana a la global y al valor propio del motor). */
  porMotor: Record<string, number>;
  /** Trabajos pesados simultáneos permitidos (por defecto 1: la GPU es compartida). */
  maxPesados: number;
  /** Margen de RAM que se deja a Windows; null = el de las reservas por defecto (reservas.ts). */
  margenRamMB: number | null;
  /** Margen de VRAM que se deja al escritorio; null = el de las reservas por defecto. */
  margenVramMB: number | null;
};

export const configPorDefecto = (): ConfigGestor => ({ inactividadMs: INACTIVIDAD_POR_DEFECTO_MS, porMotor: {}, maxPesados: 1, margenRamMB: null, margenVramMB: null });

/** Valida un tiempo de inactividad en ms (0 = liberar en cuanto termine el uso). Lanza Error en español. */
export function validarInactividadMs(ms: unknown): number {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms < 0 || ms > INACTIVIDAD_MAX_MS) throw new Error(`La inactividad debe ser un número de milisegundos entre 0 y ${INACTIVIDAD_MAX_MS} (24 h).`);
  return Math.round(ms);
}
export function validarMaxPesados(n: unknown): number {
  if (typeof n !== "number" || !Number.isInteger(n) || n < 1 || n > MAX_PESADOS_LIMITE) throw new Error(`El máximo de trabajos pesados simultáneos debe ser un entero entre 1 y ${MAX_PESADOS_LIMITE}.`);
  return n;
}
export function validarMargenMB(mb: unknown): number | null {
  if (mb === null) return null;
  if (typeof mb !== "number" || !Number.isFinite(mb) || mb < 0 || mb > 1_048_576) throw new Error("El margen debe ser un número de MB mayor o igual que 0 (o null para el valor por defecto).");
  return Math.round(mb);
}

/** Normaliza lo leído del almacén (puede estar incompleto o corrupto): nunca lanza; lo inválido vuelve al valor por defecto. */
export function normalizarConfig(raw: unknown): { config: ConfigGestor; avisos: string[] } {
  const c = configPorDefecto(); const avisos: string[] = [];
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const probar = <T>(campo: string, f: () => T, poner: (v: T) => void) => { if (o[campo] === undefined) return; try { poner(f()); } catch (e) { avisos.push(`Configuración «${campo}» no válida (${(e as Error).message}); se usa el valor por defecto.`); } };
  probar("inactividadMs", () => validarInactividadMs(o.inactividadMs), (v) => { c.inactividadMs = v; });
  probar("maxPesados", () => validarMaxPesados(o.maxPesados), (v) => { c.maxPesados = v; });
  probar("margenRamMB", () => validarMargenMB(o.margenRamMB), (v) => { c.margenRamMB = v; });
  probar("margenVramMB", () => validarMargenMB(o.margenVramMB), (v) => { c.margenVramMB = v; });
  if (o.porMotor && typeof o.porMotor === "object") {
    for (const [id, v] of Object.entries(o.porMotor as Record<string, unknown>)) {
      if (!/^[\w.-]{1,60}$/.test(id)) { avisos.push(`Inactividad de «${id}» ignorada: id de motor no válido.`); continue; }
      try { c.porMotor[id] = validarInactividadMs(v); } catch (e) { avisos.push(`Inactividad de «${id}» ignorada (${(e as Error).message})`); }
    }
  }
  return { config: c, avisos };
}

/** Inactividad efectiva de un motor: porMotor > valor propio del motor > global. */
export function inactividadDe(config: ConfigGestor, motorId: string, propioMs?: number | null): number {
  const p = config.porMotor[motorId];
  if (p !== undefined) return p;
  if (propioMs !== undefined && propioMs !== null) return propioMs;
  return config.inactividadMs;
}

/** Instante (ms) en que vence la inactividad, o null si nunca se usó. */
export const venceEn = (ultimoUso: number | null, inactividadMs: number): number | null => (ultimoUso === null ? null : ultimoUso + inactividadMs);
export const haVencido = (ultimoUso: number | null, inactividadMs: number, ahora: number): boolean => { const v = venceEn(ultimoUso, inactividadMs); return v !== null && v <= ahora; };

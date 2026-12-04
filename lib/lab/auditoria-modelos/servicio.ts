// Orquestación común (CLI y pruebas): prepara el contexto de auditoría = configuración + inventario + duplicados por etapas +
// reconciliación del registro (cambios de ubicación) + dependencias + protegidos + referencias activas. Solo lectura salvo la caché de
// hashes y el registro de modelos (JSON en la carpeta de salida).
import { basename, join } from "node:path";
import { CacheHash } from "./cache-hash.ts";
import { clasificarModelos, type ClasificacionModelo } from "./clasificacion.ts";
import { cargarConfiguracion, type ConfiguracionAuditoria } from "./configuracion.ts";
import { calcularDependencias, protegidosPorLora, type VistaDependencias } from "./dependencias.ts";
import { buscarDuplicados, type ResultadoDuplicados } from "./duplicados.ts";
import { cargarPuntuaciones } from "./evaluacion.ts";
import { inventariar } from "./inventario.ts";
import { cargarResultados } from "./motor.ts";
import { cargarRegistro, guardarRegistro, reconciliar, type ResultadoReconciliacion } from "./registro.ts";
import type { ResultadoInventario } from "./tipos.ts";

export type ContextoAuditoria = {
  salida: string;
  config: ConfiguracionAuditoria;
  inv: ResultadoInventario;
  dup: ResultadoDuplicados;
  dep: Map<string, VistaDependencias>;
  protegidos: Map<string, string>;
  referencias: Map<string, string[]>;
  reconciliacion: ResultadoReconciliacion;
  cache: CacheHash;
  desconectadas: Set<string>;
};

export function referenciasActivas(config: ConfiguracionAuditoria, inv: Pick<ResultadoInventario, "workflows">): Map<string, string[]> {
  const m = new Map<string, string[]>();
  const anadir = (nombre: string, quien: string): void => { const k = basename(nombre.replace(/\\/g, "/")).toLowerCase(); m.set(k, [...new Set([...(m.get(k) ?? []), quien])]); };
  for (const [tipo, grupo] of Object.entries({ motor: config.referencias.motores ?? {}, preset: config.referencias.presets ?? {}, workflow: config.referencias.workflows ?? {} }))
    for (const [quien, nombres] of Object.entries(grupo)) for (const n of nombres) anadir(n, `${tipo}:${quien}`);
  for (const w of inv.workflows) for (const n of w.modelos) anadir(n, `workflow:${basename(w.ruta)}`);
  return m;
}

export async function prepararContexto(o: { salida: string; ubicacionesExtra?: ConfiguracionAuditoria["ubicaciones"]; config?: ConfiguracionAuditoria; onProgreso?: (m: string) => void; signal?: AbortSignal; bytesParcial?: number }): Promise<ContextoAuditoria> {
  const config = o.config ?? (await cargarConfiguracion(o.salida));
  const ubicaciones = [...config.ubicaciones, ...(o.ubicacionesExtra ?? []).filter((u) => !config.ubicaciones.some((x) => x.id === u.id))];
  const cfg = { ...config, ubicaciones };
  const cache = new CacheHash(join(o.salida, "cache-hash.json"), o.bytesParcial, (r) => o.onProgreso?.(`SHA-256 de ${basename(r)}`));
  await cache.cargar();
  const inv = await inventariar({ ubicaciones, ...(o.signal ? { signal: o.signal } : {}), ...(o.onProgreso ? { onProgreso: o.onProgreso } : {}) });
  const dup = await buscarDuplicados(inv.elementos, cache, o.signal ? { signal: o.signal } : {});
  const reg = await cargarRegistro(o.salida);
  const reconciliacion = await reconciliar(reg, inv, cache);
  // Los SHA-256 calculados en la etapa de duplicados quedan en el registro.
  for (const e of inv.elementos) { const f = reg.modelos[e.id]; if (f && e.sha256) f.sha256 = e.sha256; }
  await guardarRegistro(o.salida, reg);
  const desconectadas = new Set(inv.desconectadas);
  const dep = calcularDependencias(inv.elementos, desconectadas);
  return { salida: o.salida, config: cfg, inv, dup, dep, protegidos: protegidosPorLora(inv.elementos, dep), referencias: referenciasActivas(cfg, inv), reconciliacion, cache, desconectadas };
}

export async function clasificarContexto(ctx: ContextoAuditoria): Promise<ClasificacionModelo[]> {
  return clasificarModelos({
    elementos: ctx.inv.elementos, duplicados: ctx.dup.grupos, dependencias: ctx.dep, protegidos: ctx.protegidos, resultados: await cargarResultados(ctx.salida), puntuaciones: await cargarPuntuaciones(ctx.salida),
    referencias: ctx.referencias, hardware: ctx.config.hardware, ubicaciones: ctx.config.ubicaciones, desconectadas: ctx.desconectadas, funcionesExplicitas: ctx.config.funciones,
  });
}

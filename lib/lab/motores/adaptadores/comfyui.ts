// Adaptador de ComfyUI (y de RIFE / FILM / SeedVR2 como pasos de ComfyUI) para la canalización.
// Qué hace: ejecuta el grafo de cada paso con el MISMO cliente que usa ejecutores/comfy.ts (`ClienteComfy`; no se duplica el
// protocolo), guarda las salidas en la carpeta del trabajo y las asigna a los artefactos del paso por orden. Antes de ejecutar
// comprueba los nodos exigidos con /object_info: si falta alguno, el paso queda BLOQUEADO («falta nodo X»), nunca simulado.
// Pasa la estrategia de memoria (ContextoEjecucion.estrategia) al cliente. descargar() = POST /free (inyectado).
// Depende de: ../canalizacion.ts, ../../app/ejecutores/comfy.ts. Nombres de nodos de RIFE/FILM/SeedVR2 verificados en el código fuente oficial
// (ver NODOS_MOTOR); sin verificar contra una instalación real ni nada con GPU. Conectado en la app por lib/lab/etapas/manejadores-comfy.ts.
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { ErrorBloqueado } from "../canalizacion.ts";
import type { EjecutorMotor, PasoPlanificado } from "../canalizacion.ts";
import { objectInfo, type ClienteComfy, type EntradaComfy, type InformeEstrategia } from "../../app/ejecutores/comfy.ts";
import type { MemoryStrategy } from "../../recursos/perfiles.ts";
import { dentroDe, nombreSeguro } from "./comun.ts";

export type PlantillaComfy = { grafo: Record<string, unknown>; entradas?: EntradaComfy[]; /** Clases de nodo que deben estar instaladas. */ nodosRequeridos?: string[]; tiempoMaxMs?: number };
export type ConstructorPlantilla = (paso: PasoPlanificado, artefactos: Readonly<Record<string, string>>) => PlantillaComfy | Promise<PlantillaComfy>;

/**
 * Nodos de ComfyUI que exige cada motor de postproceso. Nombres VERIFICADOS leyendo el código oficial (2026-12-04; ver
 * lib/lab/genjutsu/workflows/nodos.ts): «RIFE VFI» y «FILM VFI» (Fannovel16/ComfyUI-Frame-Interpolation, rama main, __init__.py
 * NODE_CLASS_MAPPINGS); SeedVR2 (numz/ComfyUI-SeedVR2_VideoUpscaler, rama main, src/interfaces/__init__.py: SeedVR2VideoUpscaler más los
 * dos cargadores SeedVR2LoadDiTModel y SeedVR2LoadVAEModel que exige su entrada). Sin probar contra una instalación real (GPU: Codex).
 */
export const NODOS_MOTOR: Readonly<Record<string, readonly string[]>> = {
  rife: ["RIFE VFI"],
  film: ["FILM VFI"],
  seedvr2: ["SeedVR2VideoUpscaler", "SeedVR2LoadDiTModel", "SeedVR2LoadVAEModel"],
};

export type OpcionesComfyui = {
  cliente: ClienteComfy;
  /** Carpeta del trabajo donde se guardan las salidas. */
  dir: string;
  plantillas: Record<string, ConstructorPlantilla>;
  /** null = disponible; texto = motivo (p. ej. «ComfyUI no responde»). */
  disponible?: () => Promise<string | null>;
  /** Clases de nodo instaladas (de /object_info). Sin esto no se pueden comprobar nodos y el paso se bloquea si los exige. */
  nodosInstalados?: () => Promise<ReadonlySet<string>>;
  /** Nodos exigidos en TODOS los pasos de este adaptador (p. ej. los de RIFE). */
  nodosExtra?: readonly string[];
  /** POST /free (lib/engine/free.ts): libera la memoria de ComfyUI al descargar. */
  liberar?: () => Promise<unknown>;
  /** Estrategia de memoria vigente (la de la recuperación tras OOM) y dónde dejar el informe. */
  estrategia?: () => { estrategia: MemoryStrategy; intento?: number } | undefined;
  informeEstrategia?: (pasoId: string, informe: InformeEstrategia) => void;
  progreso?: (pasoId: string, fraccion: number | null, etapa?: string) => void;
  /** Datos «ui» de los nodos (p. ej. `openpose_json`) de la ejecución de un paso: ver OpcionesComfy.datosUi en ejecutores/comfy.ts. */
  datosUi?: (pasoId: string, nodos: Record<string, Record<string, unknown>>) => void;
  motorId?: string;
};

/** Clases de nodo instaladas según el /object_info real de ComfyUI (URL local). */
export function nodosDesdeObjectInfo(url: string, f: typeof fetch = fetch): () => Promise<ReadonlySet<string>> {
  return async () => new Set(Object.keys(await objectInfo(url, undefined, f)));
}

export function crearEjecutorComfyui(o: OpcionesComfyui): EjecutorMotor {
  const etiqueta = o.motorId ?? "comfyui";
  return {
    async cargar() {
      const motivo = o.disponible ? await o.disponible().catch((e) => `no se pudo comprobar (${e instanceof Error ? e.message : String(e)})`) : null;
      if (motivo) throw new ErrorBloqueado(`${etiqueta} no disponible: ${motivo}`);
    },
    async descargar() { await o.liberar?.(); },
    async ejecutar(paso, senal, artefactos) {
      const id = paso.paso.id;
      const construir = o.plantillas[id];
      if (!construir) throw new ErrorBloqueado(`${etiqueta}: no hay plantilla de grafo para el paso «${id}».`);
      const plantilla = await construir(paso, artefactos);
      const requeridos = [...new Set([...(o.nodosExtra ?? []), ...(plantilla.nodosRequeridos ?? [])])];
      if (requeridos.length > 0) {
        if (!o.nodosInstalados) throw new ErrorBloqueado(`${etiqueta}: no se puede comprobar si están instalados los nodos ${requeridos.join(", ")}.`);
        let instalados: ReadonlySet<string>;
        try { instalados = await o.nodosInstalados(); } catch (e) { throw new ErrorBloqueado(`${etiqueta}: no se pudo leer /object_info para comprobar los nodos (${e instanceof Error ? e.message : String(e)}).`); }
        const faltan = requeridos.filter((n) => !instalados.has(n));
        if (faltan.length > 0) throw new ErrorBloqueado(`falta nodo ${faltan.join(", ")} en ComfyUI (paso «${id}»).`);
      }
      const est = o.estrategia?.();
      const salidas = await o.cliente.ejecutar(plantilla.grafo, {
        senal: senal ?? new AbortController().signal,
        progreso: (f, e) => o.progreso?.(id, f, e),
        ...(plantilla.entradas ? { entradas: plantilla.entradas } : {}),
        ...(plantilla.tiempoMaxMs ? { tiempoMaxMs: plantilla.tiempoMaxMs } : {}),
        ...(est ? { estrategia: est.estrategia, ...(est.intento ? { intento: est.intento } : {}) } : {}),
        ...(o.informeEstrategia ? { informeEstrategia: (i: InformeEstrategia) => o.informeEstrategia?.(id, i) } : {}),
        ...(o.datosUi ? { datosUi: (n: Record<string, Record<string, unknown>>) => o.datosUi?.(id, n) } : {}),
      });
      if (salidas.length < paso.salidas.length) throw new Error(`ComfyUI devolvió ${salidas.length} archivo(s) pero el paso «${id}» espera ${paso.salidas.length}.`);
      await mkdir(o.dir, { recursive: true });
      const resultado: Record<string, string> = {};
      for (let i = 0; i < paso.salidas.length; i++) {
        const ruta = dentroDe(o.dir, join(o.dir, `${nombreSeguro(id)}-${i + 1}-${nombreSeguro(salidas[i].nombre)}`));
        await writeFile(ruta, salidas[i].datos);
        resultado[paso.salidas[i]] = ruta;
      }
      return resultado;
    },
  };
}

/** RIFE / FILM / SeedVR2: pasos de ComfyUI que exigen su nodo; sin él, bloqueado («falta nodo X»). */
export function crearEjecutorMotorComfy(motorId: "rife" | "film" | "seedvr2", o: OpcionesComfyui): EjecutorMotor {
  return crearEjecutorComfyui({ ...o, motorId, nodosExtra: [...(o.nodosExtra ?? []), ...NODOS_MOTOR[motorId]] });
}

/*
 * Persistencia JSON atómica del laboratorio de benchmarking: escritura a archivo temporal en el
 * mismo directorio + rename, bajo una raíz validada (absoluta, sin ".."; opcionalmente dentro de
 * directorios permitidos inyectados). Nombres de archivo restringidos (sin separadores de ruta).
 * Solo se guardan ejecuciones que pasan validarEjecucion (con `origen` obligatorio).
 *
 * Integración: en Nexusjutsu puede sustituirse por lib/store/index.ts (almacén JSON atómico existente).
 * Falta verificar: Windows (rename sobre archivo existente, antivirus que bloquea el temporal).
 */
import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { isAbsolute, join, normalize, relative, resolve, sep } from "node:path";
import { validarEjecucion } from "./esquema.ts";
import type { EjecucionBench } from "./esquema.ts";

const NOMBRE_VALIDO = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

export function validarRaiz(raiz: string, permitidas?: string[]): string {
  if (typeof raiz !== "string" || raiz === "" || raiz.includes("\0")) throw new RangeError("La raíz del almacén no es válida.");
  if (!isAbsolute(raiz)) throw new RangeError("La raíz del almacén debe ser una ruta absoluta.");
  if (raiz.split(/[\\/]+/).includes("..")) throw new RangeError("La raíz del almacén no puede contener '..'.");
  const r = resolve(normalize(raiz));
  if (permitidas && !permitidas.some((p) => { const rel = relative(resolve(p), r); return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel)); })) {
    throw new RangeError("La raíz del almacén queda fuera de los directorios permitidos.");
  }
  return r;
}

function nombreSeguro(n: string): string {
  if (!NOMBRE_VALIDO.test(n) || n.includes("..")) throw new RangeError(`Nombre no válido: "${n}" (solo letras, números, punto, guion y guion bajo).`);
  return n;
}

export interface AlmacenBenchmark {
  raiz: string;
  guardarEjecucion(e: EjecucionBench): Promise<string>;
  leerEjecucion(id: string): Promise<EjecucionBench | null>;
  listarEjecuciones(): Promise<EjecucionBench[]>;
  guardarJson(subcarpeta: string, nombre: string, datos: unknown): Promise<string>;
}

export async function escribirJsonAtomico(destino: string, datos: unknown): Promise<void> {
  const tmp = `${destino}.${process.pid}.${Date.now().toString(36)}.tmp`;
  try {
    await writeFile(tmp, JSON.stringify(datos, null, 2), "utf8");
    await rename(tmp, destino);
  } catch (e) {
    await rm(tmp, { force: true });
    throw e;
  }
}

export function crearAlmacen(raiz: string, permitidas?: string[]): AlmacenBenchmark {
  const base = validarRaiz(raiz, permitidas);
  const ruta = (sub: string, nombre: string) => {
    const p = join(base, nombreSeguro(sub), `${nombreSeguro(nombre)}.json`);
    if (!p.startsWith(base + sep)) throw new RangeError("Ruta fuera de la raíz del almacén.");
    return p;
  };
  const guardarJson = async (sub: string, nombre: string, datos: unknown) => {
    const destino = ruta(sub, nombre);
    await mkdir(join(base, sub), { recursive: true });
    await escribirJsonAtomico(destino, datos);
    return destino;
  };
  return {
    raiz: base,
    guardarJson,
    async guardarEjecucion(e) {
      const v = validarEjecucion(e);
      if (!v.ok) throw new Error(`Ejecución no válida: ${v.errores.join(" ")}`);
      return guardarJson("ejecuciones", e.id, e);
    },
    async leerEjecucion(id) {
      let txt: string;
      try { txt = await readFile(ruta("ejecuciones", id), "utf8"); } catch (e) {
        if ((e as { code?: string }).code === "ENOENT") return null;
        throw e;
      }
      const dato: unknown = JSON.parse(txt);
      const v = validarEjecucion(dato);
      if (!v.ok) throw new Error(`El archivo de la ejecución "${id}" está corrupto: ${v.errores.join(" ")}`);
      return dato as EjecucionBench;
    },
    async listarEjecuciones() {
      let nombres: string[];
      try { nombres = await readdir(join(base, "ejecuciones")); } catch (e) {
        if ((e as { code?: string }).code === "ENOENT") return [];
        throw e;
      }
      const out: EjecucionBench[] = [];
      for (const n of nombres.filter((x) => x.endsWith(".json")).sort()) {
        const e = await this.leerEjecucion(n.slice(0, -5));
        if (e) out.push(e);
      }
      return out;
    },
  };
}

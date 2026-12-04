// Núcleo de descargas COMPARTIDO del proceso (singleton en globalThis[Symbol.for("nexusjutsu.descargas")], como el árbitro de recursos).
// Lo usan el administrador de modelos (`getContext()` en lib/models/context.ts) y la pantalla de descargas del laboratorio
// (lib/lab/app/paginas/modelos.ts), de modo que en producción hay UNA cola, UN límite de concurrencia y UN almacén de estado.
// Las pruebas crean núcleos propios (`crearNucleo`) para no compartir estado entre casos.
// Ajustes: NEXUSJUTSU_DESCARGAS_CONCURRENTES (por defecto 2); el estado vive en <dataDir>/db/descargas.json.
// Token de Hugging Face: el del administrador de modelos (<dataDir>/db/secrets.json) y solo para huggingface.co.
import path from "node:path";
import { isHfHost, resolveDataDir } from "../models/env.ts";
import { readHfToken } from "../models/hf-token.ts";
import { crearNucleo, type Nucleo } from "./nucleo.ts";

export const CLAVE_NUCLEO = Symbol.for("nexusjutsu.descargas");

export function crearNucleoPorDefecto(dataDir: string = resolveDataDir()): Nucleo {
  const n = Number(process.env.NEXUSJUTSU_DESCARGAS_CONCURRENTES);
  return crearNucleo({
    maxConcurrentes: Number.isInteger(n) && n >= 1 ? n : 2,
    archivoEstado: path.join(dataDir, "db", "descargas.json"),
    token: { obtener: () => readHfToken(dataDir), esHost: isHfHost },
  });
}

export function obtenerNucleoGlobal(): Nucleo {
  const g = globalThis as { [key: symbol]: unknown };
  return (g[CLAVE_NUCLEO] ??= crearNucleoPorDefecto()) as Nucleo;
}

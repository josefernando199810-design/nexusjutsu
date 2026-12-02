// Carpeta de datos y configuración de la app de escritorio (userData/config.json).
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { accessSync, constants, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, parse, resolve } from "node:path";
import { app } from "electron";

export type Configuracion = { dataDir?: string; developerMode?: boolean };

const CLAVE_REGISTRO = "HKCU\\Software\\Nexusjutsu";

export const archivoConfig = () => join(app.getPath("userData"), "config.json");

export function leerConfig(): Configuracion {
  try {
    const bruto = JSON.parse(readFileSync(archivoConfig(), "utf8")) as unknown;
    if (bruto && typeof bruto === "object") {
      const c = bruto as Record<string, unknown>;
      return {
        dataDir: typeof c.dataDir === "string" && c.dataDir ? c.dataDir : undefined,
        developerMode: c.developerMode === true,
      };
    }
  } catch {
    // Sin archivo o dañado: se parte de la configuración por defecto.
  }
  return {};
}

export function guardarConfig(config: Configuracion) {
  const destino = archivoConfig();
  mkdirSync(dirname(destino), { recursive: true });
  const temporal = `${destino}.${randomBytes(4).toString("hex")}.tmp`;
  writeFileSync(temporal, JSON.stringify(config, null, 2), "utf8");
  renameSync(temporal, destino);
}

/** Carpeta de datos por defecto: %LOCALAPPDATA%\Nexusjutsu\datos en Windows. */
export function carpetaDatosPorDefecto() {
  const base = process.platform === "win32" && process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, "Nexusjutsu") : app.getPath("userData");
  return join(base, "datos");
}

/** Carpeta elegida en el instalador (la guarda en HKCU\Software\Nexusjutsu\DataDir). Solo Windows. */
function leerRegistro(): string | undefined {
  if (process.platform !== "win32") return undefined;
  try {
    const salida = execFileSync("reg", ["query", CLAVE_REGISTRO, "/v", "DataDir"], { encoding: "utf8", windowsHide: true, timeout: 5000 });
    const linea = salida.split(/\r?\n/).find((l) => /\bDataDir\b/.test(l) && /REG_SZ/.test(l));
    const valor = linea?.split(/REG_SZ/)[1]?.trim();
    return valor || undefined;
  } catch {
    return undefined;
  }
}

/** Refleja la carpeta en el registro para que el desinstalador sepa qué carpeta ofrecer borrar. */
export function escribirRegistro(ruta: string) {
  if (process.platform !== "win32") return;
  try {
    execFileSync("reg", ["add", CLAVE_REGISTRO, "/v", "DataDir", "/t", "REG_SZ", "/d", ruta, "/f"], { windowsHide: true, timeout: 5000, stdio: "ignore" });
  } catch {
    // No es esencial: sin registro, el desinstalador usa la carpeta por defecto.
  }
}

/** Devuelve null si la carpeta sirve como carpeta de datos; si no, el motivo en español. */
export function validarCarpeta(ruta: string): string | null {
  if (typeof ruta !== "string" || !ruta.trim() || ruta.includes("\0")) return "La ruta no es válida.";
  if (!isAbsolute(ruta)) return "La ruta debe ser absoluta.";
  const normal = resolve(ruta);
  if (parse(normal).root === normal) return "Elige una carpeta, no la raíz de una unidad.";
  try {
    if (!statSync(normal).isDirectory()) return "La ruta no es una carpeta.";
  } catch {
    return "La carpeta no existe.";
  }
  try {
    accessSync(normal, constants.W_OK);
    const prueba = join(normal, `.nx-prueba-${randomBytes(4).toString("hex")}`);
    writeFileSync(prueba, "");
    rmSync(prueba, { force: true });
  } catch {
    return "No hay permiso de escritura en esa carpeta.";
  }
  return null;
}

/** Decide la carpeta de datos de este arranque y la deja guardada en config.json. */
export function resolverCarpetaDatos(): string {
  const config = leerConfig();
  // El registro gana: la app lo mantiene igual que config.json, así que solo difiere cuando el instalador
  // (primer arranque o reinstalación) ha guardado otra carpeta, que se aplica en este arranque.
  const candidata = leerRegistro() ?? config.dataDir ?? carpetaDatosPorDefecto();
  let elegida = resolve(candidata);
  try {
    mkdirSync(elegida, { recursive: true });
    if (validarCarpeta(elegida)) throw new Error("no escribible");
  } catch {
    elegida = carpetaDatosPorDefecto();
    mkdirSync(elegida, { recursive: true });
  }
  if (config.dataDir !== elegida) guardarConfig({ ...config, dataDir: elegida });
  escribirRegistro(elegida);
  return elegida;
}

// Carpeta de datos y configuración de la app de escritorio (userData/config.json).
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { accessSync, appendFileSync, constants, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { dirname, isAbsolute, join, parse, resolve } from "node:path";
import { app } from "electron";
import { argumentosIcacls, carpetaDentroDeInstalacion, decidirCarpetaDatos, estadoCarpetaDatos, MARCADOR_DATOS } from "./seguridad";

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

/** Deja constancia de un problema no fatal en <datos>/logs/app-avisos.log (y en la consola). */
function avisar(carpeta: string, texto: string) {
  console.warn(texto);
  try {
    mkdirSync(join(carpeta, "logs"), { recursive: true });
    appendFileSync(join(carpeta, "logs", "app-avisos.log"), `${new Date().toISOString()} ${texto}\n`, "utf8");
  } catch {
    // sin registro posible: basta la consola
  }
}

/**
 * Windows: ACL propia (usuario actual, SYSTEM y Administradores, sin herencia). Si icacls falla, se registra un aviso
 * y se sigue: la app funciona igual, solo sin el endurecimiento.
 */
function protegerCarpeta(carpeta: string) {
  if (process.platform !== "win32") return;
  const icacls = join(process.env.SystemRoot || "C:\\Windows", "System32", "icacls.exe");
  const dominio = process.env.USERDOMAIN;
  const usuario = dominio ? `${dominio}\\${userInfo().username}` : userInfo().username;
  for (const args of argumentosIcacls(carpeta, usuario)) {
    try {
      execFileSync(icacls, args, { windowsHide: true, timeout: 60_000, stdio: "ignore" });
    } catch (error) {
      avisar(carpeta, `Aviso: no se pudieron ajustar los permisos de la carpeta de datos (icacls ${args.slice(1).join(" ")}): ${error instanceof Error ? error.message : String(error)}`);
      return;
    }
  }
}

/**
 * Marca la carpeta como carpeta de datos de Nexusjutsu (el desinstalador solo borra carpetas marcadas) y, la primera vez,
 * le pone permisos solo para el usuario actual.
 */
export function marcarCarpetaDatos(carpeta: string) {
  const marcador = join(carpeta, MARCADOR_DATOS);
  if (existsSync(marcador)) return;
  protegerCarpeta(carpeta);
  try {
    writeFileSync(marcador, "Carpeta de datos de Nexusjutsu. No borres este archivo: el desinstalador lo usa para reconocerla.\r\n", "utf8");
  } catch (error) {
    avisar(carpeta, `Aviso: no se pudo crear ${MARCADOR_DATOS}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/**
 * Devuelve null si la carpeta sirve como carpeta de datos; si no, el motivo en español. Con `nueva` (cambio desde
 * Configuración) además exige que esté vacía o que ya sea una carpeta de datos de Nexusjutsu (tenga el marcador), para
 * que el desinstalador nunca pueda borrar carpetas ajenas como «models» de otro programa.
 */
export function validarCarpeta(ruta: string, nueva = false): string | null {
  if (typeof ruta !== "string" || !ruta.trim() || ruta.includes("\0")) return "La ruta no es válida.";
  if (!isAbsolute(ruta)) return "La ruta debe ser absoluta.";
  const normal = resolve(ruta);
  if (parse(normal).root === normal) return "Elige una carpeta, no la raíz de una unidad.";
  try {
    if (!statSync(normal).isDirectory()) return "La ruta no es una carpeta.";
  } catch {
    return "La carpeta no existe.";
  }
  if (nueva) {
    // La carpeta de la aplicación se borra al desinstalar o reparar: los datos nunca deben vivir dentro.
    if (app.isPackaged && carpetaDentroDeInstalacion(normal, dirname(app.getPath("exe")))) return "Elige una carpeta fuera de la carpeta de instalación de Nexusjutsu: se borraría al desinstalar.";
    try {
      if (estadoCarpetaDatos(normal) === "ocupada") return "Elige una carpeta vacía (o una carpeta de datos de Nexusjutsu): esta ya contiene otros archivos.";
    } catch {
      return "No se puede leer el contenido de esa carpeta.";
    }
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
  // Si la carpeta guardada no está disponible (disco desconectado, carpeta sin permisos) se usa la de por defecto SOLO en
  // este arranque: no se reescribe config.json ni el registro, así el puntero a la carpeta real sobrevive y, al volver el
  // disco, se recupera todo. Antes se sobrescribía y los datos «desaparecían» aunque seguían intactos en el otro disco.
  const { carpeta: elegida, alternativa } = decidirCarpetaDatos(candidata, carpetaDatosPorDefecto(), (c) => {
    mkdirSync(c, { recursive: true });
    return validarCarpeta(c) === null;
  });
  if (alternativa) {
    mkdirSync(elegida, { recursive: true });
    avisar(elegida, `Aviso: la carpeta de datos configurada (${candidata}) no está disponible; en este arranque se usa ${elegida}. No se ha cambiado la configuración.`);
    marcarCarpetaDatos(elegida);
    return elegida;
  }
  marcarCarpetaDatos(elegida);
  if (config.dataDir !== elegida) guardarConfig({ ...config, dataDir: elegida });
  escribirRegistro(elegida);
  return elegida;
}

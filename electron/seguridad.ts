// Utilidades de seguridad del proceso principal SIN dependencias de Electron (se prueban con node --test).
import { readdirSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";

/** Marcador que identifica una carpeta de datos creada por Nexusjutsu (lo crean la app y el instalador). */
export const MARCADOR_DATOS = ".nexusjutsu-data";

/** Cookie y cabecera con el token de sesión por arranque (lib/http.ts las comprueba). */
export const COOKIE_SESION = "nexusjutsu_session";
export const CABECERA_SESION = "X-Nexusjutsu-Session";

// Variables del sistema que el servidor y sus hijos (ComfyUI, pip, 7-Zip, taskkill) necesitan en Windows y Linux.
// Todo lo demás (NODE_OPTIONS, NEXUSJUTSU_7ZA, NEXUSJUTSU_APP_DIR, NEXUSJUTSU_CATALOG, COMFYUI_URL, contraseñas…) se
// descarta en la app empaquetada: un proceso del mismo usuario no puede redirigir a qué binario o script se llama.
const VARIABLES_SISTEMA = new Set(
  [
    "PATH", "PATHEXT", "SYSTEMROOT", "SYSTEMDRIVE", "WINDIR", "COMSPEC", "TEMP", "TMP", "TMPDIR", "LOCALAPPDATA", "APPDATA",
    "USERPROFILE", "HOMEDRIVE", "HOMEPATH", "HOME", "USERNAME", "USERDOMAIN", "COMPUTERNAME", "PROGRAMDATA", "PROGRAMFILES",
    "PROGRAMFILES(X86)", "PROGRAMW6432", "COMMONPROGRAMFILES", "COMMONPROGRAMFILES(X86)", "COMMONPROGRAMW6432", "PUBLIC", "OS",
    "NUMBER_OF_PROCESSORS", "PROCESSOR_ARCHITECTURE", "PROCESSOR_IDENTIFIER", "LANG", "LC_ALL", "TZ",
    // Proxy corporativo para descargas (HF, GitHub, PyPI) y la elección de GPU de CUDA.
    "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "CUDA_VISIBLE_DEVICES", "CUDA_PATH",
    // Lo fija electron-builder para la versión portátil.
    "PORTABLE_EXECUTABLE_FILE", "PORTABLE_EXECUTABLE_DIR",
  ].map((nombre) => nombre.toUpperCase()),
);

/**
 * Entorno del servidor interno. En la app empaquetada solo pasa la lista blanca de variables del sistema más las
 * propias; en desarrollo (sin empaquetar) se hereda todo para poder usar overrides como NEXUSJUTSU_7ZA.
 */
export function entornoServidor(heredado: Record<string, string | undefined>, propias: Record<string, string>, empaquetada: boolean): Record<string, string> {
  const entorno: Record<string, string> = {};
  for (const [nombre, valor] of Object.entries(heredado)) {
    if (valor === undefined) continue;
    if (!empaquetada || VARIABLES_SISTEMA.has(nombre.toUpperCase())) entorno[nombre] = valor;
  }
  // Las propias ganan (también sobre una variable heredada con otra capitalización).
  for (const nombre of Object.keys(entorno)) if (Object.keys(propias).some((p) => p.toUpperCase() === nombre.toUpperCase())) delete entorno[nombre];
  return { ...entorno, ...propias };
}

/** true si `ruta` (ya resuelta con realpath) está dentro de `base` o es la propia base. */
export function rutaDentro(base: string, ruta: string): boolean {
  const rel = relative(base, ruta);
  return !(rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel));
}

/** "vacia", "marcada" (ya es carpeta de Nexusjutsu) u "ocupada" (tiene otras cosas): solo las dos primeras se aceptan. */
export function estadoCarpetaDatos(carpeta: string): "vacia" | "marcada" | "ocupada" {
  const entradas = readdirSync(carpeta);
  if (entradas.includes(MARCADOR_DATOS)) return "marcada";
  return entradas.length === 0 ? "vacia" : "ocupada";
}

/**
 * Argumentos de icacls para que la carpeta de datos sea solo del usuario actual (más SYSTEM y Administradores), sin
 * herencia: en una unidad no del sistema la ACL heredada suele dar Modificar a «Usuarios autenticados».
 * Se usan SID (*S-1-5-18 = SYSTEM, *S-1-5-32-544 = Administradores) para no depender del idioma de Windows; además se
 * quitan permisos explícitos de Todos (S-1-1-0), Usuarios autenticados (S-1-5-11) y Usuarios (S-1-5-32-545).
 */
export function argumentosIcacls(carpeta: string, usuario: string): string[][] {
  return [
    // Primero se conceden los permisos propios y después se corta la herencia: nunca queda una carpeta sin dueño.
    [carpeta, "/grant:r", `${usuario}:(OI)(CI)F`, "*S-1-5-18:(OI)(CI)F", "*S-1-5-32-544:(OI)(CI)F", "/Q"],
    [carpeta, "/inheritance:r", "/Q"],
    [carpeta, "/remove:g", "*S-1-1-0", "*S-1-5-11", "*S-1-5-32-545", "/Q"],
  ];
}

/**
 * Elige la carpeta de datos de este arranque. `comprobar` crea y valida la candidata (true = sirve). Si no sirve (por
 * ejemplo, el disco D: no está conectado) se usa `porDefecto` SOLO en este arranque: `alternativa` = true indica que no hay
 * que guardarla en config.json ni en el registro, para no perder el puntero a la carpeta real cuando el disco vuelva.
 */
export function decidirCarpetaDatos(candidata: string, porDefecto: string, comprobar: (carpeta: string) => boolean): { carpeta: string; alternativa: boolean } {
  const elegida = resolve(candidata);
  let sirve = false;
  try {
    sirve = comprobar(elegida);
  } catch {
    sirve = false;
  }
  return sirve ? { carpeta: elegida, alternativa: false } : { carpeta: resolve(porDefecto), alternativa: true };
}

/** true si `carpeta` es la carpeta de instalación o está dentro de ella: el desinstalador la borraría con la aplicación. */
export function carpetaDentroDeInstalacion(carpeta: string, instalacion: string, insensibleAMayusculas = process.platform === "win32"): boolean {
  const norm = (r: string) => (insensibleAMayusculas ? resolve(r).toLowerCase() : resolve(r));
  const base = norm(instalacion);
  const candidata = norm(carpeta);
  const prefijo = base.endsWith(sep) ? base : base + sep;
  return candidata === base || candidata.startsWith(prefijo);
}

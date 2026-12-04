import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { SESSION_COOKIE, SESSION_HEADER } from "../lib/http.ts";

// electron/ es CommonJS (electron/package.json), así que Node no puede importar el .ts con sintaxis ESM directamente:
// se quitan los tipos y se carga como módulo ESM desde una URL data: (solo importa módulos node:*).
const fuente = stripTypeScriptTypes(readFileSync(new URL("../electron/seguridad.ts", import.meta.url), "utf8"));
const seguridad: typeof import("../electron/seguridad.ts") = await import(`data:text/javascript;base64,${Buffer.from(fuente).toString("base64")}`);
const { argumentosIcacls, CABECERA_SESION, COOKIE_SESION, carpetaDentroDeInstalacion, decidirCarpetaDatos, entornoServidor, estadoCarpetaDatos, MARCADOR_DATOS, rutaDentro } = seguridad;

test("Electron y el servidor usan el mismo nombre de cookie y de cabecera de sesión", () => {
  assert.equal(COOKIE_SESION, SESSION_COOKIE);
  assert.equal(CABECERA_SESION, SESSION_HEADER);
});

test("app empaquetada: el entorno del servidor es lista blanca y no hereda overrides peligrosos", () => {
  const heredado = {
    Path: "C:\\Windows\\System32", SystemRoot: "C:\\Windows", TEMP: "C:\\Temp", LOCALAPPDATA: "C:\\U\\AppData\\Local", USERPROFILE: "C:\\U",
    NODE_OPTIONS: "--require C:\\malo.js", NEXUSJUTSU_7ZA: "C:\\malo.exe", NEXUSJUTSU_APP_DIR: "C:\\malo", NEXUSJUTSU_CATALOG: "C:\\malo.json",
    NEXUSJUTSU_PASSWORD: "x", COMFYUI_URL: "http://127.0.0.1:8188", COMFY_API_KEY: "k", ELECTRON_RUN_AS_NODE: "0", PYTHONPATH: "C:\\malo",
    nexusjutsu_data_dir: "C:\\otra", HTTPS_PROXY: "http://proxy:8080",
  };
  const propias = { ELECTRON_RUN_AS_NODE: "1", NEXUSJUTSU_DATA_DIR: "C:\\datos", NEXUSJUTSU_SESSION_TOKEN: "t" };
  const entorno = entornoServidor(heredado, propias, true);
  for (const peligrosa of ["NODE_OPTIONS", "NEXUSJUTSU_7ZA", "NEXUSJUTSU_APP_DIR", "NEXUSJUTSU_CATALOG", "NEXUSJUTSU_PASSWORD", "COMFYUI_URL", "COMFY_API_KEY", "PYTHONPATH", "nexusjutsu_data_dir"]) {
    assert.equal(entorno[peligrosa], undefined, `${peligrosa} no debe heredarse`);
  }
  for (const necesaria of ["Path", "SystemRoot", "TEMP", "LOCALAPPDATA", "USERPROFILE", "HTTPS_PROXY"]) assert.equal(entorno[necesaria], heredado[necesaria as keyof typeof heredado]);
  assert.equal(entorno.ELECTRON_RUN_AS_NODE, "1");
  assert.equal(entorno.NEXUSJUTSU_DATA_DIR, "C:\\datos");
  // Sin empaquetar (desarrollo) se hereda todo, pero las propias siguen ganando.
  const desarrollo = entornoServidor(heredado, propias, false);
  assert.equal(desarrollo.NEXUSJUTSU_7ZA, "C:\\malo.exe");
  assert.equal(desarrollo.ELECTRON_RUN_AS_NODE, "1");
  assert.equal(desarrollo.nexusjutsu_data_dir, undefined, "una variable propia con otra capitalización no se duplica");
});

test("rutaDentro: acepta la base y sus hijos (también nombres que empiezan por ..) y rechaza salir de ella", () => {
  const base = path.resolve(tmpdir(), "nx-base");
  assert.equal(rutaDentro(base, base), true);
  assert.equal(rutaDentro(base, path.join(base, "library", "a.png")), true);
  assert.equal(rutaDentro(base, path.join(base, "..foo")), true, "..foo es un nombre legítimo");
  assert.equal(rutaDentro(base, path.join(base, "..foo", "x")), true);
  assert.equal(rutaDentro(base, path.dirname(base)), false);
  assert.equal(rutaDentro(base, path.join(path.dirname(base), "otra")), false);
  assert.equal(rutaDentro(base, `${base}-hermana`), false);
});

test("estadoCarpetaDatos: vacía, marcada u ocupada", () => {
  const raiz = mkdtempSync(path.join(tmpdir(), "nx-datos-"));
  const vacia = path.join(raiz, "vacia");
  mkdirSync(vacia);
  assert.equal(estadoCarpetaDatos(vacia), "vacia");
  const ocupada = path.join(raiz, "ocupada");
  mkdirSync(path.join(ocupada, "models"), { recursive: true });
  assert.equal(estadoCarpetaDatos(ocupada), "ocupada");
  writeFileSync(path.join(ocupada, MARCADOR_DATOS), "");
  assert.equal(estadoCarpetaDatos(ocupada), "marcada");
});

test("icacls: concede antes de cortar la herencia, usa SID independientes del idioma y retira grupos amplios", () => {
  const pasos = argumentosIcacls("D:\\Nexusjutsu", "PC\\ana");
  assert.equal(pasos.length, 3);
  assert.deepEqual(pasos[0].slice(0, 3), ["D:\\Nexusjutsu", "/grant:r", "PC\\ana:(OI)(CI)F"]);
  assert.ok(pasos[0].includes("*S-1-5-18:(OI)(CI)F") && pasos[0].includes("*S-1-5-32-544:(OI)(CI)F"));
  assert.deepEqual(pasos[1], ["D:\\Nexusjutsu", "/inheritance:r", "/Q"]);
  for (const sid of ["*S-1-1-0", "*S-1-5-11", "*S-1-5-32-545"]) assert.ok(pasos[2].includes(sid));
  for (const paso of pasos) assert.equal(paso[0], "D:\\Nexusjutsu", "la ruta va como argumento, nunca por shell");
});

// Acceso remoto (electron/acceso.ts): módulo sin imports relativos, se carga igual que seguridad.ts.
const acceso: typeof import("../electron/acceso.ts") = await import(
  `data:text/javascript;base64,${Buffer.from(stripTypeScriptTypes(readFileSync(new URL("../electron/acceso.ts", import.meta.url), "utf8"))).toString("base64")}`
);

function carpetaConAjustes(contenido?: string) {
  const carpeta = mkdtempSync(path.join(tmpdir(), "nx-acceso-"));
  if (contenido !== undefined) {
    mkdirSync(path.join(carpeta, "db"));
    writeFileSync(path.join(carpeta, "db", "settings.json"), contenido);
  }
  return carpeta;
}

test("leerAccesoRemoto: tolera archivo ausente o corrupto y valida el puerto", () => {
  const apagado = { enabled: false, port: 47860 };
  assert.deepEqual(acceso.leerAccesoRemoto(carpetaConAjustes()), apagado, "sin archivo");
  assert.deepEqual(acceso.leerAccesoRemoto(carpetaConAjustes("{no es json")), apagado, "corrupto");
  assert.deepEqual(acceso.leerAccesoRemoto(carpetaConAjustes("[]")), apagado);
  assert.deepEqual(acceso.leerAccesoRemoto(carpetaConAjustes(JSON.stringify({ region: "EU" }))), apagado, "sin remoteAccess");
  assert.deepEqual(acceso.leerAccesoRemoto(carpetaConAjustes(JSON.stringify({ remoteAccess: { enabled: true, port: 50123 } }))), { enabled: true, port: 50123 });
  assert.deepEqual(acceso.leerAccesoRemoto(carpetaConAjustes(JSON.stringify({ remoteAccess: { enabled: true, port: 80 } }))), apagado, "puerto no válido: no se activa");
  assert.deepEqual(acceso.leerAccesoRemoto(carpetaConAjustes(JSON.stringify({ remoteAccess: { enabled: "true", port: 50000 } }))), { enabled: false, port: 50000 });
});

test("elegirPuerto: fijo si está libre, aleatorio si está ocupado o desactivado", async () => {
  const libre = async (p: number) => ({ libre: true, puerto: p || 40001 });
  const ocupado = async (p: number) => (p === 47860 ? { libre: false, puerto: p } : { libre: true, puerto: 40002 });
  assert.deepEqual(await acceso.elegirPuerto({ enabled: true, port: 47860 }, libre), { puerto: 47860, modo: "fijo" });
  assert.deepEqual(await acceso.elegirPuerto({ enabled: true, port: 47860 }, ocupado), { puerto: 40002, modo: "ocupado" });
  assert.deepEqual(await acceso.elegirPuerto({ enabled: false, port: 47860 }, libre), { puerto: 40001, modo: "local" });
  await assert.rejects(() => acceso.elegirPuerto({ enabled: false, port: 47860 }, async (p) => ({ libre: false, puerto: p })), /puerto local/);
});

test("probarPuerto: detecta un puerto real ocupado en 127.0.0.1", async () => {
  const { createServer } = await import("node:net");
  const ocupante = createServer();
  await new Promise<void>((r) => ocupante.listen(0, "127.0.0.1", r));
  const puerto = (ocupante.address() as { port: number }).port;
  try {
    assert.equal((await acceso.probarPuerto(puerto)).libre, false);
    const otro = await acceso.probarPuerto(0);
    assert.equal(otro.libre, true);
    assert.ok(otro.puerto > 0);
  } finally {
    ocupante.close();
  }
});

test("decidirCarpetaDatos: si la carpeta guardada no sirve se usa la de por defecto sin persistirla", () => {
  const sirve = decidirCarpetaDatos("/datos/a", "/datos/defecto", () => true);
  assert.deepEqual(sirve, { carpeta: path.resolve("/datos/a"), alternativa: false });
  const ausente = decidirCarpetaDatos("/disco-ausente/datos", "/datos/defecto", (c) => c !== path.resolve("/disco-ausente/datos"));
  assert.deepEqual(ausente, { carpeta: path.resolve("/datos/defecto"), alternativa: true });
  const lanza = decidirCarpetaDatos("/disco-ausente/datos", "/datos/defecto", () => {
    throw new Error("ENOENT");
  });
  assert.equal(lanza.alternativa, true);
});

test("carpetaDentroDeInstalacion: detecta datos dentro de la carpeta de la aplicación", () => {
  assert.equal(carpetaDentroDeInstalacion("/apps/Nexusjutsu/datos", "/apps/Nexusjutsu", false), true);
  assert.equal(carpetaDentroDeInstalacion("/apps/Nexusjutsu", "/apps/Nexusjutsu", false), true);
  assert.equal(carpetaDentroDeInstalacion("/apps/Nexusjutsu-datos", "/apps/Nexusjutsu", false), false);
  assert.equal(carpetaDentroDeInstalacion("/d/NexusjutsuData", "/apps/Nexusjutsu", false), false);
  assert.equal(carpetaDentroDeInstalacion("/Apps/NEXUSJUTSU/x", "/apps/nexusjutsu", false), false);
  assert.equal(carpetaDentroDeInstalacion("/Apps/NEXUSJUTSU/x", "/apps/nexusjutsu", true), true);
});

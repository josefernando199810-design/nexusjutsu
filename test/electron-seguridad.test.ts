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
const { argumentosIcacls, CABECERA_SESION, COOKIE_SESION, entornoServidor, estadoCarpetaDatos, MARCADOR_DATOS, rutaDentro } = seguridad;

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

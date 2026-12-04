// Ejecutor de la auditoría local (scripts/auditoria/auditar.mjs + lib/lab/pruebas-pc/orquestador.ts) en Linux.
// REAL: procesos hijo supervisados, cerrojo con PID, PAUSA, estado JSONL en disco, señales (SIGKILL), informe, app de laboratorio en 127.0.0.1.
// SIMULADO: ComfyUI/Ollama/LightX2V (servidores HTTP falsos en 127.0.0.1) y nvidia-smi (script falso en el PATH). No prueban los motores reales:
// eso lo hace el PC (docs/lab/cierre/INICIO_RAPIDO_CODEX.md). Si hubiera `pwsh`, además se valida la sintaxis del .ps1 (aquí no lo hay → se omite).
import test from "node:test";
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { mkdtemp, readFile, readdir, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { rutasAud } from "../../lib/lab/pruebas-pc/orquestador.ts";
import { esperarCondicion } from "./ayudantes/esperar.ts";
import { comfyFalso, lightx2vFalso, nvidiaSmiFalso, ollamaFalso, type Falso } from "./pc/servicios-falsos.ts";

const REPO = resolve(import.meta.dirname, "..", "..");
const SCRIPT = join(REPO, "scripts", "auditoria", "auditar.mjs");
const CERRADO = "http://127.0.0.1:9"; // puerto cerrado: «motor no arrancado»

/** `node --test` anidado dentro de otro `node --test` cambia de formato si hereda NODE_TEST_CONTEXT: se quita para que el hijo se comporte como en el PC. */
const sinContextoTest = (e: NodeJS.ProcessEnv): NodeJS.ProcessEnv => { const r = { ...e }; delete r.NODE_TEST_CONTEXT; return r; };
interface Corrida { codigo: number | null; salida: string; pid: number | undefined; terminado: Promise<void> }
function lanzar(args: string[], env: Record<string, string> = {}): Corrida {
  const p = spawn(process.execPath, ["--experimental-strip-types", "--no-warnings", SCRIPT, ...args], { cwd: REPO, env: sinContextoTest({ ...process.env, ...env }) });
  const c: Corrida = { codigo: null, salida: "", pid: p.pid, terminado: Promise.resolve() };
  p.stdout.on("data", (d) => { c.salida += d; }); p.stderr.on("data", (d) => { c.salida += d; });
  c.terminado = new Promise<void>((r) => p.on("close", (cod) => { c.codigo = cod; r(); }));
  return c;
}
const correr = async (args: string[], env?: Record<string, string>) => { const c = lanzar(args, env); await c.terminado; return c; };
const leerJson = async <T>(ruta: string): Promise<T | null> => { try { return JSON.parse(await readFile(ruta, "utf8")) as T; } catch { return null; } };
const indice = async (salida: string) => (await leerJson<{ resultados: Record<string, { estado: string; huella: string }> }>(rutasAud(salida).indice))?.resultados ?? {};

interface Entorno { salida: string; comfy: Falso; ollama: Falso; lx: Falso; smi: Awaited<ReturnType<typeof nvidiaSmiFalso>>; env: Record<string, string>; base: string[]; cerrar(): Promise<void> }
async function entorno(): Promise<Entorno> {
  const salida = await mkdtemp(join(tmpdir(), "nx-aud-"));
  const [comfy, ollama, lx, smi] = await Promise.all([comfyFalso(), ollamaFalso(), lightx2vFalso(), nvidiaSmiFalso(50)]);
  return {
    salida, comfy, ollama, lx, smi,
    env: { PATH: `${smi.bin}${delimiter}${process.env.PATH}`, NX_COMFY_URL: comfy.url, NX_OLLAMA_URL: ollama.url, NX_LIGHTX2V_URL: lx.url },
    base: ["--salida", salida, "--comfy-url", comfy.url, "--ollama-url", ollama.url, "--lightx2v-url", lx.url],
    cerrar: async () => { await Promise.all([comfy.cerrar(), ollama.cerrar(), lx.cerrar(), smi.limpiar()]); await rm(salida, { recursive: true, force: true }); },
  };
}

test("reanudación: se mata el proceso hijo a mitad de la fase y al repetir NO se rehacen los casos válidos", { timeout: 120_000 }, async () => {
  const e = await entorno();
  try {
    e.ollama.modo.colgar = true; // el caso «ollama» queda esperando (la sonda aborta a los 4 s): ventana para matar al hijo
    const c = lanzar(["--fases", "4", ...e.base], e.env);
    await esperarCondicion("comfyui y lightx2v terminados", async () => { const i = await indice(e.salida); return i["04|comfyui"] && i["04|lightx2v"] ? i : null; }, 60_000, 50);
    const pidHijo = (await leerJson<{ pidHijo: number | null }>(rutasAud(e.salida).progreso))?.pidHijo;
    assert.ok(pidHijo, "progreso.json debe publicar el PID del hijo");
    process.kill(pidHijo!, "SIGKILL");
    await c.terminado;
    assert.equal(c.codigo, 1, c.salida); // fase interrumpida = no limpia
    assert.match(c.salida, /anormal|SIGKILL/i);
    const stats1 = e.comfy.peticiones.filter((x) => x === "GET /system_stats").length;
    e.ollama.modo.colgar = false;
    const c2 = await correr(["--fases", "4", ...e.base], e.env);
    const i = await indice(e.salida);
    assert.equal(i["04|ollama"]?.estado, "correcto", c2.salida);
    assert.equal(e.comfy.peticiones.filter((x) => x === "GET /system_stats").length, stats1, "ComfyUI no debe volver a sondearse: su resultado era válido");
    assert.match(c2.salida, /reutiliz/i);
  } finally { await e.cerrar(); }
});

test("cerrojo: una segunda ejecución sale con código 4; un cerrojo de un PID muerto se sustituye", { timeout: 120_000 }, async () => {
  const e = await entorno();
  try {
    e.ollama.modo.colgar = true;
    const primera = lanzar(["--fases", "4", ...e.base], e.env);
    await esperarCondicion("cerrojo creado", async () => (await leerJson<{ pid: number }>(rutasAud(e.salida).cerrojo))?.pid ?? null, 30_000, 50);
    const segunda = await correr(["--fases", "4", ...e.base], e.env);
    assert.equal(segunda.codigo, 4, segunda.salida);
    assert.match(segunda.salida, /otra ejecución|PID/i);
    await primera.terminado;
    assert.equal(await readFile(rutasAud(e.salida).cerrojo, "utf8").catch(() => null), null, "al terminar se libera el cerrojo");
    await writeFile(rutasAud(e.salida).cerrojo, JSON.stringify({ pid: 2_147_000_000, desde: "2020-01-01T00:00:00Z" }));
    e.ollama.modo.colgar = false;
    const tercera = await correr(["--fases", "4", ...e.base], e.env);
    assert.notEqual(tercera.codigo, 4, tercera.salida);
  } finally { await e.cerrar(); }
});

test("PAUSA: con el archivo presente no se ejecuta ningún caso; -Continuar la quita y sigue", { timeout: 120_000 }, async () => {
  const e = await entorno();
  try {
    const R = rutasAud(e.salida);
    await correr(["--pausar", "--salida", e.salida]);
    assert.ok(await readFile(R.pausa, "utf8").then(() => true, () => false), "se crea PAUSA");
    const c = lanzar(["--fases", "4", ...e.base], e.env);
    await esperarCondicion("estado pausado", async () => (await leerJson<{ estado: string }>(R.progreso))?.estado === "pausado" || null, 30_000, 100);
    assert.deepEqual(Object.keys(await indice(e.salida)), [], "en pausa no se ejecuta ningún caso");
    await correr(["--continuar", "--salida", e.salida]);
    await c.terminado;
    assert.ok(Object.keys(await indice(e.salida)).length >= 3);
  } finally { await e.cerrar(); }
});

test("parada crítica por temperatura (≥ umbral del panel): código 3, critico.json y la fase siguiente NO se ejecuta", { timeout: 120_000 }, async () => {
  const e = await entorno();
  try {
    await e.smi.cambiarTemp(90);
    const c = await correr(["--fases", "1,4", ...e.base], e.env);
    assert.equal(c.codigo, 3, c.salida);
    const crit = await leerJson<{ motivo?: string; tipo?: string }>(rutasAud(e.salida).critico);
    assert.ok(crit, "critico.json");
    assert.match(JSON.stringify(crit), /temperatura|°C/i);
    assert.ok(!Object.keys(await indice(e.salida)).some((k) => k.startsWith("04|")), "la fase 4 no debe ejecutarse tras la parada");
    assert.match(await readFile(rutasAud(e.salida).resumen, "utf8"), /parada|crític/i);
  } finally { await e.cerrar(); }
});

test("parada crítica por disco por debajo del mínimo: código 3 antes de seguir", { timeout: 120_000 }, async () => {
  const e = await entorno();
  try {
    const c = await correr(["--fases", "1,4", "--disco-minimo-mb", "999999999", ...e.base], e.env);
    assert.equal(c.codigo, 3, c.salida);
    assert.match(JSON.stringify(await leerJson(rutasAud(e.salida).critico)), /disco|espacio/i);
  } finally { await e.cerrar(); }
});

test("fallo NO crítico: la fase y la auditoría continúan, código 1 y el resumen da el comando para repetir solo lo afectado", { timeout: 120_000 }, async () => {
  const e = await entorno();
  try {
    e.lx.modo.status = 500;
    const c = await correr(["--fases", "4,17", ...e.base], e.env);
    assert.equal(c.codigo, 1, c.salida);
    const i = await indice(e.salida);
    assert.equal(i["04|lightx2v"]?.estado, "fallo");
    assert.ok(i["04|ollama"], "los casos posteriores se ejecutan");
    const resumen = await readFile(rutasAud(e.salida).resumen, "utf8");
    assert.match(resumen, /-Fases 4/);
    assert.match(resumen, /Auditar-Nexusjutsu\.ps1/);
    assert.ok(resumen.split("\n").length <= 45, `el resumen debe caber en una pantalla (${resumen.split("\n").length} líneas)`);
    const inf = await leerJson<{ veredicto: string; fases: unknown[] }>(rutasAud(e.salida).informeJson);
    assert.equal(inf?.veredicto, "con-fallos");
    assert.match(await readFile(rutasAud(e.salida).informeMd, "utf8"), /lightx2v/i);
  } finally { await e.cerrar(); }
});

test("invalidación por huella: otra URL de motor re-evalúa el caso; las iguales se reutilizan; --desde-cero aparta el estado sin borrarlo", { timeout: 120_000 }, async () => {
  const e = await entorno();
  const otro = await comfyFalso();
  try {
    await correr(["--fases", "4", ...e.base], e.env);
    const antes = (await indice(e.salida))["04|comfyui"];
    const cambiado = e.base.map((x) => (x === e.comfy.url ? otro.url : x));
    await correr(["--fases", "4", ...cambiado], e.env);
    assert.ok(otro.peticiones.includes("GET /system_stats"), "con otra URL el caso se vuelve a ejecutar");
    assert.notEqual((await indice(e.salida))["04|comfyui"].huella, antes.huella);
    await correr(["--fases", "4", "--desde-cero", ...cambiado], e.env);
    const dirs = await readdir(rutasAud(e.salida).estado.replace(/estado$/, ""));
    assert.ok(dirs.some((d) => d.startsWith("estado-previo-")), "el estado anterior se aparta, no se borra");
  } finally { await otro.cerrar(); await e.cerrar(); }
});

test("sin motores, las fases 8-12 quedan «pendiente» con motivo (nunca «correcto» ni inventadas)", { timeout: 300_000 }, async () => {
  const e = await entorno();
  try {
    const env = { ...e.env, NX_COMFY_URL: CERRADO, NX_OLLAMA_URL: CERRADO };
    await correr(["--fases", "8", "--salida", e.salida, "--comfy-url", CERRADO, "--ollama-url", CERRADO], env);
    const i = await indice(e.salida);
    assert.equal(i["08|imagen-arquitecturas"]?.estado, "pendiente");
    const inf = await leerJson<{ veredicto: string }>(rutasAud(e.salida).informeJson);
    assert.notEqual(inf?.veredicto, "plataforma-verificada");
  } finally { await e.cerrar(); }
});

test("fase 13 con la app de laboratorio REAL en 127.0.0.1, ComfyUI falso y nvidia-smi falso: el gestor libera por /free", { timeout: 300_000 }, async () => {
  const e = await entorno();
  try {
    const c = await correr(["--fases", "13", ...e.base], e.env);
    assert.ok(e.comfy.peticiones.includes("POST /free"), `ComfyUI falso no recibió /free\n${c.salida}`);
    assert.equal((await indice(e.salida))["13|recursos-real"]?.estado, "correcto", c.salida);
  } finally { await e.cerrar(); }
});

test("argumentos: una fase inexistente o --desde > --hasta sale con código 2", async () => {
  assert.equal((await correr(["--fases", "99"])).codigo, 2);
  assert.equal((await correr(["--desde", "9", "--hasta", "3"])).codigo, 2);
});

test("Auditar-Nexusjutsu.ps1: sintaxis válida con pwsh (se omite si no hay PowerShell)", { skip: (() => { try { execFileSync("pwsh", ["-NoProfile", "-Command", "1"], { stdio: "ignore" }); return false; } catch { return "pwsh no está disponible en Linux: la sintaxis del .ps1 queda pendiente de validar en Windows."; } })() }, () => {
  const ruta = join(REPO, "scripts", "auditoria", "Auditar-Nexusjutsu.ps1");
  execFileSync("pwsh", ["-NoProfile", "-Command", `$e=$null;[void][System.Management.Automation.Language.Parser]::ParseFile('${ruta}',[ref]$null,[ref]$e);if($e){$e;exit 1}`]);
});

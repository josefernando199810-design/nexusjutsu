#!/usr/bin/env node
// EJECUTOR ÚNICO de la auditoría local de Nexusjutsu (Windows). Núcleo Node del comando `scripts\auditoria\Auditar-Nexusjutsu.ps1`.
// Uso (desde la raíz del repo):
//   node --experimental-strip-types --no-warnings scripts/auditoria/auditar.mjs [--fases 1,4,motores] [--desde N] [--hasta N] [--desde-cero]
//        [--salida D:\NexusjutsuData\auditoria] [--ubicaciones "D:\lora,C:\ComfyUI\models"] [--comfy-url U] [--ollama-url U] [--lightx2v-url U]
//        [--solo-rapida] [--pausar | --continuar | --estado] [--ayuda]
// 17 fases (ver lib/lab/pruebas-pc/orquestador.ts FASES_META). Por defecto REANUDA (los casos válidos con la misma huella no se repiten).
// Arquitectura: este proceso es el SUPERVISOR (cerrojo, progreso.json, un proceso hijo por fase con su log en <salida>\logs, informe final);
// el hijo (`--hijo N`, interno) ejecuta los casos de esa fase. Solo lee el equipo y habla con 127.0.0.1; no arranca/para motores, no descarga
// modelos, no mueve ni borra modelos (lo destructivo queda PREPARADO en COMANDOS_PENDIENTES.txt).
// Códigos de salida: 0 sin fallos · 1 con fallos o fases interrumpidas · 2 argumentos · 3 parada crítica · 4 ya hay otra ejecución.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, mkdirSync } from "node:fs";
import { mkdir, readFile, statfs, writeFile } from "node:fs/promises";
import os from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const rutaScript = fileURLToPath(import.meta.url);
const lib = (p) => import(new URL(`../../lib/lab/${p}`, import.meta.url).href);
const orq = await lib("pruebas-pc/orquestador.ts");
const { validarSalida } = await lib("pruebas-pc/nucleo.ts");
const { FASES_META, parsearArgsAud, supervisar, ejecutarFaseHijo, textoEstado, crearPausa, quitarPausa, escribirInformeAud, rutasAud, sufijoComando, nombreFicheroFase, TEMP_MAX_GPU_C_POR_DEFECTO } = orq;

const AYUDA = `Auditoría local de Nexusjutsu (17 fases). Uso:
  scripts\\auditoria\\Auditar-Nexusjutsu.ps1 [-Fases 1,4,motores] [-Desde N] [-Hasta N] [-DesdeCero] [-Salida RUTA] [-Ubicaciones "D:\\lora,C:\\modelos"]
        [-ComfyUrl U] [-OllamaUrl U] [-Lightx2vUrl U] [-SoloRapida] [-Pausar] [-Continuar] [-Estado]
Fases: ${FASES_META.map((f) => `${f.num} ${f.id}`).join(" · ")}
Por defecto reanuda; -DesdeCero aparta el estado anterior (no borra) y rehace. -Estado muestra el progreso sin ejecutar.
-Pausar crea el archivo PAUSA (se respeta entre casos); -Continuar lo quita. Resultados: <Salida>\\RESUMEN.txt, informe-final.md/.json, progreso.json, errores.jsonl, logs\\, evidencias\\.
Códigos: 0 correcto · 1 fallos · 2 argumentos · 3 parada crítica · 4 ya hay otra ejecución.`;

const args = parsearArgsAud(process.argv.slice(2));
if (args.ayuda) { console.log(AYUDA); process.exit(0); }
if (args.errores.length) { for (const e of args.errores) console.error(`Error: ${e}`); console.error("Usa -Ayuda para ver las opciones."); process.exit(2); }
try { args.salida = validarSalida(args.salida, repo); } catch (e) { console.error(`Error: ${e.message}`); process.exit(2); }
const R = rutasAud(args.salida);
const ahora = () => new Date();
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- Modos que no ejecutan fases ----------
if (args.estado) { process.stdout.write(await textoEstado(args.salida)); process.exit(0); }
if (args.pausar) { await crearPausa(args.salida); console.log(`PAUSA creada: ${R.pausa}\nLa ejecución en curso se detiene ENTRE casos hasta que borres ese archivo o ejecutes con -Continuar.`); process.exit(0); }
if (args.continuar) { console.log((await quitarPausa(args.salida)) ? "PAUSA quitada: la ejecución continúa." : "No había PAUSA."); process.exit(0); }

const cfgHuella = { comfyUrl: args.comfyUrl, ollamaUrl: args.ollamaUrl, lightx2vUrl: args.lightx2vUrl, ubicaciones: args.ubicaciones, soloRapida: args.soloRapida };

// ---------- E/S real ----------
function ejecutar(cmd, a, { cwd, timeoutMs = 120_000, env, eco } = {}) {
  return new Promise((ok) => {
    let stdout = "", stderr = "", agotado = false, fin = false;
    const fija = (r) => { if (!fin) { fin = true; clearTimeout(t); ok({ stdout, stderr, agotado, ...r }); } };
    // En Windows «npm» es npm.cmd y necesita shell. Los argumentos son constantes de este script (nunca datos externos).
    const usaShell = process.platform === "win32" && cmd === "npm";
    let p;
    try { p = spawn(cmd, a, { cwd, shell: usaShell, windowsHide: true, env: env ? { ...process.env, ...env } : process.env, stdio: ["ignore", "pipe", "pipe"] }); }
    catch (e) { return ok({ codigo: null, stdout, stderr: String(e), noEncontrado: e?.code === "ENOENT", agotado: false }); }
    const t = setTimeout(() => { agotado = true; p.kill(); }, timeoutMs);
    const tope = 8_000_000;
    p.stdout.on("data", (d) => { if (stdout.length < tope) stdout += d; if (eco) process.stdout.write(d); });
    p.stderr.on("data", (d) => { if (stderr.length < tope) stderr += d; if (eco) process.stdout.write(d); });
    p.on("error", (e) => fija({ codigo: null, stderr: stderr + String(e), noEncontrado: e?.code === "ENOENT" }));
    p.on("close", (codigo) => fija({ codigo, noEncontrado: usaShell && codigo === 1 && /no se reconoce|not recognized|not found/i.test(stderr) }));
  });
}

async function huellaRepo() {
  const h = await ejecutar("git", ["rev-parse", "HEAD"], { cwd: repo, timeoutMs: 15_000 });
  if (h.codigo !== 0) return "sin-git";
  const s = await ejecutar("git", ["status", "--porcelain"], { cwd: repo, timeoutMs: 30_000 });
  return `${h.stdout.trim().slice(0, 12)}+${createHash("sha256").update(s.stdout).digest("hex").slice(0, 10)}`;
}

// ---------- HIJO: ejecuta los casos de UNA fase ----------
if (args.hijo !== null) {
  const meta = FASES_META.find((f) => f.num === args.hijo);
  if (!meta) { console.error(`Fase inexistente: ${args.hijo}`); process.exit(2); }
  const { crearFasesAud, crearVigia, liberarRecursos, sensoresAud, tempMaxDelPanel, MOTORES_POR_FASE } = await lib("pruebas-pc/fases-auditoria.ts");
  const { ejecutarCli } = await lib("auditoria-modelos/cli.ts");
  await mkdir(args.salida, { recursive: true });
  const ctx = {
    args: { fases: [], salida: args.salida, ejecutarBenchmark: false, calibrarReposo: false, comparar: null, comfyUrl: args.comfyUrl, lightx2vUrl: args.lightx2vUrl, ollamaUrl: args.ollamaUrl, errores: [] },
    ejecutar, os, plataforma: process.platform, versionNode: process.version, repo, salida: args.salida, home: os.homedir(), perfil: null, muestraInicial: null,
    fetch: (url, init) => fetch(url, { ...init, redirect: "error" }),
    esperar,
    escribir: async (nombre, contenido) => { await writeFile(join(args.salida, nombre), contenido, "utf8"); return nombre; },
    espacioLibreMb: async (ruta) => { try { const s = await statfs(ruta); return Math.floor((Number(s.bavail) * Number(s.bsize)) / 1048576); } catch { return null; } },
    aud: { salida: args.salida, ubicaciones: args.ubicaciones, comfyUrl: args.comfyUrl, ollamaUrl: args.ollamaUrl, lightx2vUrl: args.lightx2vUrl, soloRapida: args.soloRapida, fasesPedidas: args.fases, huellaRepo: args.huellaRepo, sufijo: sufijoComando(args) },
    cli: async (argv) => {
      let out = "", err = "";
      const codigo = await ejecutarCli(argv, { out: (t) => { out += `${t}\n`; console.log(t); }, err: (t) => { err += `${t}\n`; console.error(t); } });
      return { codigo, out, err };
    },
  };
  // Umbral de temperatura: el del panel de recursos (88 °C; 85 °C en portátiles) salvo que se fije --temp-max-c.
  let tempMax = args.tempMaxC;
  if (tempMax === TEMP_MAX_GPU_C_POR_DEFECTO) {
    const smi = await ejecutar("nvidia-smi", ["--query-gpu=name", "--format=csv,noheader"], { timeoutMs: 10_000 });
    tempMax = tempMaxDelPanel(smi.codigo === 0 ? smi.stdout.split("\n")[0]?.trim() : null);
  }
  const fase = crearFasesAud(ctx).find((f) => f.num === args.hijo);
  const motores = MOTORES_POR_FASE[args.hijo] ?? [];
  const resumen = await ejecutarFaseHijo(fase, {
    salida: args.salida, reanudar: true, huellaCfg: cfgHuella, huellaRepo: args.huellaRepo, ahora, esperar,
    sensores: () => sensoresAud(ctx), umbrales: { discoMinimoMb: args.discoMinimoMb, tempMaxC: tempMax, maxOom: args.maxOom },
    liberar: async () => { await liberarRecursos(ctx); },
    ...(motores.length ? { motorPerdido: crearVigia(ctx, motores) } : {}),
    log: (m) => console.log(m),
  });
  console.log(`[fase ${args.hijo}] fin: ejecutados ${resumen.ejecutados} · reutilizados ${resumen.reutilizados} · fallos ${resumen.fallos} · pendientes/bloqueados ${resumen.pendientes}${resumen.critico ? ` · PARADA CRÍTICA: ${resumen.critico.motivo}` : ""}`);
  process.exit(resumen.estado === "parada-critica" ? 3 : resumen.fallos > 0 ? 1 : 0);
}

// ---------- SUPERVISOR ----------
await mkdir(R.logs, { recursive: true });
const repoHuella = args.huellaRepo !== "sin-git" ? args.huellaRepo : await huellaRepo();
let abortado = false, hijoActual = null;
const parar = () => { abortado = true; try { hijoActual?.kill(); } catch { /* ya terminó */ } };
process.on("SIGINT", parar);
process.on("SIGTERM", parar);

const reenviar = [
  "--salida", args.salida, "--comfy-url", args.comfyUrl, "--ollama-url", args.ollamaUrl, "--lightx2v-url", args.lightx2vUrl, "--fases", args.fases.join(","),
  "--disco-minimo-mb", String(args.discoMinimoMb), "--temp-max-c", String(args.tempMaxC), "--max-oom", String(args.maxOom), "--huella-repo", repoHuella, "--reanudar",
  ...(args.ubicaciones.length ? ["--ubicaciones", args.ubicaciones.join(";")] : []), ...(args.soloRapida ? ["--solo-rapida"] : []),
];

function lanzarHijo(meta) {
  const log = join(R.logs, `${nombreFicheroFase(meta)}.log`);
  mkdirSync(R.logs, { recursive: true });
  appendFileSync(log, `\n===== ${ahora().toISOString()} · fase ${meta.num} ${meta.id} =====\n`);
  const p = spawn(process.execPath, ["--experimental-strip-types", "--no-warnings", rutaScript, "--hijo", String(meta.num), ...reenviar], { cwd: repo, windowsHide: true, stdio: ["ignore", "pipe", "pipe"], env: process.env });
  hijoActual = p;
  const salida = (d) => { process.stdout.write(d); try { appendFileSync(log, d); } catch { /* disco lleno: lo detecta el crítico */ } };
  p.stdout.on("data", salida); p.stderr.on("data", salida);
  const terminado = new Promise((ok) => { p.on("error", (e) => { salida(`Error al lanzar el proceso de la fase: ${e}\n`); ok({ codigo: null, senal: "error" }); }); p.on("close", (codigo, senal) => { hijoActual = null; ok({ codigo, senal }); }); });
  return { pid: p.pid ?? null, terminado };
}

console.log(`Auditoría local de Nexusjutsu · fases ${args.fases.join(",")} · salida ${args.salida} · ${args.reanudar ? "reanuda" : "DESDE CERO"}`);
const res = await supervisar({ args, lanzarHijo, ahora, esperar, log: (m) => console.log(m), pid: process.pid, abortado: () => abortado });
if (res.codigo === 4) process.exit(4);
const inf = await escribirInformeAud({ salida: args.salida, fasesPedidas: args.fases, sufijo: sufijoComando(args), ahora: ahora() });
console.log(`\n${await readFile(R.resumen, "utf8")}`);
console.log(`Resumen: ${R.resumen}\nInforme: ${R.informeMd}`);
process.exit(res.paradaCritica ? 3 : inf.conteo.fallo > 0 || res.fasesInterrumpidas.length ? 1 : 0);

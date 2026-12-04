#!/usr/bin/env node
// Pruebas locales del PC (punto 4): un comando, informe JSON + Markdown honesto.
// Uso (desde la raíz del repo):  node --experimental-strip-types scripts/pruebas-pc/ejecutar.mjs [--fases entorno,unitarias,lab,build,gpu,motores,benchmark]
//   [--salida <carpeta>] [--comparar <informe-anterior.json>] [--calibrar-reposo] [--ejecutar-benchmark]
//   [--comfy-url http://127.0.0.1:8188] [--lightx2v-url http://127.0.0.1:8000] [--ollama-url http://127.0.0.1:11434]
// Cablea la E/S real (spawn, fetch, fs, os) y delega toda la lógica en lib/lab/pruebas-pc/ (probada con datos inyectados).
// Solo lectura sobre el equipo: no descarga modelos, no arranca motores, no escribe fuera de la carpeta de informes.
// Código de salida: 1 si hay algún «fallo» (o argumentos/ruta inválidos: 2); 0 si no (revisa el veredicto: «incompleto» no es «todo correcto»).
import { spawn } from "node:child_process";
import { mkdir, readFile, statfs, writeFile } from "node:fs/promises";
import os from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const lib = (p) => import(new URL(`../../lib/lab/pruebas-pc/${p}`, import.meta.url).href);
const { parsearArgumentos, carpetaSalidaPorDefecto, validarSalida, construirInforme, informeMarkdown, compararInformes, esInformePC } = await lib("nucleo.ts");
const { ejecutarFases } = await lib("fases.ts");

function ejecutar(cmd, args, { cwd, timeoutMs = 120_000 } = {}) {
  return new Promise((ok) => {
    let stdout = "", stderr = "", agotado = false, fin = false;
    const fija = (r) => { if (!fin) { fin = true; clearTimeout(t); ok({ stdout, stderr, agotado, ...r }); } };
    // En Windows «npm» es npm.cmd: necesita shell. Los argumentos son constantes del propio script (nunca datos externos).
    const usaShell = process.platform === "win32" && cmd === "npm";
    let p;
    try { p = spawn(cmd, args, { cwd, shell: usaShell, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] }); }
    catch (e) { return ok({ codigo: null, stdout, stderr: String(e), noEncontrado: e?.code === "ENOENT", agotado: false }); }
    const t = setTimeout(() => { agotado = true; p.kill(); }, timeoutMs);
    const tope = 8_000_000;
    p.stdout.on("data", (d) => { if (stdout.length < tope) stdout += d; });
    p.stderr.on("data", (d) => { if (stderr.length < tope) stderr += d; });
    p.on("error", (e) => fija({ codigo: null, stderr: stderr + String(e), noEncontrado: e?.code === "ENOENT" }));
    p.on("close", (codigo) => fija({ codigo, noEncontrado: usaShell && codigo === 1 && /no se reconoce|not recognized|not found/i.test(stderr) }));
  });
}

const args = parsearArgumentos(process.argv.slice(2));
if (args.errores.length) { for (const e of args.errores) console.error(`Error: ${e}`); process.exit(2); }

const ahora = new Date();
let salida;
try {
  salida = validarSalida(args.salida ?? carpetaSalidaPorDefecto({ plataforma: process.platform, env: process.env, home: os.homedir(), fecha: ahora.toISOString() }), repo);
  await mkdir(salida, { recursive: true });
} catch (e) { console.error(`Error: ${e.message}`); process.exit(2); }

const ctx = {
  args, ejecutar, os, plataforma: process.platform, versionNode: process.version, repo, salida, home: os.homedir(), perfil: null, muestraInicial: null,
  fetch: (url, init) => fetch(url, { ...init, redirect: "error" }),
  esperar: (ms) => new Promise((r) => setTimeout(r, ms)),
  escribir: async (nombre, contenido) => { await writeFile(join(salida, nombre), contenido, "utf8"); return nombre; },
  espacioLibreMb: async (ruta) => { try { const s = await statfs(ruta); return Math.floor((Number(s.bavail) * Number(s.bsize)) / 1048576); } catch { return null; } },
};

console.log(`Pruebas locales del PC · fases: ${args.fases.join(", ")} · salida: ${salida}`);
const comprobaciones = await ejecutarFases(ctx);
const informe = construirInforme(comprobaciones, { pedidas: args.fases, perfil: ctx.perfil, plataforma: `${process.platform} ${os.release()} ${os.arch()}`, ahora });
await ctx.escribir("informe.json", JSON.stringify(informe, null, 2));
let md = informeMarkdown(informe);

if (args.comparar) {
  try {
    const previo = JSON.parse(await readFile(resolve(args.comparar), "utf8"));
    if (!esInformePC(previo)) throw new Error("no es un informe.json de estas pruebas");
    const d = compararInformes(previo, informe);
    const L = ["", "## Comparación con la ejecución anterior", "", `Anterior: ${previo.generadoEn}`, ""];
    L.push(...(d.cambiosHardware.length ? d.cambiosHardware.map((x) => `- Hardware: ${x}`) : ["- Sin cambios de hardware detectados."]));
    for (const x of d.cambiosEstado) L.push(`- ${x.id}: ${x.antes} → ${x.despues}`);
    for (const m of d.medidas) L.push(`- ${m.id} · ${m.clave}: ${m.antes} → ${m.despues}`);
    md += L.join("\n") + "\n";
  } catch (e) { md += `\n## Comparación con la ejecución anterior\n\nNo se pudo comparar: ${e.message}.\n`; }
}
await ctx.escribir("informe.md", md);
console.log(md);
console.log(`\nInforme guardado en: ${salida}\nVeredicto: ${informe.veredicto} · código de salida ${informe.codigoSalida}`);
process.exit(informe.codigoSalida);

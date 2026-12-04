#!/usr/bin/env node
// Punto de recuperación descargable y verificado de Nexusjutsu (regla R9).
// Uso: node scripts/continuidad/respaldo.mjs [--pruebas] [--salida <dir>]
//   --pruebas  ejecuta npm test, test/lab y tsc y guarda los resultados dentro de los paquetes.
// Genera en .respaldos/<fecha>-<commit>/ (excluido de git):
//   1. Nexusjutsu-Codigo-Completo-Actualizado.zip  código completo (estable/), ramas incompletas separadas,
//      LEEME, INDICE, PENDIENTES, ESTADO, RESTAURAR, instrucciones para Codex y MANIFIESTO.sha256.
//   2. Nexusjutsu-Respaldo-Completo.tar.gz         historial git completo (bundle --all), parches y código
//      (lo crea docs/lab/paquete/crear-respaldo-completo.sh).
//   3. Nexusjutsu-Incremental-<desde>-<hasta>.tar.gz  solo los commits desde el respaldo anterior (bundle + parches).
// Después restaura cada paquete en otra carpeta y comprueba manifiestos, árbol git y bundle. Si algo falla, sale con 1.
// No incluye: node_modules, datos de usuario, pesos de modelos, secretos (.env*).

import { execFileSync } from "node:child_process";
import { appendFileSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { basename, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const args = process.argv.slice(2);
const conPruebas = args.includes("--pruebas");
const iSalida = args.indexOf("--salida");
const BASE_LAB = "f3896ce";

const sh = (cmd, a, opts = {}) => execFileSync(cmd, a, { cwd: ROOT, encoding: "utf8", maxBuffer: 1 << 28, ...opts });
const git = (...a) => sh("git", a).trim();
const sha = (f) => createHash("sha256").update(readFileSync(f)).digest("hex");
const fallar = (m) => { console.error(`RESPALDO FALLIDO: ${m}`); process.exit(1); };

function manifiesto(dir) {
  const filas = [];
  const visitar = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) visitar(p);
      else if (e.isFile() && !(d === dir && e.name === "MANIFIESTO.sha256")) filas.push(`${sha(p)}  ${relative(dir, p)}`);
    }
  };
  visitar(dir);
  filas.sort((a, b) => a.slice(66).localeCompare(b.slice(66)));
  writeFileSync(join(dir, "MANIFIESTO.sha256"), filas.join("\n") + "\n");
  return filas.length;
}

function seccion(texto, titulo) {
  const i = texto.indexOf(titulo);
  if (i < 0) return "";
  const resto = texto.slice(i + titulo.length);
  const fin = resto.search(/\n## /);
  return (titulo + (fin < 0 ? resto : resto.slice(0, fin))).trim();
}

// 0. Condiciones previas.
if (git("status", "--porcelain", "--untracked-files=no")) fallar("hay cambios sin commit; haz commit antes de respaldar");
if (git("rev-parse", "--is-shallow-repository") !== "false") fallar("clon superficial: ejecuta «git fetch --unshallow origin»");
const HEAD = git("rev-parse", "HEAD");
const CORTO = HEAD.slice(0, 7);
const RAMA = git("rev-parse", "--abbrev-ref", "HEAD");
const ARBOL = git("rev-parse", "HEAD^{tree}");
const ahora = new Date();
const sello = ahora.toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
const SAL = resolve(iSalida >= 0 ? args[iSalida + 1] : join(ROOT, ".respaldos", `${sello}-${CORTO}`));
mkdirSync(SAL, { recursive: true });
const gi = existsSync(join(ROOT, ".gitignore")) ? readFileSync(join(ROOT, ".gitignore"), "utf8") : "";
if (!gi.split(/\r?\n/).includes(".respaldos/")) fallar("añade «.respaldos/» a .gitignore antes de respaldar");
const TMP = mkdtempSync(join(tmpdir(), "nx-respaldo-"));

// Pruebas opcionales.
const PRUEBAS = join(TMP, "pruebas");
mkdirSync(PRUEBAS);
if (conPruebas) {
  const correr = (nombre, cmd, a) => {
    let out;
    try { out = sh(cmd, a, { stdio: ["ignore", "pipe", "pipe"] }); } catch (e) { out = `${e.stdout ?? ""}\n${e.stderr ?? ""}\nCÓDIGO DE SALIDA ${e.status}`; }
    writeFileSync(join(PRUEBAS, `${nombre}.txt`), out);
    const r = out.match(/^# (tests|pass|fail) \d+$/gm)?.join(" · ") ?? (out.includes("CÓDIGO DE SALIDA") ? "falló" : "0 errores");
    console.log(`Pruebas ${nombre}: ${r}`);
  };
  correr("originales", "npm", ["test"]);
  correr("laboratorio", "node", ["--test", "--experimental-strip-types", ...readdirSync(join(ROOT, "test/lab")).filter((f) => f.endsWith(".test.ts")).map((f) => `test/lab/${f}`)]);
  correr("tsc", "npx", ["tsc", "--noEmit"]);
}

// Ramas locales con trabajo no integrado en HEAD.
const ramas = git("for-each-ref", "--format=%(refname:short)", "refs/heads").split("\n").filter(Boolean)
  .filter((r) => Number(git("rev-list", "--count", `HEAD..${r}`)) > 0);

// 1. ZIP acumulado.
const NZ = "Nexusjutsu-Codigo-Completo-Actualizado";
const Z = join(TMP, NZ);
mkdirSync(join(Z, "estable"), { recursive: true });
sh("bash", ["-c", `git archive --format=tar HEAD | tar -x -C "${join(Z, "estable")}"`]);
for (const r of ramas) {
  const d = join(Z, "ramas-incompletas", r.replace(/[\/\\]/g, "-"));
  mkdirSync(join(d, "parches"), { recursive: true });
  const base = git("merge-base", "HEAD", r);
  git("format-patch", "-q", "--binary", "-o", join(d, "parches"), `${base}..${r}`);
  for (const f of git("diff", "--name-only", `${base}..${r}`).split("\n").filter(Boolean)) {
    try {
      const contenido = execFileSync("git", ["show", `${r}:${f}`], { cwd: ROOT, maxBuffer: 1 << 28 });
      mkdirSync(join(d, "archivos", f, ".."), { recursive: true });
      writeFileSync(join(d, "archivos", f), contenido);
    } catch { /* eliminado en la rama */ }
  }
  writeFileSync(join(d, "LEEME.txt"), `Rama ${r} (NO integrada en ${RAMA}).\nBase común: ${base}\nCommits:\n${git("log", "--oneline", `${base}..${r}`)}\n\narchivos/ = versiones completas en la punta de la rama; parches/ = git am sobre estable/.\n`);
}
const relevo = existsSync(join(ROOT, "docs/continuidad/RELEVO.md")) ? readFileSync(join(ROOT, "docs/continuidad/RELEVO.md"), "utf8") : "";
const relevoNube = existsSync(join(ROOT, "docs/lab/RELEVO_NUBE.md")) ? readFileSync(join(ROOT, "docs/lab/RELEVO_NUBE.md"), "utf8") : "";
const ultimaFicha = relevoNube.includes("## Registro de tareas") ? relevoNube.slice(relevoNube.lastIndexOf("\n### ")).trim() : "";
const estado = [
  `Respaldo creado: ${ahora.toISOString()}`,
  `Rama: ${RAMA}  commit: ${HEAD}`,
  `Árbol (git rev-parse HEAD^{tree}): ${ARBOL}`,
  `Commits en la rama: ${git("rev-list", "--count", "HEAD")} (desde ${BASE_LAB}: ${git("rev-list", "--count", `${BASE_LAB}..HEAD`)})`,
  `Ramas incompletas incluidas por separado: ${ramas.join(", ") || "ninguna"}`,
  "", "Últimos 20 commits:", git("log", "--oneline", "-20"),
].join("\n");
writeFileSync(join(Z, "ESTADO.txt"), estado + "\n");
writeFileSync(join(Z, "LEEME.txt"), [
  `${NZ} — código fuente completo de Nexusjutsu (${ahora.toISOString().slice(0, 10)})`,
  "",
  `estable/              Código completo del commit ${CORTO} (rama ${RAMA}), con docs, pruebas, skills (.claude/skills) y agentes (.claude/agents).`,
  "ramas-incompletas/    Trabajo NO integrado, separado (parches + archivos completos). Ver su LEEME.",
  "INDICE.md             Función de cada archivo (docs/continuidad/REGISTRO_ARCHIVOS.md).",
  "PENDIENTES.txt        Estado y siguiente paso exacto (relevo).",
  "ESTADO.txt            Commit, árbol y últimos commits para comprobar la restauración.",
  "RESTAURAR.md, INSTRUCCIONES_CLAUDE_CODEX.md   Restaurar e integrar en el PC.",
  "MANIFIESTO.sha256     sha256sum -c MANIFIESTO.sha256",
  "",
  "Este ZIP no lleva el historial git: está en Nexusjutsu-Respaldo-Completo.tar.gz (historial/nexusjutsu.bundle).",
  "Uso: cd estable && npm ci && npm test && node --test --experimental-strip-types test/lab/*.test.ts && npx tsc --noEmit",
  "Orden de lectura para una IA: estable/CLAUDE.md -> estable/docs/continuidad/RELEVO.md -> estable/MAPA_PROYECTO.md ->",
  "estable/docs/lab/RELEVO_NUBE.md -> estable/docs/lab/arquitectura/CONEXIONES.md.",
].join("\n") + "\n");
writeFileSync(join(Z, "PENDIENTES.txt"), [seccion(relevo, "## 1. Estado actual"), seccion(relevo, "## 2. Siguiente paso"), seccion(relevo, "## 3. Bloqueos"), "## Última ficha de tarea (docs/lab/RELEVO_NUBE.md)", ultimaFicha].join("\n\n") + "\n");
for (const [o, d] of [["docs/continuidad/REGISTRO_ARCHIVOS.md", "INDICE.md"], ["docs/lab/paquete/RESTAURAR.md", "RESTAURAR.md"], ["docs/lab/INSTRUCCIONES_CLAUDE_CODEX.md", "INSTRUCCIONES_CLAUDE_CODEX.md"]]) {
  if (existsSync(join(ROOT, o))) copyFileSync(join(ROOT, o), join(Z, d));
}
if (conPruebas) cpSync(PRUEBAS, join(Z, "pruebas"), { recursive: true });
const nZip = manifiesto(Z);
const ZIP = join(SAL, `${NZ}.zip`);
sh("bash", ["-c", `cd "${TMP}" && zip -qrX "${ZIP}" "${NZ}"`]);

// 2. Respaldo completo con historial (script existente del laboratorio).
sh("bash", [join(ROOT, "docs/lab/paquete/crear-respaldo-completo.sh"), SAL], { env: { ...process.env, RAMA, BASE: BASE_LAB, PRUEBAS_DIR: conPruebas ? PRUEBAS : "" }, stdio: ["ignore", "pipe", "inherit"] });
const TGZ = join(SAL, "Nexusjutsu-Respaldo-Completo.tar.gz");

// 3. Incremental desde el respaldo anterior.
const REG = join(ROOT, ".respaldos", "registro.jsonl");
const previos = existsSync(REG) ? readFileSync(REG, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((r) => r.verificado) : [];
let desde = previos.at(-1)?.commit;
try { if (desde) git("cat-file", "-e", `${desde}^{commit}`); } catch { desde = undefined; }
desde ??= git("rev-parse", "lab-65766f9-recuperado^{commit}");
let INC = null;
if (desde !== HEAD) {
  const NI = `Nexusjutsu-Incremental-${desde.slice(0, 7)}-${CORTO}`;
  const I = join(TMP, NI);
  mkdirSync(join(I, "parches"), { recursive: true });
  git("bundle", "create", join(I, "incremental.bundle"), `${desde}..${RAMA}`);
  git("format-patch", "-q", "--binary", "-o", join(I, "parches"), `${desde}..HEAD`);
  writeFileSync(join(I, "LEEME.txt"), `Paquete INCREMENTAL de Nexusjutsu: commits ${desde.slice(0, 7)}..${CORTO} de la rama ${RAMA}.\nRequiere tener ya el commit ${desde} (respaldo anterior).\nAplicar:  git fetch incremental.bundle ${RAMA}:${RAMA}   (o: git am parches/*.patch)\nCommits:\n${git("log", "--oneline", `${desde}..HEAD`)}\n`);
  manifiesto(I);
  INC = join(SAL, `${NI}.tar.gz`);
  sh("tar", ["-C", TMP, "-czf", INC, NI]);
}

// 4. Verificación de restauración en carpetas nuevas.
const V = mkdtempSync(join(tmpdir(), "nx-verifica-"));
const errores = [];
try {
  sh("unzip", ["-q", ZIP, "-d", join(V, "zip")]);
  const raizZip = join(V, "zip", NZ);
  sh("sha256sum", ["-c", "--quiet", "MANIFIESTO.sha256"], { cwd: raizZip });
  const est = join(raizZip, "estable");
  sh("git", ["init", "-q"], { cwd: est });
  sh("git", ["-c", "core.autocrlf=false", "add", "-A"], { cwd: est });
  const arbolZip = sh("git", ["write-tree"], { cwd: est }).trim();
  if (arbolZip !== ARBOL) errores.push(`el árbol de estable/ (${arbolZip}) no coincide con HEAD (${ARBOL})`);
} catch (e) { errores.push(`ZIP: ${e.message.split("\n")[0]}`); }
try {
  sh("tar", ["-xzf", TGZ, "-C", V]);
  const R = join(V, "Nexusjutsu-Respaldo-Completo");
  sh("sha256sum", ["-c", "--quiet", "MANIFIESTO.sha256"], { cwd: R });
  sh("git", ["clone", "-q", "-b", RAMA, join(R, "historial", "nexusjutsu.bundle"), join(V, "clon")]);
  const h = sh("git", ["rev-parse", "HEAD"], { cwd: join(V, "clon") }).trim();
  if (h !== HEAD) errores.push(`el clon del bundle está en ${h}, no en ${HEAD}`);
  for (const r of ramas) {
    const t = sh("git", ["rev-parse", `origin/${r}`], { cwd: join(V, "clon") }).trim();
    if (t !== git("rev-parse", r)) errores.push(`la rama ${r} del bundle no coincide`);
  }
} catch (e) { errores.push(`tar.gz: ${e.message.split("\n")[0]}`); }
if (INC) {
  try {
    sh("tar", ["-xzf", INC, "-C", V]);
    const dirInc = join(V, basename(INC, ".tar.gz"));
    sh("sha256sum", ["-c", "--quiet", "MANIFIESTO.sha256"], { cwd: dirInc });
    git("bundle", "verify", "-q", join(dirInc, "incremental.bundle"));
  } catch (e) { errores.push(`incremental: ${e.message.split("\n")[0]}`); }
}
rmSync(V, { recursive: true, force: true });
rmSync(TMP, { recursive: true, force: true });

const archivos = Object.fromEntries([ZIP, TGZ, INC].filter(Boolean).map((f) => [basename(f), sha(f)]));
for (const [n, h] of Object.entries(archivos)) writeFileSync(join(SAL, `${n}.sha256`), `${h}  ${n}\n`);
mkdirSync(join(ROOT, ".respaldos"), { recursive: true });
appendFileSync(REG, JSON.stringify({ fecha: ahora.toISOString(), commit: HEAD, rama: RAMA, arbol: ARBOL, carpeta: relative(ROOT, SAL), archivos, ramasIncompletas: ramas, pruebas: conPruebas, verificado: errores.length === 0, errores }) + "\n");

console.log(`\nRespaldo ${errores.length ? "CON ERRORES" : "verificado"} de ${CORTO} (${RAMA}) en ${SAL}`);
for (const [n, h] of Object.entries(archivos)) console.log(`  ${n}  sha256 ${h}`);
console.log(`  ZIP: ${nZip} archivos en el manifiesto · ramas incompletas: ${ramas.join(", ") || "ninguna"} · incremental desde ${desde.slice(0, 7)}`);
for (const e of errores) console.log(`  ERROR: ${e}`);
process.exit(errores.length ? 1 : 0);

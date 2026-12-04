#!/usr/bin/env node
// Verificación automática del sistema de continuidad de Nexusjutsu.
// Uso: node scripts/continuidad/verificar.mjs [--quiet] [--estricto]
//   --estricto convierte los avisos en errores (útil antes de un respaldo o al cerrar sesión).
// Sale con código 1 si hay errores. Reglas: docs/continuidad/REGLAS_DE_DOCUMENTACION.md
//
// Detecta: archivos nuevos sin registrar · rutas registradas o documentadas inexistentes · módulos sin conexiones
// documentadas · tareas «verificadas» sin evidencia · documentación desactualizada o con fecha que retrocede ·
// bitácoras modificadas · cambios sin guardar · trabajo pendiente en ramas o worktrees · respaldos incompletos.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const quiet = process.argv.includes("--quiet");
const estricto = process.argv.includes("--estricto");
const errors = [];
const warnings = [];

const exists = (p) => existsSync(join(ROOT, p));
const read = (p) => readFileSync(join(ROOT, p), "utf8");
function git(...args) {
  try {
    return execFileSync("git", args, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return null;
  }
}

const REGISTRO = "docs/continuidad/REGISTRO_ARCHIVOS.md";
const RELAY = "docs/continuidad/RELEVO.md";
const RELAY_NUBE = "docs/lab/RELEVO_NUBE.md";
const CONEXIONES = "docs/lab/arquitectura/CONEXIONES.md";
const MAPAS = ["MAPA_PROYECTO.md", "docs/lab/MAPA_TRABAJO_NUBE.md", "docs/continuidad/MAPA_DEL_PROYECTO.md", CONEXIONES];
const REQUIRED = [
  "CLAUDE.md", "AGENTS.md", "MAPA_PROYECTO.md", "RELEVO.md",
  "docs/continuidad/README.md", "docs/continuidad/REGLAS_DE_DOCUMENTACION.md",
  "docs/continuidad/PROTOCOLO_RECUPERACION_ZIP.md", "docs/continuidad/MAPA_DEL_PROYECTO.md", RELAY, REGISTRO,
  "docs/continuidad/provisionales/PLAN_MAESTRO.md", "docs/continuidad/provisionales/REGLAS_AGENTES.md",
  "docs/lab/MAPA_TRABAJO_NUBE.md", "docs/lab/PLAN_MAESTRO_NUBE.md", RELAY_NUBE, CONEXIONES,
  "docs/lab/INSTRUCCIONES_CLAUDE_CODEX.md", "docs/lab/REGLAS_LAB.md",
  ".claude/settings.json", ".claude/agents/Explore.md", ".claude/agents/Desarrollador.md",
  ".claude/skills/orquestar/SKILL.md", ".claude/skills/relevo/SKILL.md",
  "scripts/continuidad/inicio.mjs", "scripts/continuidad/comparar-zip.mjs",
  "scripts/continuidad/registro.mjs", "scripts/continuidad/respaldo.mjs",
];

// 1. Archivos obligatorios.
for (const p of REQUIRED) if (!exists(p)) errors.push(`Falta el archivo obligatorio ${p}`);

// 2. .gitignore no debe excluir la documentación de continuidad.
if (exists(".gitignore")) {
  const ignored = read(".gitignore").split(/\r?\n/).map((l) => l.trim());
  for (const name of ["CLAUDE.md", "AGENTS.md", "docs", "docs/continuidad", "docs/lab", ".claude", "scripts"]) {
    if (ignored.includes(name) || ignored.includes(`/${name}`) || ignored.includes(`${name}/`)) {
      errors.push(`.gitignore excluye ${name}: la continuidad no llegaría a git`);
    }
  }
}

// 3. Cabeceras fechadas, sin fechas futuras y sin retroceso respecto a HEAD (regla R1/R2).
const HEADER = /(?:Última actualización|Actualizado)\**:?\**\s*(\d{4}-\d{2}-\d{2})/;
const headerDate = (text) => text.split(/\r?\n/).slice(0, 15).join("\n").match(HEADER)?.[1] ?? null;
function listMd(dir, filter) {
  if (!exists(dir)) return [];
  return readdirSync(join(ROOT, dir), { recursive: true }).map((e) => `${dir}/${String(e).split("\\").join("/")}`).filter(filter);
}
const DOCS = [
  "CLAUDE.md", "AGENTS.md", "MAPA_PROYECTO.md", "RELEVO.md",
  ...listMd("docs/continuidad", (p) => p.endsWith(".md")),
  ...["MAPA_TRABAJO_NUBE.md", "PLAN_MAESTRO_NUBE.md", "RELEVO_NUBE.md", "REGLAS_LAB.md", "INSTRUCCIONES_CLAUDE_CODEX.md", "arquitectura/CONEXIONES.md"].map((p) => `docs/lab/${p}`),
  ...listMd(".claude/agents", (p) => p.endsWith(".md")),
  ...listMd(".claude/skills", (p) => p.endsWith("/SKILL.md")),
].filter(exists);
const tomorrow = new Date(Date.now() + 36 * 3600 * 1000).toISOString().slice(0, 10);
const fechas = new Map();
for (const p of DOCS) {
  const date = headerDate(read(p));
  if (!date) { errors.push(`${p}: falta la cabecera «Última actualización: AAAA-MM-DD» (regla R1)`); continue; }
  fechas.set(p, date);
  if (Number.isNaN(Date.parse(date))) errors.push(`${p}: fecha de cabecera inválida ${date}`);
  else if (date > tomorrow) errors.push(`${p}: fecha de cabecera futura ${date}`);
  const prev = git("show", `HEAD:${p}`);
  const prevDate = prev && headerDate(prev);
  if (prevDate && date < prevDate) errors.push(`${p}: la fecha retrocede (${prevDate} → ${date}); no se sobrescribe documentación reciente con antigua (regla R2)`);
}

// 4. Relevos: secciones y bitácoras que solo crecen (regla R3).
function soloCrece(path, marker) {
  if (!exists(path)) return;
  const now = read(path);
  const prev = git("show", `HEAD:${path}`);
  if (!prev || !prev.includes(marker) || !now.includes(marker)) return;
  const entries = (t) => t.slice(t.indexOf(marker)).split(/\n(?=### )/).slice(1).map((e) => e.trim());
  const actuales = new Set(entries(now));
  for (const e of entries(prev)) {
    if (!actuales.has(e)) errors.push(`${path}: una entrada existente de la bitácora se modificó o eliminó («${e.split("\n")[0]}»); solo se admite añadir (regla R3)`);
  }
}
const BITACORA = "## 5. Bitácora de relevos";
if (exists(RELAY)) {
  const relay = read(RELAY);
  for (const s of ["## 1. Estado actual", "## 2. Siguiente paso", "## 3. Bloqueos", "## 4. Decisiones pendientes", BITACORA]) {
    if (!relay.includes(s)) errors.push(`${RELAY}: falta la sección «${s}»`);
  }
  soloCrece(RELAY, BITACORA);
}
const FICHAS = "## Registro de tareas";
if (exists(RELAY_NUBE)) {
  if (!read(RELAY_NUBE).includes(FICHAS)) errors.push(`${RELAY_NUBE}: falta la sección «${FICHAS}» (fichas por tarea, regla R8)`);
  soloCrece(RELAY_NUBE, FICHAS);
}

// 5. Tareas marcadas como verificadas o terminadas sin evidencia (regla R4/R8).
for (const path of [RELAY, RELAY_NUBE].filter(exists)) {
  const text = read(path);
  for (const ficha of text.split(/\n(?=### )/).slice(1)) {
    const titulo = ficha.split("\n")[0];
    const estado = ficha.match(/\*\*Estado real:\*\*\s*(.+)/i)?.[1] ?? "";
    if (!/verificado realmente|terminad|completad/i.test(estado)) continue;
    const pruebas = ficha.match(/\*\*(?:Pruebas|Evidencia)[^*]*:\*\*\s*(.+)/i)?.[1] ?? "";
    if (!/\d|`/.test(pruebas)) errors.push(`${path}: «${titulo}» dice «${estado.trim()}» sin evidencia (comando o resultados numéricos en **Pruebas:**)`);
    if (!/\*\*Commit:\*\*\s*\S/.test(ficha)) warnings.push(`${path}: «${titulo}» no indica su commit`);
  }
}

// 6. Registro de archivos: todo archivo versionado registrado y con descripción; sin rutas inexistentes (regla R5).
const listed = git("ls-files", "--cached", "--others", "--exclude-standard");
const versionados = listed === null ? null : [...new Set(listed.split("\n").filter(Boolean))].filter(exists);
if (versionados === null) warnings.push("git no disponible: no se comprobó el registro de archivos");
else if (exists(REGISTRO)) {
  const filas = new Map();
  for (const l of read(REGISTRO).split(/\r?\n/)) {
    const m = l.match(/^\| `([^`]+)` \| (.*) \|$/);
    if (m) filas.set(m[1], m[2].trim());
  }
  const set = new Set(versionados);
  const sin = versionados.filter((p) => !filas.has(p));
  for (const p of sin.slice(0, 40)) errors.push(`Archivo sin registrar: \`${p}\` (node scripts/continuidad/registro.mjs --actualizar)`);
  if (sin.length > 40) errors.push(`… y ${sin.length - 40} archivos más sin registrar`);
  for (const [p, d] of filas) {
    if (!set.has(p)) errors.push(`${REGISTRO}: la ruta registrada \`${p}\` no existe`);
    else if (/PENDIENTE: describir/.test(d)) errors.push(`${REGISTRO}: \`${p}\` sin descripción real`);
  }
}

// 7. Rutas documentadas en los mapas que no existen.
const RUTA = /`((?:lib|app|components|test|docs|scripts|tools|electron|build|workflows|public|\.claude|\.github)\/[^`\s*{}<>]+?)`/g;
for (const mapa of MAPAS.filter(exists)) {
  const faltan = new Set();
  for (const m of read(mapa).matchAll(RUTA)) {
    const ruta = m[1].replace(/[:#].*$/, "").replace(/\/$/, "");
    if (!exists(ruta) && git("check-ignore", "-q", "--no-index", ruta) === null) faltan.add(ruta);
  }
  for (const r of faltan) warnings.push(`${mapa}: ruta documentada inexistente \`${r}\` (¿renombrada, eliminada o solo en el PC?)`);
}

// 8. Módulos sin conexiones documentadas: cada carpeta de lib/lab/ y lib/lab/app/ debe aparecer en CONEXIONES.md.
if (exists(CONEXIONES) && exists("lib/lab")) {
  const conex = read(CONEXIONES);
  const dirs = (d) => readdirSync(join(ROOT, d)).filter((n) => statSync(join(ROOT, d, n)).isDirectory()).map((n) => `${d}/${n}`);
  for (const mod of [...dirs("lib/lab"), ...(exists("lib/lab/app") ? dirs("lib/lab/app") : [])]) {
    const corto = mod.replace(/^lib\/lab\//, "");
    if (!conex.includes(`${mod}/`) && !conex.includes(`${mod}\``) && !conex.includes(`\`${corto}/`) && !conex.includes(`${corto}/*`)) {
      errors.push(`${CONEXIONES}: el módulo \`${mod}/\` no tiene conexiones documentadas`);
    }
  }
}

// 9. Documentación desactualizada: commits de código posteriores a la última actualización de relevo/mapa.
const CODIGO = ["app/", "components/", "lib/", "test/", "workflows/", "scripts/", "electron/", "build/", "tools/", ".claude/", "package.json"];
for (const doc of [RELAY_NUBE, "MAPA_PROYECTO.md", "docs/lab/MAPA_TRABAJO_NUBE.md"].filter(exists)) {
  const ultimo = git("log", "-1", "--format=%H", "--", doc)?.trim();
  if (!ultimo) continue;
  const despues = git("log", "--format=%h %s", `${ultimo}..HEAD`, "--", ...CODIGO)?.trim();
  if (despues) warnings.push(`${doc} desactualizado: ${despues.split("\n").length} commit(s) de código posteriores (${despues.split("\n")[0]} …)`);
}

// 10. Cambios sin guardar, ramas y worktrees con trabajo sin integrar.
const dirty = git("status", "--porcelain")?.trim();
if (dirty) warnings.push(`Cambios sin commit (${dirty.split("\n").length} archivos): relevo, commit y respaldo antes de terminar`);
const worktrees = (git("worktree", "list", "--porcelain") ?? "").split("\n").filter((l) => l.startsWith("worktree ")).slice(1);
for (const w of worktrees) warnings.push(`Worktree activo sin integrar: ${w.slice(9)} (integrar en la rama de sesión y eliminarlo)`);
const ramas = (git("for-each-ref", "--format=%(refname:short)", "refs/heads") ?? "").split("\n").filter(Boolean);
for (const r of ramas) {
  const n = Number(git("rev-list", "--count", `HEAD..${r}`)?.trim() || 0);
  if (n > 0) warnings.push(`Rama local «${r}» con ${n} commit(s) no integrados en HEAD`);
}

// 11. Respaldos: el último respaldo descargable debe corresponder a HEAD.
const REG_RESP = ".respaldos/registro.jsonl";
if (!exists(REG_RESP)) warnings.push("Sin respaldo descargable en esta copia (node scripts/continuidad/respaldo.mjs)");
else {
  const lineas = read(REG_RESP).trim().split("\n").filter(Boolean);
  const ultimo = lineas.length ? JSON.parse(lineas.at(-1)) : null;
  const head = git("rev-parse", "HEAD")?.trim();
  if (!ultimo || !ultimo.verificado) warnings.push("El último respaldo no superó la verificación de restauración");
  else if (ultimo.commit !== head) {
    const n = git("rev-list", "--count", `${ultimo.commit}..HEAD`)?.trim();
    warnings.push(`Respaldo incompleto: el último respaldo es de ${ultimo.commit.slice(0, 7)} y HEAD va ${n ?? "?"} commit(s) por delante`);
  }
}

if (estricto) { errors.push(...warnings.map((w) => `(estricto) ${w}`)); warnings.length = 0; }
if (!quiet || errors.length) {
  for (const e of errors) console.log(`ERROR  ${e}`);
  for (const w of warnings) console.log(`AVISO  ${w}`);
  console.log(errors.length ? `\nContinuidad: ${errors.length} error(es)` : `Continuidad: OK (${warnings.length} aviso(s))`);
}
process.exit(errors.length ? 1 : 0);

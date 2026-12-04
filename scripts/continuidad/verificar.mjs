#!/usr/bin/env node
// Verificación del sistema de continuidad de Nexusjutsu.
// Uso: node scripts/continuidad/verificar.mjs [--quiet]
// Sale con código 1 si hay errores; los avisos no bloquean.
// Reglas: docs/continuidad/REGLAS_DE_DOCUMENTACION.md

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const quiet = process.argv.includes("--quiet");
const errors = [];
const warnings = [];

const read = (path) => readFileSync(join(ROOT, path), "utf8");
function git(...args) {
  try {
    return execFileSync("git", args, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return null;
  }
}

const MAP = "docs/continuidad/MAPA_DEL_PROYECTO.md";
const RELAY = "docs/continuidad/RELEVO.md";
const REQUIRED = [
  "CLAUDE.md",
  "AGENTS.md",
  "docs/continuidad/README.md",
  "docs/continuidad/REGLAS_DE_DOCUMENTACION.md",
  "docs/continuidad/PROTOCOLO_RECUPERACION_ZIP.md",
  MAP,
  RELAY,
  ".claude/settings.json",
  ".claude/agents/Explore.md",
  ".claude/agents/Desarrollador.md",
  ".claude/skills/orquestar/SKILL.md",
  ".claude/skills/relevo/SKILL.md",
  "scripts/continuidad/inicio.mjs",
  "scripts/continuidad/comparar-zip.mjs",
];

// 1. Archivos obligatorios.
for (const path of REQUIRED) if (!existsSync(join(ROOT, path))) errors.push(`Falta el archivo obligatorio ${path}`);

// 2. .gitignore no debe excluir la documentación de continuidad.
if (existsSync(join(ROOT, ".gitignore"))) {
  const ignored = read(".gitignore").split(/\r?\n/).map((line) => line.trim());
  for (const name of ["CLAUDE.md", "AGENTS.md", "docs", "docs/continuidad", ".claude", "scripts"]) {
    if (ignored.includes(name) || ignored.includes(`/${name}`) || ignored.includes(`${name}/`)) {
      errors.push(`.gitignore excluye ${name}: la continuidad no llegaría a git`);
    }
  }
}

// 3. Cabeceras fechadas y no retroceso de fechas respecto a HEAD.
const HEADER = /Última actualización:\s*(\d{4}-\d{2}-\d{2})/;
function headerDate(text) {
  const match = text.split(/\r?\n/).slice(0, 15).join("\n").match(HEADER);
  return match ? match[1] : null;
}
function docFiles() {
  const files = ["CLAUDE.md", "AGENTS.md"];
  const add = (dir, filter) => {
    if (!existsSync(join(ROOT, dir))) return;
    for (const entry of readdirSync(join(ROOT, dir), { recursive: true })) {
      const path = join(dir, String(entry)).split("\\").join("/");
      if (filter(path)) files.push(path);
    }
  };
  add("docs/continuidad", (p) => p.endsWith(".md"));
  add(".claude/agents", (p) => p.endsWith(".md"));
  add(".claude/skills", (p) => p.endsWith("/SKILL.md"));
  return files.filter((path) => existsSync(join(ROOT, path)));
}
const tomorrow = new Date(Date.now() + 36 * 3600 * 1000).toISOString().slice(0, 10);
for (const path of docFiles()) {
  const date = headerDate(read(path));
  if (!date) {
    errors.push(`${path}: falta la cabecera «Última actualización: AAAA-MM-DD» (regla R1)`);
    continue;
  }
  if (Number.isNaN(Date.parse(date))) errors.push(`${path}: fecha de cabecera inválida ${date}`);
  else if (date > tomorrow) errors.push(`${path}: fecha de cabecera futura ${date}`);
  const previous = git("show", `HEAD:${path}`);
  const previousDate = previous && headerDate(previous);
  if (previousDate && date < previousDate) {
    errors.push(`${path}: la fecha retrocede (${previousDate} → ${date}); no se sobrescribe documentación reciente con antigua (regla R2)`);
  }
}

// 4. Relevo: secciones obligatorias y bitácora que solo crece.
const BITACORA = "## 5. Bitácora de relevos";
if (existsSync(join(ROOT, RELAY))) {
  const relay = read(RELAY);
  for (const section of ["## 1. Estado actual", "## 2. Siguiente paso", "## 3. Bloqueos", "## 4. Decisiones pendientes", BITACORA]) {
    if (!relay.includes(section)) errors.push(`${RELAY}: falta la sección «${section}»`);
  }
  const previous = git("show", `HEAD:${RELAY}`);
  if (previous && previous.includes(BITACORA) && relay.includes(BITACORA)) {
    const before = previous.slice(previous.indexOf(BITACORA)).trimEnd();
    const now = relay.slice(relay.indexOf(BITACORA)).trimEnd();
    const entries = (text) => text.split(/\n(?=### )/).slice(1).map((entry) => entry.trim());
    const nowEntries = new Set(entries(now));
    for (const entry of entries(before)) {
      if (!nowEntries.has(entry)) {
        errors.push(`${RELAY}: una entrada existente de la bitácora se modificó o eliminó («${entry.split("\n")[0]}»); la bitácora solo admite añadir (regla R3)`);
      }
    }
  }
}

// 5. Cobertura del mapa: todo archivo de código/pruebas/workflows/scripts/.claude debe figurar.
const COVERED = ["app/", "components/", "lib/", "test/", "workflows/", "scripts/", ".claude/"];
if (existsSync(join(ROOT, MAP))) {
  const map = read(MAP);
  const listed = git("ls-files", "--cached", "--others", "--exclude-standard");
  if (listed === null) warnings.push("git no disponible: no se comprobó la cobertura del mapa");
  else {
    const missing = [...new Set(listed.split("\n").filter(Boolean))]
      .filter((path) => COVERED.some((prefix) => path.startsWith(prefix)))
      .filter((path) => existsSync(join(ROOT, path)))
      .filter((path) => !map.includes(`\`${path}\``));
    for (const path of missing) errors.push(`${MAP}: no menciona \`${path}\` (regla R5)`);
  }
}

// 6. Aviso: commits de código posteriores al último relevo.
const lastRelay = git("log", "-1", "--format=%H", "--", RELAY)?.trim();
if (lastRelay) {
  const after = git("log", "--format=%h %s", `${lastRelay}..HEAD`, "--", ...COVERED, "package.json")?.trim();
  if (after) warnings.push(`Hay commits de código posteriores al último relevo; actualiza ${RELAY}:\n    ${after.split("\n").join("\n    ")}`);
}
const dirty = git("status", "--porcelain")?.trim();
if (dirty) warnings.push("Hay cambios sin commit: recuerda el relevo, commit y push antes de terminar");

// Salida.
const rel = relative(process.cwd(), ROOT) || ".";
if (!quiet || errors.length) {
  for (const error of errors) console.log(`ERROR  ${error}`);
  for (const warning of warnings) console.log(`AVISO  ${warning}`);
  console.log(errors.length ? `\nContinuidad: ${errors.length} error(es) en ${rel}` : `Continuidad: OK (${warnings.length} aviso(s))`);
}
process.exit(errors.length ? 1 : 0);

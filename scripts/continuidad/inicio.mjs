#!/usr/bin/env node
// Resumen de arranque de sesión (lo invoca el hook SessionStart de .claude/settings.json).
// Nunca falla: siempre sale con código 0 para no bloquear la sesión.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const RELAY = join(ROOT, "docs/continuidad/RELEVO.md");

function run(command, args) {
  try {
    return execFileSync(command, args, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  } catch (error) {
    return String(error.stdout || "").trim();
  }
}

function section(text, heading) {
  const start = text.indexOf(heading);
  if (start < 0) return "";
  const rest = text.slice(start);
  const next = rest.slice(heading.length).search(/\n## /);
  return (next < 0 ? rest : rest.slice(0, heading.length + next)).trim();
}

try {
  const out = ["=== NEXUSJUTSU · RELEVO PERMANENTE ==="];
  out.push("Lee antes de actuar: CLAUDE.md → docs/continuidad/RELEVO.md → docs/continuidad/MAPA_DEL_PROYECTO.md");
  if (existsSync(RELAY)) {
    const relay = readFileSync(RELAY, "utf8");
    out.push("", section(relay, "## 1. Estado actual"), "", section(relay, "## 2. Siguiente paso"));
  } else {
    out.push("", "¡FALTA docs/continuidad/RELEVO.md! Recupéralo de git antes de seguir.");
  }
  out.push("", `Rama: ${run("git", ["branch", "--show-current"])}`);
  out.push(`Últimos commits:\n${run("git", ["log", "--oneline", "-5"])}`);
  out.push("", run(process.execPath, [join(ROOT, "scripts/continuidad/verificar.mjs")]));
  out.push("Al terminar: skill «relevo» (actualizar RELEVO.md, verificar, commit y push).");
  console.log(out.join("\n"));
} catch (error) {
  console.log(`Relevo: no se pudo generar el resumen (${error.message}). Lee docs/continuidad/RELEVO.md.`);
}
process.exit(0);

#!/usr/bin/env node
// Inventario de diferencias entre este repositorio y un proyecto extraído de un ZIP.
// SOLO LECTURA: no copia, no modifica ni ejecuta nada del ZIP.
// Uso: node scripts/continuidad/comparar-zip.mjs <directorio-extraído> > inventario.md
// Ver docs/continuidad/PROTOCOLO_RECUPERACION_ZIP.md (Fase 1).

import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const target = process.argv[2];
if (!target || !existsSync(target) || !lstatSync(target).isDirectory()) {
  console.error("Uso: node scripts/continuidad/comparar-zip.mjs <directorio-extraído>");
  process.exit(2);
}
const ZIP = resolve(target);
const SKIP = new Set([".git", "node_modules", ".next", ".venv-proxy"]);
const HEADER = /Última actualización:\s*(\d{4}-\d{2}-\d{2})/;

function walk(base) {
  const files = new Map();
  const links = [];
  const visit = (dir, prefix) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (SKIP.has(entry.name)) continue;
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      const full = join(dir, entry.name);
      if (entry.isSymbolicLink()) links.push(rel);
      else if (entry.isDirectory()) visit(full, rel);
      else if (entry.isFile()) files.set(rel, full);
    }
  };
  visit(base, "");
  return { files, links };
}

const hash = (path) => createHash("sha256").update(readFileSync(path)).digest("hex");
function docDate(path) {
  if (!/\.(md|mdx|txt)$/i.test(path)) return "";
  const match = readFileSync(path, "utf8").split(/\r?\n/).slice(0, 15).join("\n").match(HEADER);
  return match ? match[1] : "sin cabecera";
}

const repo = walk(ROOT);
const zip = walk(ZIP);
const rows = { "solo-zip": [], "solo-repo": [], difiere: [], idéntico: [] };
for (const [rel, full] of zip.files) {
  const mine = repo.files.get(rel);
  if (!mine) rows["solo-zip"].push([rel, docDate(full), ""]);
  else if (hash(mine) === hash(full)) rows["idéntico"].push([rel, "", ""]);
  else rows.difiere.push([rel, docDate(full), docDate(mine)]);
}
for (const [rel, full] of repo.files) if (!zip.files.has(rel)) rows["solo-repo"].push([rel, "", docDate(full)]);

const out = [`# Inventario repo ↔ ZIP`, "", `- Repo: \`${ROOT}\``, `- ZIP: \`${ZIP}\``, `- ¿ZIP con .git?: ${existsSync(join(ZIP, ".git")) ? "sí" : "no"}`, ""];
out.push("| Clase | Archivos |", "| --- | --- |");
for (const [kind, list] of Object.entries(rows)) out.push(`| ${kind} | ${list.length} |`);
if (zip.links.length) out.push("", `**Atención:** enlaces simbólicos en el ZIP (no seguir): ${zip.links.map((l) => `\`${l}\``).join(", ")}`);
for (const [kind, list] of Object.entries(rows)) {
  if (kind === "idéntico" || !list.length) continue;
  out.push("", `## ${kind} (${list.length})`, "", "| Archivo | Fecha doc ZIP | Fecha doc repo | Más reciente |", "| --- | --- | --- | --- |");
  for (const [rel, zipDate, repoDate] of list.sort((a, b) => a[0].localeCompare(b[0]))) {
    let newest = "";
    if (/^\d/.test(zipDate) && /^\d/.test(repoDate)) newest = zipDate > repoDate ? "ZIP" : zipDate < repoDate ? "repo" : "empate";
    out.push(`| \`${rel}\` | ${zipDate} | ${repoDate} | ${newest} |`);
  }
}
console.log(out.join("\n"));

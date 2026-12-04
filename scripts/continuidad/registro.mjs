#!/usr/bin/env node
// Registro de archivos de Nexusjutsu: docs/continuidad/REGISTRO_ARCHIVOS.md (una fila por archivo versionado,
// con su función). verificar.mjs exige que todo archivo versionado esté registrado con descripción real.
//
// Uso:
//   node scripts/continuidad/registro.mjs --pendientes        lista archivos sin registrar y filas de rutas que ya no existen
//   node scripts/continuidad/registro.mjs --actualizar        añade los archivos sin registrar (descripción tomada del
//                                                             comentario de cabecera; si no hay, «PENDIENTE: describir»,
//                                                             que verificar.mjs marca como error hasta que se describa)
//   node scripts/continuidad/registro.mjs --desde-indice <INDICE.txt>   crea el registro a partir del INDICE de un ZIP
// Nunca borra filas: las de archivos eliminados se informan para que se retiren a mano con su motivo en el relevo.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve, extname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(new URL("../..", import.meta.url)));
export const REGISTRO = "docs/continuidad/REGISTRO_ARCHIVOS.md";
const PENDIENTE = "PENDIENTE: describir";

export function archivosVersionados(root = ROOT) {
  const out = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], { cwd: root, encoding: "utf8" });
  return [...new Set(out.split("\n").filter(Boolean))].filter((p) => existsSync(join(root, p))).sort();
}

export function leerRegistro(texto) {
  const filas = new Map();
  for (const linea of texto.split(/\r?\n/)) {
    const m = linea.match(/^\| `([^`]+)` \| (.*) \|$/);
    if (m) filas.set(m[1], m[2].trim());
  }
  return filas;
}

const limpiar = (s) => s.replace(/\|/g, "/").replace(/\s+/g, " ").trim().slice(0, 220);

function descripcionDeCabecera(ruta) {
  const ext = extname(ruta).toLowerCase();
  if ([".png", ".jpg", ".jpeg", ".webp", ".gif", ".ico", ".icns", ".mp4", ".webm", ".woff", ".woff2", ".ttf"].includes(ext)) {
    return `Recurso binario (${ext.slice(1)})`;
  }
  let texto;
  try { texto = readFileSync(join(ROOT, ruta), "utf8").slice(0, 4000); } catch { return PENDIENTE; }
  if (ext === ".json") return "Datos/configuración JSON";
  const lineas = texto.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (const l of lineas.slice(0, 12)) {
    const c = l.match(/^(?:\/\/+|#(?!!)|\/\*+|\*|<!--|::|REM\s)\s*(.+?)(?:\s*(?:\*\/|-->))?$/i);
    if (c && c[1].length > 8 && !/^(eslint|@ts-|prettier|!|-\*-)/.test(c[1])) return limpiar(c[1]);
    const h = l.match(/^#{1,3}\s+(.+)/);
    if (h && ext === ".md") return limpiar(h[1]);
  }
  return PENDIENTE;
}

function escribir(filas) {
  const cuerpo = [...filas.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([r, d]) => `| \`${r}\` | ${d} |`);
  const cab = [
    "# Registro de archivos",
    "",
    `> Última actualización: ${new Date().toISOString().slice(0, 10)} · Sesión: registro.mjs · Tipo: vivo`,
    "",
    "Una fila por archivo versionado y su función. Lo exige `scripts/continuidad/verificar.mjs` (regla R5).",
    "Origen inicial: `INDICE.txt` del ZIP del laboratorio (65766f9). Añadir filas con",
    "`node scripts/continuidad/registro.mjs --actualizar` y sustituir cualquier «PENDIENTE: describir».",
    "Las rutas se agrupan por carpeta en el mapa: `MAPA_PROYECTO.md` y `docs/lab/MAPA_TRABAJO_NUBE.md`.",
    "",
    "| Archivo | Función |",
    "| --- | --- |",
  ];
  writeFileSync(join(ROOT, REGISTRO), [...cab, ...cuerpo, ""].join("\n"));
}

function desdeIndice(indice) {
  const filas = new Map();
  let dir = null;
  for (const linea of readFileSync(indice, "utf8").split(/\r?\n/)) {
    const s = linea.match(/^\[(.+)\]$/);
    if (s) { dir = s[1] === "." ? null : s[1].startsWith("estable") ? s[1].replace(/^estable\/?/, "") : null; if (s[1] === "estable") dir = ""; continue; }
    const f = linea.match(/^ {2}(\S.*?) — (.*)$/);
    if (f && dir !== null) filas.set(dir ? `${dir}/${f[1]}` : f[1], limpiar(f[2]) || PENDIENTE);
  }
  return filas;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const modo = process.argv[2];
  const existentes = existsSync(join(ROOT, REGISTRO)) ? leerRegistro(readFileSync(join(ROOT, REGISTRO), "utf8")) : new Map();
  const versionados = archivosVersionados();
  if (modo === "--desde-indice") {
    const desdeZip = desdeIndice(process.argv[3]);
    const filas = new Map(existentes);
    for (const ruta of versionados) if (!filas.has(ruta)) filas.set(ruta, desdeZip.get(ruta) ?? descripcionDeCabecera(ruta));
    escribir(filas);
    console.log(`Registro creado: ${filas.size} filas (${[...filas.values()].filter((d) => d === PENDIENTE).length} pendientes de describir)`);
  } else if (modo === "--actualizar") {
    const filas = new Map(existentes);
    let n = 0;
    for (const ruta of versionados) if (!filas.has(ruta)) { filas.set(ruta, descripcionDeCabecera(ruta)); n++; }
    escribir(filas);
    console.log(`Añadidas ${n} filas. Pendientes de describir: ${[...filas.values()].filter((d) => d === PENDIENTE).length}`);
  } else {
    const set = new Set(versionados);
    for (const ruta of versionados) if (!existentes.has(ruta)) console.log(`SIN REGISTRAR  ${ruta}`);
    for (const ruta of existentes.keys()) if (!set.has(ruta)) console.log(`NO EXISTE      ${ruta}`);
  }
}

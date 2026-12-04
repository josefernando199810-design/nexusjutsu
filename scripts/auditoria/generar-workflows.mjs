#!/usr/bin/env node
// Genera los workflows `<id>.api.json` de la auditoría de modelos (imagen por arquitectura + plantillas GENJUTSU) en una carpeta.
// Uso:  node --experimental-strip-types --no-warnings scripts/auditoria/generar-workflows.mjs [--salida <carpeta>] [--escribir-casos]
//   --salida          carpeta de destino (por defecto <salida de auditoría>/workflows); luego: modelos.mjs probar --carpeta-workflows <carpeta>
//   --escribir-casos  (mantenimiento) regenera los JSON de lib/lab/auditoria-modelos/casos/ de las arquitecturas; los commitea quien lo ejecute.
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { carpetaCasosPorDefecto } from "../../lib/lab/auditoria-modelos/casos.ts";
import { salidaPorDefecto } from "../../lib/lab/auditoria-modelos/configuracion.ts";
import { casosGenerados, escribirWorkflows } from "../../lib/lab/auditoria-modelos/generar-casos.ts";

const a = process.argv.slice(2);
const val = (k) => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : undefined; };
if (a.includes("--escribir-casos")) {
  const dir = carpetaCasosPorDefecto();
  await mkdir(dir, { recursive: true });
  for (const c of casosGenerados()) { await writeFile(join(dir, `${c.id}.json`), `${JSON.stringify(c, null, 2)}\n`); console.log(`caso: ${c.id}.json`); }
}
const carpeta = resolve(val("--salida") ?? join(salidaPorDefecto(), "workflows"));
const r = await escribirWorkflows(carpeta);
console.log(`Workflows en ${carpeta}: ${r.escritos.length} generados (${r.escritos.join(", ")}) · ${r.noAplicables.length} no aplicables (ver no-aplicables.json).`);

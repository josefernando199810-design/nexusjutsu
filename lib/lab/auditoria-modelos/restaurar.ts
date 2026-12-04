// RESTAURACIÓN desde un manifiesto: devuelve cada archivo a su ruta original con rename (misma unidad), sin sobrescribir nada (si la
// ruta original está ocupada → «conflicto») y comprobando el SHA-256 contra el manifiesto. Genera además scripts AUTÓNOMOS (Node y
// PowerShell) para restaurar sin este módulo. En movimientos de consolidación se devuelve el original; la copia de D: se deja (nunca
// se borra) y se informa.
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { dirname } from "node:path";
import { leerJson } from "./fsutil.ts";
import { guardarManifiesto, ioMoverReal, reconciliarManifiesto, type IoMover, type Manifiesto } from "./manifiesto.ts";

export const sha256Ruta = (ruta: string): Promise<string> => new Promise((ok, no) => {
  const h = createHash("sha256"); const s = createReadStream(ruta, { highWaterMark: 4 << 20 });
  s.on("data", (b) => h.update(b)); s.on("error", no); s.on("end", () => ok(h.digest("hex")));
});

export type ResultadoRestauracion = { restaurados: string[]; conflictos: { id: string; motivo: string }[]; fallos: { id: string; motivo: string }[]; omitidos: string[]; avisos: string[] };

export async function restaurar(rutaManifiesto: string, o: { ids?: string[]; verificarHash?: boolean; io?: IoMover; sha?: (ruta: string) => Promise<string> } = {}): Promise<ResultadoRestauracion> {
  const m = await leerJson<Manifiesto | null>(rutaManifiesto, null);
  if (!m || m.version !== 1 || !Array.isArray(m.movimientos)) throw new Error("Manifiesto no válido o ilegible.");
  const io = o.io ?? ioMoverReal; const sha = o.sha ?? sha256Ruta;
  const res: ResultadoRestauracion = { restaurados: [], conflictos: [], fallos: [], omitidos: [], avisos: [] };
  // Un corte entre el rename y el guardado del manifiesto deja «pendiente»/«moviendo» con el archivo ya movido: se reconcilia con el disco.
  for (const c of await reconciliarManifiesto(m, io)) res.avisos.push(`${c.id}: reconciliado con el disco (${c.de} → ${c.a}).`);
  for (const x of m.movimientos) {
    if (o.ids && !o.ids.includes(x.id)) continue;
    if (x.estado !== "movido") { res.omitidos.push(x.id); continue; }
    if (!(await io.stat(x.rutaNueva))) { x.error = "El archivo ya no está en NO_UTIL."; res.fallos.push({ id: x.id, motivo: x.error }); continue; }
    if (await io.existe(x.rutaOriginal)) { x.estado = "conflicto"; x.error = "La ruta original está ocupada: no se sobrescribe."; res.conflictos.push({ id: x.id, motivo: x.error }); continue; }
    try {
      await io.mkdirp(dirname(x.rutaOriginal));
      await io.rename(x.rutaNueva, x.rutaOriginal);
      if (o.verificarHash !== false && x.sha256) {
        const h = await sha(x.rutaOriginal);
        if (h !== x.sha256) { x.error = `SHA-256 distinto tras restaurar (esperado ${x.sha256.slice(0, 12)}…, real ${h.slice(0, 12)}…).`; res.fallos.push({ id: x.id, motivo: x.error }); x.estado = "restaurado-hash-distinto"; continue; }
      }
      x.estado = "restaurado"; x.error = null; res.restaurados.push(x.id);
      if (x.tipo === "consolidacion" && x.copiaEn) res.avisos.push(`${x.id}: el original volvió a su sitio; la copia verificada sigue en ${x.copiaEn} (no se borra: decide tú).`);
    } catch (e) { x.error = (e as Error).message; res.fallos.push({ id: x.id, motivo: x.error }); }
    await guardarManifiesto(rutaManifiesto, m);
  }
  await guardarManifiesto(rutaManifiesto, m);
  return res;
}

export const SCRIPT_NODE = `#!/usr/bin/env node
// Restauración AUTÓNOMA generada por Nexusjutsu (no necesita el repositorio). Uso: node restaurar.mjs <manifiesto.json> [--id <id>]... [--sin-hash]
// Devuelve cada archivo a su ruta original con rename (misma unidad). No sobrescribe nada y nunca borra.
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { existsSync, linkSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
const a = process.argv.slice(2);
const rutaM = a.find((x) => !x.startsWith("--"));
if (!rutaM) { console.error("Uso: node restaurar.mjs <manifiesto.json> [--id <id>] [--sin-hash]"); process.exit(2); }
const ids = a.flatMap((x, i) => (x === "--id" ? [a[i + 1]] : []));
const sinHash = a.includes("--sin-hash");
const m = JSON.parse(readFileSync(rutaM, "utf8"));
const sha = (r) => new Promise((ok, no) => { const h = createHash("sha256"); const s = createReadStream(r); s.on("data", (b) => h.update(b)); s.on("error", no); s.on("end", () => ok(h.digest("hex"))); });
let ok = 0, mal = 0;
// Reconciliación: un corte entre el rename y el guardado del manifiesto deja «pendiente»/«moviendo» con el archivo ya movido.
for (const x of m.movimientos) {
  if (x.estado !== "pendiente" && x.estado !== "moviendo") continue;
  const n = existsSync(x.rutaNueva), o = existsSync(x.rutaOriginal);
  if (n && !o) { x.estado = "movido"; console.log("Reconciliado (ya estaba movido): " + x.rutaOriginal); }
  else if (o && !n) x.estado = "pendiente";
}
// Mover sin sobrescribir: enlace atómico + unlink (falla si el destino existe); sin soporte de enlaces, renombrado.
const mover = (de, a) => {
  try { linkSync(de, a); } catch (e) { if (["EPERM", "ENOTSUP", "EOPNOTSUPP", "ENOSYS"].includes(e.code)) { renameSync(de, a); return; } throw e; }
  const s1 = statSync(de), s2 = statSync(a);
  if (s1.ino !== s2.ino || s1.size !== s2.size) { unlinkSync(a); throw new Error("El enlace no coincide con el origen"); }
  unlinkSync(de);
};
for (const x of m.movimientos) {
  if (ids.length && !ids.includes(x.id)) continue;
  if (x.estado !== "movido") continue;
  if (!existsSync(x.rutaNueva)) { console.error("NO ESTÁ: " + x.rutaNueva); mal++; continue; }
  if (existsSync(x.rutaOriginal)) { console.error("CONFLICTO (ruta original ocupada): " + x.rutaOriginal); x.estado = "conflicto"; mal++; continue; }
  mkdirSync(dirname(x.rutaOriginal), { recursive: true });
  try { mover(x.rutaNueva, x.rutaOriginal); } catch (e) { console.error("NO SE PUDO MOVER (" + (e.code || e.message) + "): " + x.rutaOriginal); mal++; continue; }
  if (!sinHash && x.sha256 && (await sha(x.rutaOriginal)) !== x.sha256) { console.error("SHA-256 DISTINTO: " + x.rutaOriginal); mal++; x.estado = "restaurado-hash-distinto"; writeFileSync(rutaM, JSON.stringify(m, null, 2)); continue; }
  x.estado = "restaurado"; ok++;
  console.log("Restaurado: " + x.rutaOriginal);
  writeFileSync(rutaM, JSON.stringify(m, null, 2));
}
writeFileSync(rutaM, JSON.stringify(m, null, 2));
console.log("Restaurados: " + ok + " · problemas: " + mal);
process.exit(mal ? 1 : 0);
`;

export const SCRIPT_POWERSHELL = `# Restauración AUTÓNOMA generada por Nexusjutsu. Uso: .\\restaurar.ps1 -Manifiesto <manifiesto.json> [-SinHash]
# Devuelve cada archivo a su ruta original con Move-Item (misma unidad: es un renombrado). No sobrescribe nada y nunca borra.
param([Parameter(Mandatory=$true)][string]$Manifiesto, [switch]$SinHash)
$ErrorActionPreference = 'Stop'
$m = Get-Content -LiteralPath $Manifiesto -Raw -Encoding UTF8 | ConvertFrom-Json
$ok = 0; $mal = 0
# Reconciliación: un corte entre el renombrado y el guardado del manifiesto deja 'pendiente'/'moviendo' con el archivo ya movido.
foreach ($x in $m.movimientos) {
  if ($x.estado -eq 'pendiente' -or $x.estado -eq 'moviendo') {
    $n = Test-Path -LiteralPath $x.rutaNueva; $o = Test-Path -LiteralPath $x.rutaOriginal
    if ($n -and -not $o) { $x.estado = 'movido'; Write-Host ("Reconciliado (ya estaba movido): " + $x.rutaOriginal) }
    elseif ($o -and -not $n) { $x.estado = 'pendiente' }
  }
}
foreach ($x in $m.movimientos) {
  if ($x.estado -ne 'movido') { continue }
  if (-not (Test-Path -LiteralPath $x.rutaNueva)) { Write-Warning ("NO ESTÁ: " + $x.rutaNueva); $mal++; continue }
  if (Test-Path -LiteralPath $x.rutaOriginal) { Write-Warning ("CONFLICTO (ruta original ocupada): " + $x.rutaOriginal); $x.estado = 'conflicto'; $mal++; continue }
  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $x.rutaOriginal) | Out-Null
  Move-Item -LiteralPath $x.rutaNueva -Destination $x.rutaOriginal
  if (-not $SinHash -and $x.sha256) {
    $h = (Get-FileHash -LiteralPath $x.rutaOriginal -Algorithm SHA256).Hash.ToLower()
    if ($h -ne $x.sha256) { Write-Warning ("SHA-256 DISTINTO: " + $x.rutaOriginal); $mal++; $x.estado = 'restaurado-hash-distinto'; continue }
  }
  $x.estado = 'restaurado'; $ok++
  Write-Host ("Restaurado: " + $x.rutaOriginal)
}
$m | ConvertTo-Json -Depth 10 | Set-Content -LiteralPath $Manifiesto -Encoding UTF8
Write-Host ("Restaurados: $ok · problemas: $mal")
if ($mal -gt 0) { exit 1 }
`;

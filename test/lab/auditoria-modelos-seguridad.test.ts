// Bloque F1 — hallazgos de la revisión independiente: la consolidación nunca aparta originales por defecto, cortes entre rename y
// manifiesto reconciliables, descargas en curso intocables, mover sin sobrescribir (link atómico) y cerrojo huérfano atómico.
// Discos reales en directorios temporales; el cerrojo se prueba con DOS procesos reales.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { CacheHash } from "../../lib/lab/auditoria-modelos/cache-hash.ts";
import { aplicarConsolidacion, type PlanConsolidacion } from "../../lib/lab/auditoria-modelos/consolidar.ts";
import { leerJson } from "../../lib/lab/auditoria-modelos/fsutil.ts";
import { guardarManifiesto, ioMoverReal, type Manifiesto, type Movimiento } from "../../lib/lab/auditoria-modelos/manifiesto.ts";
import { planificarNoUtil } from "../../lib/lab/auditoria-modelos/no-util.ts";
import { restaurar, sha256Ruta } from "../../lib/lab/auditoria-modelos/restaurar.ts";
import type { Elemento, UbicacionAuditoria } from "../../lib/lab/auditoria-modelos/tipos.ts";
import { dirTemporal } from "./auditoria-modelos-ayuda.ts";

const existe = (r: string) => stat(r).then(() => true, () => false);
const mov = (o: Partial<Movimiento> & Pick<Movimiento, "rutaOriginal" | "rutaNueva">): Movimiento => ({
  id: "m1", tipo: "no-util", categoria: "Duplicado", carpeta: "01_Duplicados", ubicacionId: "u", raizUnidad: "/", tamano: 1, mtimeMs: 1, sha256: null, motivo: "prueba de reconciliación",
  dependencias: { requiere: [], requeridoPor: [] }, copiaEn: null, estado: "pendiente", error: null, comandoRestaurar: { powershell: "", node: "" }, ...o,
});
const manif = (movs: Movimiento[]): Manifiesto => ({ version: 1, id: "t", tipo: "no-util", creado: "2026-12-04T00:00:00Z", aplicado: null, movimientos: movs, observaciones: [], scripts: null });

describe("F1.1 consolidar: nunca aparta el original por defecto", () => {
  let base: string, U: string, D: string, salida: string, cache: CacheHash;
  before(async () => { base = await dirTemporal(); U = join(base, "U"); D = join(base, "D"); salida = join(base, "salida"); for (const d of [U, D, salida]) await mkdir(d, { recursive: true }); cache = new CacheHash(null); });
  after(async () => { await rm(base, { recursive: true, force: true }); });
  const plan = (nombre: string, o: { lora?: boolean; nombreDest?: string } = {}): PlanConsolidacion => ({
    destino: { ruta: D, raizUnidad: D }, espacio: { libreBytes: 1e12, reservaBytes: 0, necesarioBytes: 10, suficienteParaTodo: true }, yaEnDestino: [], seQuedan: [], workflowsAfectados: [], avisos: [],
    mover: [{ id: `u:${nombre}`, origen: join(U, nombre), destino: join(D, "checkpoints", o.nombreDest ?? nombre), tamano: 10, categoria: "Principal", unidadOrigen: U, ubicacionId: "u", dependencias: [], ...(o.lora ? { esLora: true } : {}) } as never],
  });

  it("por defecto copia y verifica pero el original se queda donde está y se informa", async () => {
    await writeFile(join(U, "a.safetensors"), "0123456789");
    const r = await aplicarConsolidacion(plan("a.safetensors"), { salida, confirmado: true, cache, plataforma: "linux", id: "c-def" });
    assert.deepEqual(r.fallos, []);
    assert.ok(await existe(join(U, "a.safetensors")), "el original NO se aparta");
    assert.equal(await readFile(join(D, "checkpoints", "a.safetensors"), "utf8"), "0123456789");
    assert.equal(await existe(join(U, "NO_UTIL_NEXUSJUTSU")), false);
    assert.equal((r as { conservados?: unknown[] }).conservados?.length, 1);
  });
});

describe("F1.2 reconciliación tras un corte entre rename y manifiesto", () => {
  let base: string;
  before(async () => { base = await dirTemporal(); });
  after(async () => { await rm(base, { recursive: true, force: true }); });

  it("«pendiente» con el archivo ya movido se restaura (corte entre rename y guardarManifiesto)", async () => {
    const orig = join(base, "x", "m.safetensors"), nueva = join(base, "NU", "01_Duplicados", "m.safetensors");
    await mkdir(join(base, "NU", "01_Duplicados"), { recursive: true }); await writeFile(nueva, "contenido");
    const rutaM = join(base, "cut.manifiesto.json"); await guardarManifiesto(rutaM, manif([mov({ rutaOriginal: orig, rutaNueva: nueva })]));
    const r = await restaurar(rutaM);
    assert.deepEqual(r.restaurados, ["m1"]); assert.equal(await readFile(orig, "utf8"), "contenido"); assert.equal(await existe(nueva), false);
  });

  it("«moviendo» con el archivo aún en su sitio vuelve a «pendiente» y no se toca", async () => {
    const orig = join(base, "y", "n.safetensors"); await mkdir(join(base, "y"), { recursive: true }); await writeFile(orig, "intacto");
    const rutaM = join(base, "cut2.manifiesto.json"); await guardarManifiesto(rutaM, manif([mov({ rutaOriginal: orig, rutaNueva: join(base, "NU2", "n.safetensors"), estado: "moviendo" as never })]));
    const r = await restaurar(rutaM);
    assert.deepEqual(r.restaurados, []); assert.equal(await readFile(orig, "utf8"), "intacto");
    assert.equal((await leerJson<Manifiesto>(rutaM, null as never)).movimientos[0].estado, "pendiente");
  });

  it("restaurar con SHA-256 distinto deja el estado propio «restaurado-hash-distinto»", async () => {
    const orig = join(base, "z", "h.safetensors"), nueva = join(base, "NU3", "h.safetensors");
    await mkdir(join(base, "NU3"), { recursive: true }); await writeFile(nueva, "alterado");
    const rutaM = join(base, "h.manifiesto.json"); await guardarManifiesto(rutaM, manif([mov({ rutaOriginal: orig, rutaNueva: nueva, sha256: "0".repeat(64), estado: "movido" })]));
    const r = await restaurar(rutaM);
    assert.equal(r.fallos.length, 1); assert.deepEqual(r.restaurados, []);
    assert.equal((await leerJson<Manifiesto>(rutaM, null as never)).movimientos[0].estado, "restaurado-hash-distinto");
  });

  it("el script Node autónomo también reconcilia y marca el hash distinto", async () => {
    const { SCRIPT_NODE } = await import("../../lib/lab/auditoria-modelos/restaurar.ts");
    const orig = join(base, "s", "a.safetensors"), nueva = join(base, "NU4", "a.safetensors"), orig2 = join(base, "s", "b.safetensors"), nueva2 = join(base, "NU4", "b.safetensors");
    await mkdir(join(base, "NU4"), { recursive: true }); await writeFile(nueva, "uno"); await writeFile(nueva2, "dos");
    const rutaM = join(base, "s.manifiesto.json"), script = join(base, "restaurar.mjs"); await writeFile(script, SCRIPT_NODE);
    await guardarManifiesto(rutaM, manif([mov({ id: "a", rutaOriginal: orig, rutaNueva: nueva }), mov({ id: "b", rutaOriginal: orig2, rutaNueva: nueva2, estado: "movido", sha256: "f".repeat(64) })]));
    const cod = await new Promise((ok) => spawn(process.execPath, [script, rutaM], { stdio: "ignore" }).once("exit", ok));
    assert.equal(cod, 1); assert.equal(await readFile(orig, "utf8"), "uno");
    const e = Object.fromEntries((await leerJson<Manifiesto>(rutaM, null as never)).movimientos.map((x) => [x.id, x.estado]));
    assert.deepEqual(e, { a: "restaurado", b: "restaurado-hash-distinto" });
  });
});

describe("F1.3 descargas en curso: no se mueven", () => {
  const ubic: UbicacionAuditoria = { id: "U", ruta: "/u", etiqueta: "U", prioridad: 1 };
  const el = (nombre: string, mtimeMs: number): Elemento => ({ id: `U:${nombre}`, ubicacionId: "U", ruta: `/u/${nombre}`, rutaRelativa: nombre, nombre, tamano: 100, mtimeMs, formato: "safetensors", tipo: "modelo-base", familia: "sdxl", clase: "checkpoint", precision: "fp16", integridad: "incompleto", problemas: ["truncado"], sha256: null, hashParcial: null, avisos: [] });
  const plan = (e: Elemento, extra: Record<string, unknown> = {}) => planificarNoUtil({ elementos: [e], clasificaciones: [{ id: e.id, nombre: e.nombre, ruta: e.ruta, categoria: "Incompleto", razones: ["truncado"], protegido: null, usoActivo: [], duplicadoDe: null, optimizacionesProbadas: [], optimizacionesFaltantes: [], avisos: [] }],
    ubicaciones: [ubic], desconectadas: new Set(), dependencias: new Map(), protegidos: new Map(), referencias: new Map(), plataforma: "linux", ...extra } as never);
  const AHORA = Date.parse("2026-12-04T12:00:00Z");

  it("un Incompleto modificado hace menos de 30 min queda bloqueado como posible descarga en curso", () => {
    const p = plan(el("d.safetensors", AHORA - 5 * 60_000), { ahora: () => AHORA });
    assert.equal(p.movimientos.length, 0); assert.match(p.bloqueados[0].motivos.join(" "), /posible descarga en curso: no se mueve/);
  });
  it("uno antiguo sí se mueve; la ventana es configurable", () => {
    assert.equal(plan(el("v.safetensors", AHORA - 2 * 3600_000), { ahora: () => AHORA }).movimientos.length, 1);
    assert.equal(plan(el("v.safetensors", AHORA - 2 * 3600_000), { ahora: () => AHORA, minutosDescargaReciente: 180 }).movimientos.length, 0);
  });
  it("extensiones temporales de descarga y acompañante .aria2 nunca se mueven", () => {
    for (const n of ["x.safetensors.part", "x.safetensors.tmp", "x.safetensors.crdownload", "x.safetensors.download", "x.safetensors.nexus-tmp"]) assert.equal(plan(el(n, 1), { ahora: () => AHORA }).movimientos.length, 0, n);
    const p = plan(el("y.safetensors", 1), { ahora: () => AHORA, existeSync: (r: string) => r === "/u/y.safetensors.aria2" });
    assert.equal(p.movimientos.length, 0); assert.match(p.bloqueados[0].motivos.join(" "), /descarga en curso/);
  });
});

describe("F1.4 mover sin sobrescribir (TOCTOU existe→rename)", () => {
  let base: string;
  before(async () => { base = await dirTemporal(); });
  after(async () => { await rm(base, { recursive: true, force: true }); });

  it("si el destino aparece tras el chequeo, el movimiento falla y NO pisa ni pierde nada", async () => {
    const o = join(base, "o.bin"), d = join(base, "d.bin"); await writeFile(o, "origen"); await writeFile(d, "ajeno");
    await assert.rejects(() => ioMoverReal.rename(o, d), (e: NodeJS.ErrnoException) => e.code === "EEXIST");
    assert.equal(await readFile(o, "utf8"), "origen"); assert.equal(await readFile(d, "utf8"), "ajeno");
  });
  it("camino normal: el origen desaparece y el destino conserva el contenido (mismo inode, sin copia)", async () => {
    const o = join(base, "o2.bin"), d = join(base, "d2.bin"); await writeFile(o, "contenido"); const ino = (await stat(o)).ino;
    await ioMoverReal.rename(o, d);
    assert.equal(await existe(o), false); assert.equal(await readFile(d, "utf8"), "contenido"); assert.equal((await stat(d)).ino, ino);
  });
  it("sin soporte de enlaces (EPERM/ENOTSUP) cae a rename; EXDEV se propaga; inode distinto no borra el origen", async () => {
    const { moverSinSobrescribir } = await import("../../lib/lab/auditoria-modelos/manifiesto.ts");
    const llamadas: string[] = [];
    const fsBase = { link: async () => { throw Object.assign(new Error("x"), { code: "EPERM" }); }, unlink: async (r: string) => void llamadas.push(`unlink ${r}`), rename: async (a: string, b: string) => void llamadas.push(`rename ${a} ${b}`), stat: async () => ({ ino: 1, size: 1 }) };
    await moverSinSobrescribir("a", "b", fsBase); assert.deepEqual(llamadas, ["rename a b"]);
    await assert.rejects(() => moverSinSobrescribir("a", "b", { ...fsBase, link: async () => { throw Object.assign(new Error("x"), { code: "EXDEV" }); } }), (e: NodeJS.ErrnoException) => e.code === "EXDEV");
    llamadas.length = 0; let n = 0;
    await assert.rejects(() => moverSinSobrescribir("a", "b", { ...fsBase, link: async () => undefined, stat: async () => ({ ino: ++n, size: 1 }) }), /no coincide/);
    assert.deepEqual(llamadas, ["unlink b"], "solo se retira el enlace nuevo; el origen se conserva");
  });
});

describe("F1.5 cerrojo huérfano: reemplazo atómico con dos procesos reales", () => {
  let base: string;
  before(async () => { base = await dirTemporal(); });
  after(async () => { await rm(base, { recursive: true, force: true }); });

  it("dos supervisores simultáneos sobre un cerrojo huérfano: solo uno gana (10 rondas)", async () => {
    const orq = join(process.cwd(), "lib/lab/pruebas-pc/orquestador.ts");
    const script = join(base, "hijo.mjs");
    await writeFile(script, `import { adquirirCerrojo } from ${JSON.stringify("file://" + orq)};
const [salida, t0] = [process.argv[2], Number(process.argv[3])];
while (Date.now() < t0) {}
const r = await adquirirCerrojo(salida, { pid: process.pid });
console.log(JSON.stringify(r)); await new Promise((ok) => setTimeout(ok, 1500));
`);
    const muerto = await new Promise<number>((ok) => { const h = spawn(process.execPath, ["-e", "0"]); h.once("exit", () => ok(h.pid!)); });
    for (let ronda = 0; ronda < 10; ronda++) {
      const salida = join(base, `r${ronda}`); await mkdir(join(salida, "estado"), { recursive: true });
      const { rutasAud } = await import("../../lib/lab/pruebas-pc/orquestador.ts");
      await writeFile(rutasAud(salida).cerrojo, JSON.stringify({ pid: muerto, desde: "2020-01-01T00:00:00Z" }));
      const t0 = Date.now() + 1500;
      const hijos = [0, 1].map(() => { const h = spawn(process.execPath, ["--experimental-strip-types", "--no-warnings", script, salida, String(t0)], { stdio: ["ignore", "pipe", "inherit"] }); let out = ""; h.stdout.on("data", (b) => (out += b)); return new Promise<string>((ok) => h.once("exit", () => ok(out))); });
      const res = (await Promise.all(hijos)).map((s) => JSON.parse(s.trim()) as { ok: boolean });
      assert.equal(res.filter((x) => x.ok).length, 1, `ronda ${ronda}: ${JSON.stringify(res)}`);
    }
  });
});
void utimes; void sha256Ruta;

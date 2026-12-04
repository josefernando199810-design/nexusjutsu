// Auditoría de modelos (Bloque M) — clasificación con reglas explícitas, NO_UTIL_NEXUSJUTSU (plan/aplicar/restaurar, byte a byte),
// LoRA nunca movidos, exclusión del escáner, consolidación (incluida la falta de espacio) y la CLI de extremo a extremo.
// Árboles sintéticos reales en directorios temporales; cada directorio hace de «unidad» (raizUnidad = la propia ubicación).
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { CacheHash } from "../../lib/lab/auditoria-modelos/cache-hash.ts";
import { clasificarModelos, OPTIMIZACIONES, type EntradaClasificacion } from "../../lib/lab/auditoria-modelos/clasificacion.ts";
import { CONFIGURACION_VACIA, guardarConfiguracion } from "../../lib/lab/auditoria-modelos/configuracion.ts";
import { aplicarConsolidacion, ioConsolidarReal, planificarConsolidacion, revalidarWorkflows } from "../../lib/lab/auditoria-modelos/consolidar.ts";
import { ejecutarCli, parsearArgs } from "../../lib/lab/auditoria-modelos/cli.ts";
import { anadirJsonl, leerJson } from "../../lib/lab/auditoria-modelos/fsutil.ts";
import { inventariar } from "../../lib/lab/auditoria-modelos/inventario.ts";
import type { Manifiesto } from "../../lib/lab/auditoria-modelos/manifiesto.ts";
import type { RegistroResultado } from "../../lib/lab/auditoria-modelos/motor.ts";
import { aplicarNoUtil, planificarNoUtil, carpetaNoUtil } from "../../lib/lab/auditoria-modelos/no-util.ts";
import { restaurar, sha256Ruta } from "../../lib/lab/auditoria-modelos/restaurar.ts";
import { clasificarContexto, prepararContexto } from "../../lib/lab/auditoria-modelos/servicio.ts";
import { rutasMotor } from "../../lib/lab/auditoria-modelos/motor.ts";
import type { Elemento, UbicacionAuditoria } from "../../lib/lab/auditoria-modelos/tipos.ts";
import { NOMBRE_NO_UTIL } from "../../lib/lab/auditoria-modelos/tipos.ts";
import { dirTemporal, escribirLoraSdxl, escribirSd15, escribirSdxl, truncarCopia } from "./auditoria-modelos-ayuda.ts";
import { escribirSafetensors } from "./modelos-ayuda.ts";
import { copyFile } from "node:fs/promises";

const ub = (id: string, ruta: string, prioridad: number, extra: Partial<UbicacionAuditoria> = {}): UbicacionAuditoria => ({ id, ruta, etiqueta: id, prioridad, ...extra });
const existe = (r: string) => stat(r).then(() => true, () => false);

// ---------- clasificación (elementos sintéticos en memoria) ----------
let n = 0;
const el = (nombre: string, o: Partial<Elemento> = {}): Elemento => ({ id: `U:${nombre}`, ubicacionId: "U", ruta: `/u/${nombre}`, rutaRelativa: nombre, nombre, tamano: 1000 + n++, mtimeMs: 1, formato: "safetensors", tipo: "modelo-base", familia: "sdxl", clase: "checkpoint", precision: "fp16", integridad: "completo", problemas: [], sha256: null, hashParcial: null, avisos: [], ...o });
const rr = (e: Elemento, funcion: string, fase: "rapida" | "calidad", estado: "ok" | "fallo" | "no-aplicable", o: { error?: { tipo: string; mensaje: string }; optim?: string[]; ms?: number; vram?: number } = {}): RegistroResultado => ({
  evento: "resultado", clave: `${e.id}|${funcion}|${fase}`, modeloId: e.id, modeloNombre: e.nombre, casoId: funcion, funcion, fase, huella: "h", estado, motivo: null, error: (o.error ?? null) as never,
  inicio: "", fin: "", metricas: estado === "ok" ? ({ tiempoGeneracionMs: o.ms ?? 1000, recursos: { vramMaxMB: o.vram ?? 8000 } } as never) : null, carpetaEvidencia: null, evidencias: [], optimizaciones: o.optim ?? [], versionMotor: "t", evaluacionVisual: null,
});
const entrada = (elementos: Elemento[], resultados: RegistroResultado[] = [], puntuaciones: [string, number][] = [], extra: Partial<EntradaClasificacion> = {}): EntradaClasificacion => ({
  elementos, duplicados: [], dependencias: new Map(elementos.map((e) => [e.id, { requiere: [], requeridoPor: [], avisos: [] }])), protegidos: new Map(),
  resultados: new Map(resultados.map((r) => [r.clave, r])), puntuaciones: new Map(puntuaciones), referencias: new Map(), hardware: { vramGB: 16, ramGB: 32 },
  ubicaciones: [ub("U", "/u", 10)], desconectadas: new Set(), ...extra,
});
const cat = (c: ReturnType<typeof clasificarModelos>, nombre: string) => c.find((x) => x.nombre === nombre)!.categoria;

describe("clasificación: reglas explícitas", () => {
  it("un único modelo que cumple su función es Principal; sin pruebas → Pendiente (el tamaño nunca descarta)", () => {
    const grande = el("enorme-30gb.safetensors", { tamano: 30 * 1024 ** 3 }); const solo = el("solo.safetensors");
    const c = clasificarModelos(entrada([grande, solo], [rr(solo, "texto-imagen", "rapida", "ok")]));
    assert.equal(cat(c, "solo.safetensors"), "Principal");
    assert.equal(cat(c, "enorme-30gb.safetensors"), "Pendiente de evaluación");
  });

  it("varios modelos sin evaluación visual → todos Pendientes; con puntuaciones: Principal (equilibrio), Calidad superior (lento pero mejor), Complementario (más rápido) y Redundante", () => {
    const a = el("a.safetensors"), b = el("b.safetensors"), c = el("c.safetensors"), d = el("d.safetensors");
    const rs = [a, b, c, d].map((e, i) => rr(e, "texto-imagen", "rapida", "ok", { ms: [2000, 9000, 800, 5000][i] }));
    assert.ok(clasificarModelos(entrada([a, b, c, d], rs)).every((x) => x.categoria === "Pendiente de evaluación"));
    // a: 8.0 y 2 s (Principal: calidad en margen y el más rápido entre los cercanos al mejor) · b: 9.0 pero 9 s (Calidad superior) · c: 6.5 y 0.8 s (Complementario: más rápido) · d: 4 y 5 s (Redundante)
    const r = clasificarModelos(entrada([a, b, c, d], rs, [[`${a.id}|texto-imagen`, 8.5], [`${b.id}|texto-imagen`, 9], [`${c.id}|texto-imagen`, 7.5], [`${d.id}|texto-imagen`, 4]]));
    assert.equal(cat(r, "a.safetensors"), "Principal"); assert.equal(cat(r, "b.safetensors"), "Calidad superior");
    assert.equal(cat(r, "c.safetensors"), "Complementario"); assert.equal(cat(r, "d.safetensors"), "Redundante");
    assert.match(r.find((x) => x.nombre === "b.safetensors")!.razones.join(" "), /se CONSERVA/);
  });

  it("Incompatible solo tras probar TODAS las optimizaciones razonables para 16 GB/32 GB; antes, Pendiente con lo que falta", () => {
    const m = el("pesado.safetensors", { clase: "modelo-imagen", familia: "flux1", precision: "bf16" });
    const oom = { tipo: "oom", mensaje: "CUDA out of memory" };
    const parcial = clasificarModelos(entrada([m], [rr(m, "texto-imagen", "rapida", "fallo", { error: oom, optim: ["fp8", "offload"] })]));
    assert.equal(parcial[0].categoria, "Pendiente de evaluación");
    assert.deepEqual(parcial[0].optimizacionesFaltantes, ["gguf", "tiling-vae", "atencion-optimizada"]);
    const todas = clasificarModelos(entrada([m], [rr(m, "texto-imagen", "rapida", "fallo", { error: oom, optim: [...OPTIMIZACIONES] })]));
    assert.equal(todas[0].categoria, "Incompatible"); assert.deepEqual(todas[0].optimizacionesFaltantes, []);
    assert.match(todas[0].razones[0], /16 GB VRAM \/ 32 GB RAM/);
    // Un fallo no concluyente (conexión) no es incompatibilidad.
    assert.equal(clasificarModelos(entrada([m], [rr(m, "texto-imagen", "rapida", "fallo", { error: { tipo: "conexion", mensaje: "x" } })]))[0].categoria, "Pendiente de evaluación");
  });

  it("Incompleto/dañado; Duplicado (se conserva la copia de la ubicación preferida); LoRA duplicado sigue siendo protegido", () => {
    const rota = el("rota.safetensors", { integridad: "incompleto", problemas: ["Truncado: faltan 10 bytes"] });
    const x1 = el("x1.safetensors", { ubicacionId: "U", id: "U:x1" }); const x2 = el("x2.safetensors", { ubicacionId: "V", id: "V:x2" });
    const l1 = el("l1.safetensors", { clase: "lora", tipo: "lora" }); const l2 = el("l2.safetensors", { clase: "lora", tipo: "lora" });
    const prot = new Map([[l1.id, "LoRA de imagen"], [l2.id, "LoRA de imagen"]]);
    const c = clasificarModelos(entrada([rota, x1, x2, l1, l2], [], [], { duplicados: [{ sha256: "s1", tamano: 5, ids: [x1.id, x2.id], etapa: "tamano+parcial+sha256" }, { sha256: "s2", tamano: 5, ids: [l1.id, l2.id], etapa: "tamano+parcial+sha256" }], protegidos: prot, ubicaciones: [ub("U", "/u", 10), ub("V", "/v", 20)] }));
    assert.equal(cat(c, "rota.safetensors"), "Incompleto");
    assert.equal(cat(c, "x1.safetensors") === "Duplicado", false); assert.equal(cat(c, "x2.safetensors"), "Duplicado");
    assert.equal(c.find((x) => x.nombre === "x2.safetensors")!.duplicadoDe, x1.id);
    const dupLora = c.filter((x) => x.nombre.startsWith("l")).find((x) => x.categoria === "Duplicado")!;
    assert.ok(dupLora.protegido, "un LoRA duplicado se clasifica como Duplicado pero va protegido");
  });

  it("auxiliares: Complementario si alguien los necesita; Sin utilidad solo con familia conocida, sin consumidores y sin ubicaciones desconectadas", () => {
    const vae = el("vae.safetensors", { clase: "vae", tipo: "vae", familia: "wan2.2" });
    const usado = new Map([[vae.id, { requiere: [], requeridoPor: ["U:base"], avisos: [] }]]);
    assert.equal(clasificarModelos(entrada([vae], [], [], { dependencias: usado }))[0].categoria, "Complementario");
    assert.equal(clasificarModelos(entrada([vae]))[0].categoria, "Sin utilidad");
    assert.equal(clasificarModelos(entrada([vae], [], [], { desconectadas: new Set(["X"]) }))[0].categoria, "Pendiente de evaluación");
    assert.equal(clasificarModelos(entrada([el("v2.safetensors", { clase: "vae", tipo: "vae", familia: null })]))[0].categoria, "Pendiente de evaluación");
    assert.deepEqual(clasificarModelos(entrada([vae], [], [], { referencias: new Map([["vae.safetensors", ["motor:comfy"]]]) }))[0].usoActivo, ["motor:comfy"]);
  });
});

// ---------- árbol sintético para NO_UTIL y consolidación ----------
type Arbol = { base: string; U1: string; U2: string; salida: string; contenido: Map<string, Buffer> };
async function crearArbol(): Promise<Arbol> {
  const base = await dirTemporal();
  const U1 = join(base, "U1-lora"), U2 = join(base, "U2-descargas"), salida = join(base, "salida");
  await mkdir(U1, { recursive: true }); await mkdir(U2, { recursive: true }); await mkdir(salida, { recursive: true });
  await escribirLoraSdxl(join(U1, "estilo.safetensors"), "l1");
  await copyFile(join(U1, "estilo.safetensors"), join(U1, "estilo-copia.safetensors"));            // LoRA duplicado (protegido)
  await escribirSdxl(join(U1, "sdxl-base.safetensors"), "b");
  await copyFile(join(U1, "sdxl-base.safetensors"), join(U2, "sdxl-base-copia.safetensors"));     // base duplicada (protegida: base de un LoRA)
  await escribirSd15(join(U1, "sd15-a.safetensors"), "a");
  await copyFile(join(U1, "sd15-a.safetensors"), join(U2, "sub", "sd15-a-copia.safetensors").replace("sub/", "")); // duplicado normal → 01
  await escribirSd15(join(U2, "sd15-mejor.safetensors"), "m"); await escribirSd15(join(U2, "sd15-peor.safetensors"), "p"); await escribirSd15(join(U2, "sd15-roto-oom.safetensors"), "o");
  const tam = (await stat(join(U1, "sd15-a.safetensors"))).size;
  await truncarCopia(join(U1, "sd15-a.safetensors"), join(U2, "sd15-truncado.safetensors"), 0.5, tam);   // incompleto → 05
  const hace2h = new Date(Date.now() - 2 * 3600_000); await utimes(join(U2, "sd15-truncado.safetensors"), hace2h, hace2h); // F1: un Incompleto reciente podría ser una descarga en curso y no se mueve
  await escribirSafetensors(join(U2, "vae-wan.safetensors"), [{ nombre: "encoder.conv1.weight", dtype: "F16", shape: [96, 3, 3, 3, 3] }, { nombre: "decoder.conv1.weight", dtype: "F16", shape: [1024, 48, 3, 3, 3] }]); // sin utilidad → 04
  const contenido = new Map<string, Buffer>();
  for (const [d, nombre] of [[U1, "estilo.safetensors"], [U1, "estilo-copia.safetensors"], [U1, "sdxl-base.safetensors"], [U2, "sdxl-base-copia.safetensors"], [U2, "sd15-a-copia.safetensors"], [U2, "sd15-peor.safetensors"], [U2, "sd15-roto-oom.safetensors"], [U2, "sd15-truncado.safetensors"], [U2, "vae-wan.safetensors"]] as const) contenido.set(join(d, nombre), await readFile(join(d, nombre)));
  await guardarConfiguracion(salida, { ...CONFIGURACION_VACIA, ubicaciones: [ub("u1", U1, 10), ub("u2", U2, 20)] });
  return { base, U1, U2, salida, contenido };
}
/** Resultados de prueba y evaluación visual: mejor 9 (1 s), peor 5 (2 s) → peor Redundante; el «oom» falló con todas las optimizaciones → Incompatible. */
async function sembrarResultados(a: Arbol): Promise<void> {
  const ok = (id: string, ms: number) => anadirJsonl(rutasMotor(a.salida).jsonl, rr(el(id.split(":")[1], { id }), "texto-imagen", "rapida", "ok", { ms }));
  await ok("u2:sd15-mejor.safetensors", 1000); await ok("u2:sd15-peor.safetensors", 2000);
  await anadirJsonl(rutasMotor(a.salida).jsonl, rr(el("sd15-roto-oom.safetensors", { id: "u2:sd15-roto-oom.safetensors" }), "texto-imagen", "rapida", "fallo", { error: { tipo: "oom", mensaje: "CUDA out of memory" }, optim: [...OPTIMIZACIONES] }));
  await writeFile(join(a.salida, "evaluaciones.json"), JSON.stringify({ version: 1, instrucciones: "", evaluaciones: [
    { modeloId: "u2:sd15-mejor.safetensors", modeloNombre: "", casoId: "c", funcion: "texto-imagen", evidencias: [], evaluador: "t", puntuacion: 9, criterios: {}, notas: "" },
    { modeloId: "u2:sd15-peor.safetensors", modeloNombre: "", casoId: "c", funcion: "texto-imagen", evidencias: [], evaluador: "t", puntuacion: 5, criterios: {}, notas: "" }] }));
}

describe("NO_UTIL_NEXUSJUTSU: plan, aplicar y restaurar", () => {
  let a: Arbol;
  before(async () => { a = await crearArbol(); await sembrarResultados(a); });
  after(async () => { await rm(a.base, { recursive: true, force: true }); });

  const plan = async (extra: Partial<Parameters<typeof prepararContexto>[0]> = {}) => {
    const ctx = await prepararContexto({ salida: a.salida, ...extra });
    const cl = await clasificarContexto(ctx);
    return { ctx, cl, plan: planificarNoUtil({ elementos: ctx.inv.elementos, clasificaciones: cl, ubicaciones: ctx.config.ubicaciones, desconectadas: ctx.desconectadas, dependencias: ctx.dep, protegidos: ctx.protegidos, referencias: ctx.referencias, plataforma: "linux" }) };
  };

  it("clasificación del árbol y plan: solo se aparta lo prescindible, nunca LoRA ni sus bases", async () => {
    const { cl, plan: p } = await plan();
    const por = (n: string) => cl.find((x) => x.nombre === n)!;
    assert.equal(por("sd15-a-copia.safetensors").categoria, "Duplicado");
    assert.equal(por("sd15-truncado.safetensors").categoria, "Incompleto");
    assert.equal(por("sd15-peor.safetensors").categoria, "Redundante");
    assert.equal(por("sd15-mejor.safetensors").categoria, "Principal");
    assert.equal(por("sd15-roto-oom.safetensors").categoria, "Incompatible");
    assert.equal(por("vae-wan.safetensors").categoria, "Sin utilidad");
    assert.equal(por("estilo-copia.safetensors").categoria, "Duplicado"); assert.ok(por("estilo-copia.safetensors").protegido);
    assert.equal(por("sdxl-base-copia.safetensors").categoria, "Duplicado"); assert.ok(por("sdxl-base-copia.safetensors").protegido, "la base compatible con un LoRA también se conserva");
    const movidos = new Map(p.movimientos.map((m) => [m.rutaOriginal.split("/").pop()!, m.carpeta]));
    assert.deepEqual(Object.fromEntries(movidos), { "sd15-a-copia.safetensors": "01_Duplicados", "sd15-peor.safetensors": "02_Redundantes", "sd15-roto-oom.safetensors": "03_Incompatibles", "vae-wan.safetensors": "04_Sin_utilidad", "sd15-truncado.safetensors": "05_Incompletos" });
    assert.ok(p.bloqueados.some((b) => /estilo-copia/.test(b.ruta) && b.motivos.some((m) => /LoRA/.test(m))));
    assert.ok(p.bloqueados.some((b) => /sdxl-base-copia/.test(b.ruta)));
    for (const m of p.movimientos) assert.ok(m.rutaNueva.startsWith(join(m.raizUnidad, NOMBRE_NO_UTIL)), "destino en la MISMA unidad que el origen");
  });

  it("un modelo en uso activo (motor/preset/workflow) o ubicación de solo lectura o desconectada no se mueve", async () => {
    const cfg = await leerJson<typeof CONFIGURACION_VACIA>(join(a.salida, "configuracion.json"), CONFIGURACION_VACIA);
    const uso = { ...cfg, referencias: { motores: { "comfy-defecto": ["sd15-peor.safetensors"] }, presets: { retrato: ["C:\\modelos\\vae-wan.safetensors"] } } };
    const { plan: p } = await plan({ config: uso });
    assert.ok(!p.movimientos.some((m) => /sd15-peor|vae-wan/.test(m.rutaOriginal)));
    assert.ok(p.bloqueados.some((b) => /sd15-peor/.test(b.ruta) && b.motivos.some((m) => /En uso activo por motor:comfy-defecto/.test(m))));
    assert.ok(!p.movimientos.some((m) => /vae-wan/.test(m.rutaOriginal)), "un auxiliar referenciado por un preset deja de ser «Sin utilidad»");
    const ro = { ...cfg, ubicaciones: cfg.ubicaciones.map((u) => (u.id === "u2" ? { ...u, soloLectura: true } : u)) };
    assert.equal((await plan({ config: ro })).plan.movimientos.length, 0);
  });

  it("una workflow en las ubicaciones que referencia el modelo lo protege; si hay otra copia con el mismo nombre, no", async () => {
    await writeFile(join(a.U2, "wf.json"), JSON.stringify({ "1": { class_type: "CheckpointLoaderSimple", inputs: { ckpt_name: "sd15-peor.safetensors" } } }));
    const { plan: p } = await plan();
    assert.ok(p.bloqueados.some((b) => /sd15-peor/.test(b.ruta) && b.motivos.some((m) => /workflow:wf\.json/.test(m))));
    await rm(join(a.U2, "wf.json"));
  });

  it("dependencia activa: lo que necesita un modelo que se queda no se mueve", () => {
    const base = el("base.safetensors", { familia: "wan2.2", clase: "modelo-video" }); const vae = el("vae-red.safetensors", { clase: "vae", tipo: "vae", familia: "wan2.2", ruta: "/u/vae-red.safetensors" });
    const dep = new Map([[base.id, { requiere: [{ id: vae.id, tipo: "vae" as const }], requeridoPor: [], avisos: [] }], [vae.id, { requiere: [], requeridoPor: [base.id], avisos: [] }]]);
    const cl = [{ id: vae.id, nombre: vae.nombre, ruta: vae.ruta, categoria: "Redundante" as const, razones: ["x"], protegido: null, usoActivo: [], duplicadoDe: null, optimizacionesProbadas: [], optimizacionesFaltantes: [], avisos: [] }, { id: base.id, nombre: base.nombre, ruta: base.ruta, categoria: "Principal" as const, razones: [], protegido: null, usoActivo: [], duplicadoDe: null, optimizacionesProbadas: [], optimizacionesFaltantes: [], avisos: [] }];
    const p = planificarNoUtil({ elementos: [base, vae], clasificaciones: cl, ubicaciones: [ub("U", "/u", 1)], desconectadas: new Set(), dependencias: dep, protegidos: new Map(), referencias: new Map(), plataforma: "linux" });
    assert.equal(p.movimientos.length, 0); assert.match(p.bloqueados[0].motivos.join(" "), /Lo necesita «base\.safetensors»/);
  });

  it("aplicar exige confirmación; con ella solo hace renames (cambio de unidad = fallo, nunca copia); manifiesto, scripts y restauración byte a byte", async () => {
    const { ctx, plan: p } = await plan();
    await assert.rejects(() => aplicarNoUtil(p, { salida: a.salida, confirmado: false as never, cache: ctx.cache, plataforma: "linux" }), /confirmación/);
    for (const m of p.movimientos) assert.ok(await existe(m.rutaOriginal), "sin confirmación no se movió nada");
    // Unidad distinta (EXDEV simulado): fallo y el archivo sigue en su sitio; el IoMover ni siquiera tiene operación de copia.
    const intentos: string[] = [];
    const ioExdev = { stat: async (r: string) => { const s = await stat(r); return { size: s.size, mtimeMs: s.mtimeMs }; }, existe, mkdirp: async (r: string) => void (await mkdir(r, { recursive: true })), rename: async (de: string) => { intentos.push(de); throw Object.assign(new Error("cross-device"), { code: "EXDEV" }); } };
    const rx = await aplicarNoUtil(p, { salida: a.salida, confirmado: true, cache: ctx.cache, io: ioExdev, plataforma: "linux", id: "exdev" });
    assert.equal(rx.movidos, 0); assert.equal(rx.fallos.length, p.movimientos.length); assert.match(rx.fallos[0].motivo, /EXDEV/);
    for (const m of p.movimientos) assert.ok(await existe(m.rutaOriginal));
    assert.ok(intentos.length === p.movimientos.length);
    // Aplicación real.
    const antes = new Map<string, Buffer>(); for (const m of p.movimientos) antes.set(m.rutaOriginal, await readFile(m.rutaOriginal));
    const r = await aplicarNoUtil(p, { salida: a.salida, confirmado: true, cache: ctx.cache, plataforma: "linux", id: "real1" });
    assert.equal(r.movidos, 5); assert.deepEqual(r.fallos, []);
    for (const m of p.movimientos) { assert.equal(await existe(m.rutaOriginal), false); assert.ok(await existe(m.rutaNueva)); }
    for (const raiz of [a.U1, a.U2]) for (const c of ["01_Duplicados", "02_Redundantes", "03_Incompatibles", "04_Sin_utilidad", "05_Incompletos"]) assert.ok(await existe(join(raiz, NOMBRE_NO_UTIL, c)).then((x) => x || raiz === a.U1), c);
    assert.ok(await existe(join(carpetaNoUtil(a.U2, "linux"), "05_Incompletos")));
    const man = await leerJson<Manifiesto>(r.manifiesto, null as never);
    for (const x of man.movimientos) {
      assert.equal(x.estado, "movido"); assert.match(x.sha256!, /^[0-9a-f]{64}$/); assert.ok(x.tamano > 0 && x.motivo.length > 10 && x.rutaOriginal && x.rutaNueva);
      assert.match(x.comandoRestaurar.powershell, /Move-Item -LiteralPath/); assert.match(x.comandoRestaurar.node, /restaurar\.mjs/);
      assert.equal(x.sha256, await sha256Ruta(x.rutaNueva), "el SHA-256 del manifiesto coincide con el archivo apartado");
    }
    assert.ok(await existe(r.scripts.node) && await existe(r.scripts.powershell));
    assert.match(await readFile(r.scripts.powershell, "utf8"), /Move-Item -LiteralPath \$x\.rutaNueva/);
    assert.ok(await existe(join(carpetaNoUtil(a.U2, "linux"), "manifiestos", "real1.manifiesto.json")), "copia del manifiesto en la propia unidad");
    // Lo apartado ya no se detecta como modelo.
    const inv = await inventariar({ ubicaciones: ctx.config.ubicaciones });
    assert.ok(!inv.elementos.some((e) => e.ruta.includes(NOMBRE_NO_UTIL)));
    // Restaurar con el script Node generado (autónomo): byte a byte idéntico.
    const hijo = spawn(process.execPath, [r.scripts.node, r.manifiesto], { stdio: "ignore" });
    assert.equal(await new Promise((ok) => hijo.once("exit", ok)), 0);
    for (const m of p.movimientos) { assert.ok(await existe(m.rutaOriginal)); assert.ok((await readFile(m.rutaOriginal)).equals(antes.get(m.rutaOriginal)!), `idéntico: ${m.rutaOriginal}`); assert.equal(await existe(m.rutaNueva), false); }
    assert.ok((await leerJson<Manifiesto>(r.manifiesto, null as never)).movimientos.every((x) => x.estado === "restaurado"));
    // Nada que restaurar la 2.ª vez; los LoRA y sus bases nunca se tocaron.
    assert.equal((await restaurar(r.manifiesto)).restaurados.length, 0);
    for (const [ruta, buf] of a.contenido) assert.ok((await readFile(ruta)).equals(buf), ruta);
  });

  it("restaurar por módulo: conflicto si la ruta original está ocupada (no sobrescribe) y detecta un archivo alterado", async () => {
    const { ctx, plan: p } = await plan();
    const r = await aplicarNoUtil(p, { salida: a.salida, confirmado: true, cache: ctx.cache, plataforma: "linux", id: "real2" });
    const [m1, m2] = (await leerJson<Manifiesto>(r.manifiesto, null as never)).movimientos;
    await writeFile(m1.rutaOriginal, "ocupado por otro archivo");
    await writeFile(m2.rutaNueva, Buffer.concat([await readFile(m2.rutaNueva), Buffer.from("x")])); // alterado mientras estaba apartado
    const res = await restaurar(r.manifiesto);
    assert.equal(res.conflictos.length, 1); assert.equal(res.conflictos[0].id, m1.id);
    assert.equal((await readFile(m1.rutaOriginal, "utf8")), "ocupado por otro archivo", "no se sobrescribe");
    assert.ok(await existe(m1.rutaNueva), "el apartado sigue ahí");
    assert.equal(res.fallos.length, 1); assert.match(res.fallos[0].motivo, /SHA-256 distinto/);
    assert.equal(res.restaurados.length, p.movimientos.length - 2);
  });
});

describe("consolidación en la unidad destino", () => {
  let a: Arbol, D: string;
  before(async () => {
    a = await crearArbol(); await sembrarResultados(a);
    D = join(a.base, "D-modelos"); await mkdir(D, { recursive: true });
    await writeFile(join(a.U2, "wf.json"), JSON.stringify({ "1": { class_type: "CheckpointLoaderSimple", inputs: { ckpt_name: "sd15-mejor.safetensors" } } }));
  });
  after(async () => { await rm(a.base, { recursive: true, force: true }); });
  const prep = async () => { const ctx = await prepararContexto({ salida: a.salida }); return { ctx, cl: await clasificarContexto(ctx) }; };
  const planear = async (libre: number | null, reserva = 0) => { const { ctx, cl } = await prep(); return { ctx, plan: await planificarConsolidacion({ elementos: ctx.inv.elementos, clasificaciones: cl, ubicaciones: ctx.config.ubicaciones, desconectadas: ctx.desconectadas, dependencias: ctx.dep, workflows: ctx.inv.workflows, destino: { ruta: D, raizUnidad: D }, reservaBytes: reserva, espacioLibre: async () => libre, plataforma: "linux" }) }; };

  it("espacio insuficiente → nada se mueve y todo se queda en su sitio", async () => {
    const { ctx, plan } = await planear(10);
    assert.equal(plan.mover.length, 0); assert.ok(plan.seQuedan.length > 0 && plan.seQuedan.every((s) => /No cabe|solo lectura|desconocido/.test(s.motivo)));
    assert.equal(plan.espacio.suficienteParaTodo, false);
    const r = await aplicarConsolidacion(plan, { salida: a.salida, confirmado: true, cache: ctx.cache, plataforma: "linux" });
    assert.equal(r.movidos, 0);
    for (const ruta of a.contenido.keys()) assert.ok(await existe(ruta), ruta);
    assert.deepEqual(await (await import("node:fs/promises")).readdir(D), []);
    const sin = await planear(null); assert.equal(sin.plan.mover.length, 0); assert.match(sin.plan.avisos[0], /No se pudo medir/);
  });

  it("espacio justo: cabe lo que cabe por prioridad (protegidos primero) y el resto se queda", async () => {
    const { plan: todo } = await planear(1e12);
    const total = todo.espacio.necesarioBytes;
    const unPoco = await planear(total - 1);
    assert.ok(unPoco.plan.mover.length === todo.mover.length - 1 && unPoco.plan.seQuedan.length >= 1);
    assert.ok(unPoco.plan.mover.some((x) => /estilo\.safetensors/.test(x.origen)), "los LoRA protegidos entran los primeros");
  });

  it("copia verificada por SHA-256 antes y después; el original SE QUEDA (F1), workflow sigue resolviendo, sin duplicados nuevos", async () => {
    const { ctx, plan } = await planear(1e12);
    const aMover = plan.mover.map((x) => x.origen);
    assert.ok(aMover.every((o) => !/sd15-a-copia|truncado|sd15-peor|roto-oom|vae-wan/.test(o)), "duplicados, incompletos y prescindibles no se consolidan");
    assert.ok(plan.workflowsAfectados.some((w) => /wf\.json/.test(w.ruta)));
    const antes = new Map<string, Buffer>(); for (const o of aMover) antes.set(o, await readFile(o));
    await assert.rejects(() => aplicarConsolidacion(plan, { salida: a.salida, confirmado: false as never, cache: ctx.cache, plataforma: "linux" }), /confirmación/);
    const r = await aplicarConsolidacion(plan, { salida: a.salida, confirmado: true, cache: ctx.cache, plataforma: "linux", id: "cons1" });
    assert.deepEqual(r.fallos, []); assert.equal(r.movidos, plan.mover.length); assert.equal(r.apartados, 0); assert.equal(r.conservados.length, plan.mover.length);
    assert.ok(r.conservados.every((c) => /original conservado; puede apartarse con/.test(c.motivo)));
    for (const it of plan.mover) {
      assert.ok((await readFile(it.destino)).equals(antes.get(it.origen)!), "la copia en D es idéntica");
      assert.ok((await readFile(it.origen)).equals(antes.get(it.origen)!), "el original sigue en su sitio, intacto");
      assert.equal(await existe(`${it.destino}.nexus-tmp`), false);
    }
    assert.equal(await existe(join(carpetaNoUtil(a.U1, "linux"), "01_Duplicados", "estilo.safetensors")), false);
    const man = await leerJson<Manifiesto>(r.manifiesto, null as never);
    assert.equal(man.tipo, "consolidacion"); assert.equal(man.movimientos.length, 0); assert.ok(man.copias!.length === plan.mover.length && man.copias!.every((x) => x.originalConservado && x.sha256));
    // Nuevo inventario con D como ubicación: los modelos están en D y el workflow resuelve.
    const ubic = [...ctx.config.ubicaciones, ub("d", D, 5)];
    await guardarConfiguracion(a.salida, { ...ctx.config, ubicaciones: ubic });
    const despues = await prepararContexto({ salida: a.salida });
    assert.ok(despues.inv.elementos.some((e) => e.ubicacionId === "d" && e.nombre === "estilo.safetensors"));
    const val = revalidarWorkflows(despues.inv.workflows, despues.inv.elementos);
    assert.deepEqual(val.find((v) => /wf\.json/.test(v.ruta))!.rotos, []);
    // Idempotente: repetir (p. ej. tras un corte) detecta el mismo SHA-256 en destino y no falla ni duplica.
    const otra = await aplicarConsolidacion(plan, { salida: a.salida, confirmado: true, cache: ctx.cache, plataforma: "linux", id: "cons1b" });
    assert.deepEqual(otra.fallos, []); assert.equal(otra.movidos, 0); assert.equal(otra.yaConsolidados, plan.mover.length);
    await writeFile(plan.mover[0].destino, "otro contenido"); // un destino DISTINTO nunca se pisa
    const dist = await aplicarConsolidacion(plan, { salida: a.salida, confirmado: true, cache: ctx.cache, plataforma: "linux", id: "cons1c" });
    assert.equal(dist.fallos.length, 1); assert.match(dist.fallos[0].motivo, /DISTINTO/); assert.equal(await readFile(plan.mover[0].destino, "utf8"), "otro contenido");
    await copyFile(plan.mover[0].origen, plan.mover[0].destino);
  });

  it("--apartar-originales: exige confirmación aparte; excluye LoRA y los referenciados; el resto se aparta, se registra «moviendo» antes del rename y es restaurable", async () => {
    await rm(D, { recursive: true, force: true }); await mkdir(D, { recursive: true });
    const { ctx, plan } = await planear(1e12);
    const lora = plan.mover.filter((x) => x.esLora); const refer = plan.mover.find((x) => /sd15-mejor/.test(x.origen))!;
    assert.ok(lora.length >= 1 && lora.every((x) => !x.apartable), "LoRA nunca apartables"); assert.equal(refer.apartable, false, "referenciado por wf.json");
    await assert.rejects(() => aplicarConsolidacion(plan, { salida: a.salida, confirmado: true, apartarOriginales: true, cache: ctx.cache, plataforma: "linux" }), /confirmación explícita aparte/);
    const antes = new Map<string, Buffer>(); for (const it of plan.mover) antes.set(it.origen, await readFile(it.origen));
    const r = await aplicarConsolidacion(plan, { salida: a.salida, confirmado: true, apartarOriginales: true, confirmadoApartar: true, cache: ctx.cache, plataforma: "linux", id: "cons-ap" });
    assert.deepEqual(r.fallos, []);
    const apartables = plan.mover.filter((x) => x.apartable);
    assert.equal(r.apartados, apartables.length); assert.ok(apartables.length >= 1);
    for (const it of plan.mover) assert.equal(await existe(it.origen), !it.apartable, it.origen);
    for (const it of lora) assert.ok(r.conservados.some((c) => c.origen === it.origen && /LoRA/.test(c.motivo)));
    assert.ok(r.conservados.some((c) => c.origen === refer.origen && /Referencias activas/.test(c.motivo)));
    for (const it of apartables) assert.ok(await existe(join(carpetaNoUtil(it.unidadOrigen, "linux"), "01_Duplicados", it.origen.slice(it.unidadOrigen.length))), "original apartado, no borrado");
    const man = await leerJson<Manifiesto>(r.manifiesto, null as never);
    assert.ok(man.movimientos.length === apartables.length && man.movimientos.every((x) => x.copiaEn && x.sha256 && x.estado === "movido"));
    const rest = await restaurar(r.manifiesto);
    assert.equal(rest.restaurados.length, apartables.length); assert.ok(rest.avisos.length > 0);
    for (const it of plan.mover) { assert.ok((await readFile(it.origen)).equals(antes.get(it.origen)!)); assert.ok(await existe(it.destino), "la copia de D no se borra"); }
    // Con el yaml ya apuntando al destino, el referenciado sí es apartable (los LoRA, nunca).
    const ya = await planificarConsolidacion({ elementos: ctx.inv.elementos, clasificaciones: await clasificarContexto(ctx), ubicaciones: ctx.config.ubicaciones, desconectadas: ctx.desconectadas, dependencias: ctx.dep, workflows: ctx.inv.workflows, referencias: ctx.referencias, destinoEnRutas: true, destino: { ruta: D, raizUnidad: D }, reservaBytes: 0, espacioLibre: async () => 1e12, plataforma: "linux" });
    assert.equal(ya.mover.find((x) => /sd15-mejor/.test(x.origen))!.apartable, true); assert.ok(ya.mover.filter((x) => x.esLora).every((x) => !x.apartable));
  });

  it("copia corrupta → no se toca el original y se retira solo el temporal; sin espacio al copiar → se queda", async () => {
    await rm(D, { recursive: true, force: true }); await mkdir(D, { recursive: true });
    const { ctx, plan } = await planear(1e12);
    const corrupta = { ...ioConsolidarReal, copiar: async (de: string, a2: string) => { await copyFile(de, a2); await writeFile(a2, "corrupto"); } };
    const r = await aplicarConsolidacion(plan, { salida: a.salida, confirmado: true, cache: ctx.cache, io: corrupta, plataforma: "linux", id: "cons2" });
    assert.equal(r.movidos, 0); assert.ok(r.fallos.length === plan.mover.length && /Integridad/.test(r.fallos[0].motivo));
    for (const it of plan.mover) { assert.ok(await existe(it.origen)); assert.equal(await existe(`${it.destino}.nexus-tmp`), false); assert.equal(await existe(it.destino), false); }
    const sinEspacio = { ...ioConsolidarReal, espacioLibre: async () => 0 };
    const r2 = await aplicarConsolidacion(plan, { salida: a.salida, confirmado: true, cache: ctx.cache, io: sinEspacio, plataforma: "linux", id: "cons3" });
    assert.equal(r2.movidos, 0); assert.equal(r2.seQuedan.length, plan.mover.length);
  });
});

describe("CLI de extremo a extremo", () => {
  let a: Arbol;
  before(async () => { a = await crearArbol(); await sembrarResultados(a); });
  after(async () => { await rm(a.base, { recursive: true, force: true }); });
  const correr = async (args: string[], confirmar?: boolean) => { const out: string[] = [], err: string[] = []; const cod = await ejecutarCli(args, { out: (t) => out.push(t), err: (t) => err.push(t), plataforma: "linux", ...(confirmar === undefined ? {} : { confirmar: async () => confirmar }) }); return { cod, out: out.join("\n"), err: err.join("\n") }; };

  it("parsea argumentos y rechaza lo desconocido", async () => {
    const p = parsearArgs(["no-util", "--aplicar", "--salida", "x", "--ubicacion", "a", "--ubicacion", "b", "--reanudar"]);
    assert.equal(p.cmd, "no-util"); assert.deepEqual(p.op.get("ubicacion"), ["a", "b"]); assert.ok(p.op.has("reanudar"));
    assert.equal((await correr(["inexistente", "--salida", a.salida])).cod, 2);
    assert.equal((await correr(["no-util", "--salida", a.salida])).cod, 2);
  });

  it("inventario, duplicados, clasificar, rutas e informe producen sus salidas; no-util --plan no mueve; --aplicar sin confirmación no mueve; con --confirmo mueve y restaurar devuelve", async () => {
    const S = ["--salida", a.salida];
    let r = await correr(["inventario", ...S]); assert.equal(r.cod, 0); assert.match(r.out, /incompletos\/dañados\/inseguros: 1/);
    r = await correr(["duplicados", ...S]); assert.match(r.out, /sd15-a/); assert.match(r.out, /SHA-256 calculados/);
    r = await correr(["clasificar", ...S]); assert.match(r.out, /Duplicado: 3/); assert.match(r.out, /Redundante: 1/); assert.match(r.out, /Incompatible: 1/);
    r = await correr(["rutas", ...S]); assert.equal(r.cod, 0); assert.match(await readFile(join(a.salida, "extra_model_paths.yaml"), "utf8"), /loras:/);
    r = await correr(["informe", ...S]); assert.equal(r.cod, 0, r.err);
    const md = await readFile(join(a.salida, "informe.md"), "utf8");
    for (const s of ["## Resumen por categoría", "## Duplicados", "## Integridad", "### Redundante", "## Qué NO está verificado"]) assert.ok(md.includes(s), s);
    assert.ok((await leerJson<{ clasificacion: unknown[] }>(join(a.salida, "informe.json"), null as never)).clasificacion.length > 5);
    assert.ok(await existe(join(a.salida, "evaluaciones.json")));
    r = await correr(["no-util", "--plan", ...S]); assert.equal(r.cod, 0); assert.match(r.out, /5 movimientos/); assert.match(r.out, /BLOQUEADO .*estilo-copia/);
    assert.ok(await existe(join(a.U2, "sd15-peor.safetensors")));
    r = await correr(["no-util", "--aplicar", ...S], false); assert.equal(r.cod, 1); assert.match(r.err, /Sin confirmación/);
    assert.ok(await existe(join(a.U2, "sd15-peor.safetensors")), "sin confirmación no se movió nada");
    r = await correr(["no-util", "--aplicar", "--confirmo", ...S]); assert.equal(r.cod, 0); assert.match(r.out, /Movidos 5/);
    assert.equal(await existe(join(a.U2, "sd15-peor.safetensors")), false);
    const man = /Manifiesto: (\S+)/.exec(r.out)![1];
    r = await correr(["restaurar", man]); assert.equal(r.cod, 0); assert.match(r.out, /Restaurados 5/);
    assert.ok(await existe(join(a.U2, "sd15-peor.safetensors")));
  });

  it("consolidar --plan con poco espacio informa y no mueve; ubicaciones --anadir valida la ruta", async () => {
    const D = join(a.base, "D-cli"); await mkdir(D, { recursive: true });
    const r = await correr(["consolidar", "--plan", "--destino", D, "--espacio-libre-bytes", "5", "--reserva-gb", "0", "--salida", a.salida]);
    assert.equal(r.cod, 0); assert.match(r.out, /0 a copiar/); assert.match(r.out, /SE QUEDA/);
    const m = await correr(["ubicaciones", "--anadir", join(a.base, "no-existe"), "--salida", a.salida]); assert.equal(m.cod, 2);
    const ok = await correr(["ubicaciones", "--anadir", D, "--etiqueta", "Destino", "--salida", a.salida]); assert.equal(ok.cod, 0); assert.match(ok.out, /Añadida/);
  });
});

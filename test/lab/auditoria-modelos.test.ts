// Auditoría de modelos (Bloque M) — inventario multiubicación, integridad, duplicados por etapas, registro, dependencias y rutas de motores.
// Árboles de archivos SINTÉTICOS reales en directorios temporales (cada directorio hace de «unidad»); nada de modelos reales.
import assert from "node:assert/strict";
import { mkdir, readFile, rename, rm, symlink, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { CacheHash } from "../../lib/lab/auditoria-modelos/cache-hash.ts";
import { calcularDependencias, protegidosPorLora } from "../../lib/lab/auditoria-modelos/dependencias.ts";
import { buscarDuplicados } from "../../lib/lab/auditoria-modelos/duplicados.ts";
import { integridadGguf, integridadSafetensors } from "../../lib/lab/auditoria-modelos/integridad.ts";
import { inventariar } from "../../lib/lab/auditoria-modelos/inventario.ts";
import { cargarRegistro, guardarRegistro, reconciliar } from "../../lib/lab/auditoria-modelos/registro.ts";
import { rutasParaMotores } from "../../lib/lab/auditoria-modelos/rutas-motores.ts";
import { prepararContexto } from "../../lib/lab/auditoria-modelos/servicio.ts";
import { anadirUbicacion, CONFIGURACION_VACIA, guardarConfiguracion, ubicacionesSugeridas } from "../../lib/lab/auditoria-modelos/configuracion.ts";
import type { UbicacionAuditoria } from "../../lib/lab/auditoria-modelos/tipos.ts";
import { escanearCarpeta } from "../../lib/lab/importador/escanear.ts";
import { dirTemporal, escribirEn, escribirGgufValido, escribirLoraSdxl, escribirParcial, escribirSd15, escribirSdxl, escribirVae, truncarCopia } from "./auditoria-modelos-ayuda.ts";
import { stat } from "node:fs/promises";

const u = (id: string, ruta: string, prioridad = 10): UbicacionAuditoria => ({ id, ruta, etiqueta: id, prioridad });

describe("integridad estructural", () => {
  let d: string;
  before(async () => { d = await dirTemporal(); });
  after(async () => { await rm(d, { recursive: true, force: true }); });

  it("safetensors completo, truncado (incompleto), con datos de más y con cabecera corrupta (dañado)", async () => {
    const ok = join(d, "ok.safetensors"); await escribirSdxl(ok);
    const tam = (await stat(ok)).size;
    assert.equal((await integridadSafetensors(ok)).estado, "completo");
    const corto = join(d, "corto.safetensors"); await truncarCopia(ok, corto, 0.5, tam);
    const r = await integridadSafetensors(corto);
    assert.equal(r.estado, "incompleto"); assert.match(r.motivo!, /Truncado/); assert.equal(r.esperado, tam);
    const largo = join(d, "largo.safetensors"); await truncarCopia(ok, largo, 1, tam); await escribirEn(largo, tam, Buffer.from("xx"));
    assert.equal((await integridadSafetensors(largo)).estado, "danado");
    const roto = join(d, "roto.safetensors"); await writeFile(roto, Buffer.concat([Buffer.from([20, 0, 0, 0, 0, 0, 0, 0]), Buffer.from("not json at all!!!!!!!")]));
    assert.equal((await integridadSafetensors(roto)).estado, "danado");
    const diminuto = join(d, "mini.safetensors"); await writeFile(diminuto, Buffer.from([1, 2, 3]));
    assert.equal((await integridadSafetensors(diminuto)).estado, "incompleto");
  });

  it("cabecera que declara una forma incoherente con los offsets es dañada", async () => {
    const p = join(d, "forma.safetensors");
    const cab = Buffer.from(JSON.stringify({ x: { dtype: "F16", shape: [10, 10], data_offsets: [0, 10] } }));
    const len = Buffer.alloc(8); len.writeBigUInt64LE(BigInt(cab.length));
    await writeFile(p, Buffer.concat([len, cab, Buffer.alloc(10)]));
    assert.equal((await integridadSafetensors(p)).estado, "danado");
  });

  it("GGUF válido, truncado en los datos y truncado en la cabecera", async () => {
    const g = join(d, "ok.gguf"); await escribirGgufValido(g);
    const tam = (await stat(g)).size;
    const r = await integridadGguf(g);
    assert.equal(r.estado, "completo", r.motivo ?? "");
    const corto = join(d, "corto.gguf"); await truncarCopia(g, corto, 0.99, tam);
    assert.equal((await integridadGguf(corto)).estado, "incompleto");
    const hdr = join(d, "hdr.gguf"); await truncarCopia(g, hdr, 0.3, tam);
    assert.equal((await integridadGguf(hdr)).estado, "incompleto");
    const malo = join(d, "malo.gguf"); await writeFile(malo, Buffer.from("GGUF\x09\x00\x00\x00", "latin1"));
    assert.equal((await integridadGguf(malo)).estado, "danado");
  });
});

describe("inventario multiubicación sin copiar", () => {
  let base: string, A: string, B: string, C: string, tamSdxl: number;
  before(async () => {
    base = await dirTemporal();
    A = join(base, "unidadA", "lora"); B = join(base, "unidadB", "Downloads"); C = join(base, "unidadC", "Forge-Neo", "models");
    for (const x of [A, B, C]) await mkdir(x, { recursive: true });
    await escribirLoraSdxl(join(A, "estilo.safetensors"), "1");
    await escribirSdxl(join(B, "Nexusjutsu", "sdxl-bueno.safetensors"), "1");
    await escribirSd15(join(B, "sd15.safetensors"), "1");
    await escribirSdxl(join(C, "Stable-diffusion", "forge-sdxl.safetensors"), "2");
    await escribirLoraSdxl(join(C, "Lora", "otro-lora.safetensors"), "2");
    await escribirVae(join(C, "VAE", "vae.safetensors"));
    await escribirGgufValido(join(B, "flux.gguf"));
    await truncarCopia(join(B, "Nexusjutsu", "sdxl-bueno.safetensors"), join(B, "truncado.safetensors"), 0.6, (await stat(join(B, "Nexusjutsu", "sdxl-bueno.safetensors"))).size);
    tamSdxl = (await stat(join(B, "Nexusjutsu", "sdxl-bueno.safetensors"))).size;
    await escribirParcial(join(B, "descargando.safetensors.part"));
    await writeFile(join(B, "texto.txt"), "no es un modelo");
  });
  after(async () => { await rm(base, { recursive: true, force: true }); });

  it("recorre tres «unidades», detecta clases, incompletos y .part, y atribuye lo anidado a su ubicación más específica", async () => {
    const ubic = [u("lora", A), u("descargas", B, 20), u("nexus", join(B, "Nexusjutsu"), 15), u("forge", C, 30)];
    const inv = await inventariar({ ubicaciones: ubic });
    const por = new Map(inv.elementos.map((e) => [e.nombre, e]));
    assert.equal(inv.elementos.length, 8, "estilo, sdxl-bueno, sd15, forge-sdxl, otro-lora, vae, flux.gguf, truncado");
    assert.equal(por.get("sdxl-bueno.safetensors")!.ubicacionId, "nexus", "anidado: va a la ubicación más específica y no se cuenta dos veces");
    assert.equal(por.get("sdxl-bueno.safetensors")!.clase, "checkpoint");
    assert.equal(por.get("estilo.safetensors")!.clase, "lora");
    assert.equal(por.get("vae.safetensors")!.clase, "vae");
    assert.equal(por.get("flux.gguf")!.formato, "gguf");
    assert.equal(por.get("truncado.safetensors")!.integridad, "incompleto");
    assert.equal(por.get("sdxl-bueno.safetensors")!.integridad, "completo");
    assert.equal(por.get("sdxl-bueno.safetensors")!.tamano, tamSdxl);
    assert.equal(inv.parciales.length, 1);
    assert.equal(inv.parciales[0].nombreFinalProbable, "descargando.safetensors");
    assert.equal(inv.parciales[0].finalExiste, false);
    assert.ok(!inv.elementos.some((e) => e.nombre.endsWith(".part") || e.nombre === "texto.txt"));
  });

  it("un enlace simbólico a otra «unidad» no se sigue ni cuenta dos veces", async () => {
    await symlink(join(A, "estilo.safetensors"), join(B, "enlace-a-otra-unidad.safetensors"));
    const inv = await inventariar({ ubicaciones: [u("lora", A), u("descargas", B, 20)] });
    assert.equal(inv.elementos.filter((e) => e.nombre === "estilo.safetensors").length, 1);
    assert.ok(!inv.elementos.some((e) => e.nombre === "enlace-a-otra-unidad.safetensors"));
    assert.ok(inv.avisos.some((a) => /Enlace simbólico/.test(a)));
    await rm(join(B, "enlace-a-otra-unidad.safetensors"));
  });

  it("una ubicación ausente figura como desconectada y no rompe el resto", async () => {
    const inv = await inventariar({ ubicaciones: [u("lora", A), u("fuera", join(base, "no-existe"))] });
    assert.deepEqual(inv.desconectadas, ["fuera"]);
    assert.equal(inv.ubicaciones.find((x) => x.id === "fuera")!.estado, "desconectada");
    assert.equal(inv.elementos.length, 1);
  });

  it("sugeridas y añadir: las rutas del usuario son plantillas configurables, no obligatorias", async () => {
    const s = ubicacionesSugeridas("ana");
    assert.ok(s.some((x) => x.ruta === "D:\\lora") && s.some((x) => x.ruta === "C:\\Forge-Neo\\models") && s.some((x) => x.ruta.endsWith("Downloads\\Nexusjutsu")));
    const cfg = { ...CONFIGURACION_VACIA, ubicaciones: [] as UbicacionAuditoria[] };
    assert.equal((await anadirUbicacion(cfg, { ruta: A })).ok, true);
    assert.equal((await anadirUbicacion(cfg, { ruta: A })).ok, false, "repetida");
    assert.equal((await anadirUbicacion(cfg, { ruta: "relativa/ruta" })).ok, false);
    assert.equal((await anadirUbicacion(cfg, { ruta: join(base, "nada") })).ok, false);
  });

  it("dependencias: LoRA→base por familia; las bases de un LoRA quedan protegidas; un LoRA sin base avisa", async () => {
    const inv = await inventariar({ ubicaciones: [u("lora", A), u("descargas", B, 20), u("forge", C, 30)] });
    const dep = calcularDependencias(inv.elementos);
    const lora = inv.elementos.find((e) => e.nombre === "estilo.safetensors")!;
    const bases = dep.get(lora.id)!.requiere.map((r) => inv.elementos.find((e) => e.id === r.id)!.nombre);
    assert.ok(bases.includes("sdxl-bueno.safetensors") && bases.includes("forge-sdxl.safetensors"));
    assert.ok(!bases.includes("sd15.safetensors"));
    const prot = protegidosPorLora(inv.elementos, dep);
    assert.ok(prot.has(lora.id));
    assert.ok(prot.has(inv.elementos.find((e) => e.nombre === "forge-sdxl.safetensors")!.id));
    assert.ok(!prot.has(inv.elementos.find((e) => e.nombre === "sd15.safetensors")!.id));
    const soloLora = calcularDependencias(inv.elementos.filter((e) => e.clase === "lora"));
    assert.ok(soloLora.get(lora.id)!.avisos.some((a) => /Ninguna base/.test(a)));
  });

  it("extra_model_paths.yaml con varias raíces por categoría y argumentos de Forge Neo; excluye incompletos y desconectadas", async () => {
    const ubic = [u("lora", A), u("descargas", B, 20), u("forge", C, 30)];
    const inv = await inventariar({ ubicaciones: ubic });
    const r = rutasParaMotores(ubic, inv.elementos, new Set(), "linux");
    assert.match(r.yamlComfy, new RegExp(`checkpoints: ".*${B.replace(/[/\\]/g, ".")}`), "checkpoint de la unidad B");
    assert.ok(r.yamlComfy.includes(join(C, "Stable-diffusion")) && r.yamlComfy.includes(join(C, "Lora")) && r.yamlComfy.includes(A));
    assert.ok(r.forge.argumentos.some((x) => x.opcion === "--lora-dirs" && x.valores.includes(A) && x.valores.includes(join(C, "Lora"))), "dos raíces de LoRA");
    assert.ok(r.forge.argumentos.some((x) => x.opcion === "--ckpt-dirs"));
    assert.ok(!/truncado/.test(r.yamlComfy));
    const sin = rutasParaMotores(ubic, inv.elementos, new Set(["forge"]), "linux");
    assert.ok(!sin.yamlComfy.includes(C));
  });

  it("NO_UTIL_NEXUSJUTSU queda fuera del escáner de modelos y del importador", async () => {
    const nu = join(A, "NO_UTIL_NEXUSJUTSU", "01_Duplicados");
    await escribirSdxl(join(nu, "apartado.safetensors"), "zz");
    const inv = await inventariar({ ubicaciones: [u("lora", A)] });
    assert.ok(!inv.elementos.some((e) => e.nombre === "apartado.safetensors"));
    const esc = await escanearCarpeta(A, { raices: [A] });
    assert.ok(!esc.archivos.some((x) => x.ruta.includes("NO_UTIL_NEXUSJUTSU")));
    assert.ok(esc.archivos.some((x) => x.ruta.endsWith("estilo.safetensors")));
    await rm(join(A, "NO_UTIL_NEXUSJUTSU"), { recursive: true });
  });
});

describe("duplicados por etapas con caché de hash", () => {
  let d: string;
  before(async () => { d = await dirTemporal(); });
  after(async () => { await rm(d, { recursive: true, force: true }); });

  it("tamaño → hash parcial → SHA-256 solo cuando hace falta; la caché evita recalcular y el mtime la invalida", async () => {
    const L = join(d, "L"); await mkdir(L, { recursive: true });
    await escribirSdxl(join(L, "unico.safetensors"), "unico-con-cabecera-mucho-mas-larga-para-cambiar-el-tamano-del-archivo");
    // Mismo tamaño y misma cabecera, distinto contenido en el centro (el parcial de 1 KB no lo ve): hay que llegar al SHA-256.
    await escribirSdxl(join(L, "gemelo1.safetensors"), "g"); await escribirSdxl(join(L, "gemelo2.safetensors"), "g");
    await escribirEn(join(L, "gemelo2.safetensors"), 1_000_000, Buffer.from("DIFERENTE"));
    // Duplicado real (copia byte a byte).
    await escribirLoraSdxl(join(L, "lora.safetensors"), "d"); await writeFile(join(L, "lora-copia.safetensors"), await readFile(join(L, "lora.safetensors")));
    const inv = await inventariar({ ubicaciones: [u("L", L)] });
    const cache = new CacheHash(join(d, "cache.json"), 1024);
    const r = await buscarDuplicados(inv.elementos, cache);
    assert.equal(r.grupos.length, 1, "solo la copia real");
    assert.deepEqual(r.grupos[0].ids.map((i) => i.split(":")[1]), ["lora-copia.safetensors", "lora.safetensors"]);
    const unico = inv.elementos.find((e) => e.nombre === "unico.safetensors")!;
    assert.equal(unico.hashParcial, null, "tamaño único: ni siquiera se hashea parcialmente");
    assert.equal(unico.sha256, null);
    // gemelos (misma cabecera/tamaño) → parcial igual → SHA distinto; copia → SHA igual. 2 gemelos + 2 copias = 4 SHA completos; el único: 0.
    assert.equal(cache.estadisticas.sha256Calculados, 4);
    assert.equal(cache.estadisticas.parcialesCalculados, 4);
    // Segunda pasada: todo de caché.
    const inv2 = await inventariar({ ubicaciones: [u("L", L)] });
    const cache2 = new CacheHash(join(d, "cache.json"), 1024); await cache2.cargar();
    await buscarDuplicados(inv2.elementos, cache2);
    assert.equal(cache2.estadisticas.sha256Calculados, 0); assert.equal(cache2.estadisticas.sha256DeCache, 4);
    // Cambia el mtime de un archivo: su hash anterior ya no vale.
    const futuro = new Date(Date.now() + 60_000);
    await utimes(join(L, "lora.safetensors"), futuro, futuro);
    const inv3 = await inventariar({ ubicaciones: [u("L", L)] });
    const cache3 = new CacheHash(join(d, "cache.json"), 1024); await cache3.cargar();
    await buscarDuplicados(inv3.elementos, cache3);
    assert.equal(cache3.estadisticas.sha256Calculados, 1);
  });
});

describe("registro y cambios de ubicación", () => {
  let d: string;
  before(async () => { d = await dirTemporal(); });
  after(async () => { await rm(d, { recursive: true, force: true }); });

  it("mismo hash en otra ruta → se actualiza el registro (no es nuevo); ubicación desconectada → no es movimiento ni pérdida", async () => {
    const A = join(d, "A"), B = join(d, "B"); await mkdir(A, { recursive: true }); await mkdir(B, { recursive: true });
    await escribirSdxl(join(A, "modelo.safetensors"), "m"); await escribirLoraSdxl(join(B, "l.safetensors"), "l");
    const ubic = [u("A", A), u("B", B, 20)];
    const cache = new CacheHash(null, 1024);
    let inv = await inventariar({ ubicaciones: ubic });
    const reg = await cargarRegistro(d);
    const r1 = await reconciliar(reg, inv, cache);
    assert.equal(r1.nuevos, 2); assert.equal(r1.cambios.length, 0);
    await guardarRegistro(d, reg);
    // El usuario mueve el modelo de A a B.
    await rename(join(A, "modelo.safetensors"), join(B, "movido.safetensors"));
    inv = await inventariar({ ubicaciones: ubic });
    const reg2 = await cargarRegistro(d);
    const r2 = await reconciliar(reg2, inv, cache);
    assert.equal(r2.cambios.length, 1);
    assert.match(r2.cambios[0].a, /movido\.safetensors$/);
    assert.equal(r2.faltantes.length, 0);
    assert.ok(Object.keys(reg2.modelos).some((k) => k.startsWith("B:movido")) && !Object.keys(reg2.modelos).some((k) => k.startsWith("A:modelo")));
    await guardarRegistro(d, reg2);
    // La unidad B se «desconecta»: sus modelos no son ni faltantes ni «movidos».
    await rename(B, join(d, "B-fuera"));
    inv = await inventariar({ ubicaciones: ubic });
    const reg3 = await cargarRegistro(d);
    const r3 = await reconciliar(reg3, inv, cache);
    assert.equal(r3.desconectados.length, 2); assert.equal(r3.faltantes.length, 0); assert.equal(r3.cambios.length, 0);
  });

  it("prepararContexto integra todo y persiste registro y caché", async () => {
    const A = join(d, "ctx"); await mkdir(A, { recursive: true });
    await escribirSdxl(join(A, "uno.safetensors"), "x");
    const salida = join(d, "salida"); await mkdir(salida, { recursive: true });
    await guardarConfiguracion(salida, { ...CONFIGURACION_VACIA, ubicaciones: [u("ctx", A)] });
    const ctx = await prepararContexto({ salida });
    assert.equal(ctx.inv.elementos.length, 1);
    assert.ok(Object.keys((await cargarRegistro(salida)).modelos).length === 1);
  });
});

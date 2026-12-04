// Pruebas de /modelos (REAL en disco): archivos .safetensors/.gguf/.ckpt creados en una carpeta temporal, escaneo real,
// hash real en segundo plano, duplicados, rechazo de pickle, activar, reinicio y permisos (invitado → 404, también POST).
import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crearServicios, type Servicios } from "../../lib/lab/app/servicios.ts";
import { crearAplicacion } from "../../lib/lab/app/servidor.ts";
import { tablaRecursos } from "../../lib/lab/app/paginas/modelos.ts";

const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));
function safetensors(tensores: Record<string, number[]>, meta?: Record<string, string>): Buffer {
  const h: Record<string, unknown> = {}; if (meta) h.__metadata__ = meta;
  let off = 0;
  for (const [n, shape] of Object.entries(tensores)) { h[n] = { dtype: "F16", shape, data_offsets: [off, off + 2] }; off += 2; }
  const j = Buffer.from(JSON.stringify(h)); const l = Buffer.alloc(8); l.writeBigUInt64LE(BigInt(j.length));
  return Buffer.concat([l, j, Buffer.alloc(off)]);
}
const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const u64 = (n: number) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
const gs = (s: string) => { const b = Buffer.from(s); return Buffer.concat([u64(b.length), b]); };
const ggufMin = () => Buffer.concat([Buffer.from("GGUF"), u32(3), u64(0), u64(1), gs("general.architecture"), u32(8), gs("flux")]);
const LORA = { "lora_unet_input_blocks_4_1_transformer_blocks_1_attn1_to_k.lora_down.weight": [16, 640], "lora_unet_input_blocks_4_1_transformer_blocks_1_attn1_to_k.lora_up.weight": [640, 16], "lora_te1_text_model_encoder_layers_0_self_attn_q_proj.lora_down.weight": [16, 768], "lora_te1_text_model_encoder_layers_0_self_attn_q_proj.lora_up.weight": [768, 16] };

async function entorno() {
  const datos = await mkdtemp(join(tmpdir(), "nx-mod-datos-"));
  const carpeta = await realpath(await mkdtemp(join(tmpdir(), "nx-mod-carpeta-")));
  await mkdir(join(carpeta, "loras"));
  await writeFile(join(carpeta, "loras", "estilo.safetensors"), safetensors(LORA, { ss_base_model_version: "sdxl_base_v1-0" }));
  await writeFile(join(carpeta, "loras", "copia.safetensors"), safetensors(LORA, { ss_base_model_version: "sdxl_base_v1-0" }));
  await writeFile(join(carpeta, "flux-q4.gguf"), ggufMin());
  await writeFile(join(carpeta, "viejo.ckpt"), "PK\x03\x04 pickle falso: nunca se abre");
  await writeFile(join(carpeta, "roto.safetensors"), "no soy safetensors");
  return { datos, carpeta };
}
async function arrancar(datos: string) {
  const s = await crearServicios({ datos, motor: { cacheMs: 0 } });
  const app = crearAplicacion(s, { registro: () => {} });
  const srv = await app.escuchar(0);
  const base = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
  return { s, srv, base, cerrar: () => new Promise<void>((r) => srv.close(() => r())) };
}
async function sesion(s: Servicios, nombre: string, rol: "admin" | "guest") {
  await s.sesiones.crearUsuario({ nombre, rol, contrasena: "contrasena-larga-1" });
  const { token } = await s.sesiones.entrar(nombre, "contrasena-larga-1");
  const csrf = (await s.sesiones.deToken(token))!.csrf;
  return { cookie: `nx_sesion=${encodeURIComponent(token)}`, csrf };
}
type U = { cookie: string; csrf: string };
const get = (base: string, u: U, ruta: string) => fetch(base + ruta, { headers: { cookie: u.cookie }, redirect: "manual" });
const post = (base: string, u: U, ruta: string, datos: Record<string, string | string[]> = {}, csrf: string | null = u.csrf) => {
  const f = new URLSearchParams(); if (csrf !== null) f.set("_csrf", csrf);
  for (const [k, v] of Object.entries(datos)) for (const x of Array.isArray(v) ? v : [v]) f.append(k, x);
  return fetch(base + ruta, { method: "POST", headers: { cookie: u.cookie, "content-type": "application/x-www-form-urlencoded" }, body: f, redirect: "manual" });
};
async function hastaHash(base: string, u: U) {
  const fin = Date.now() + 8000;
  for (;;) {
    const e = (await (await get(base, u, "/api/modelos/estado")).json()) as { activo: boolean; pendientes: number };
    if (!e.activo && e.pendientes === 0) return;
    if (Date.now() > fin) throw new Error("el hash no terminó");
    await espera(30);
  }
}

test("REAL disco: escaneo clasifica, hashea, detecta duplicado, rechaza pickle y cabecera rota", async () => {
  const { datos, carpeta } = await entorno();
  const a = await arrancar(datos);
  try {
    const admin = await sesion(a.s, "admin", "admin");
    // Sin carpeta configurada: error claro, nada se crea.
    assert.equal((await post(a.base, admin, "/modelos/escanear")).status, 303);
    assert.equal((await tablaRecursos(a.s).list()).length, 0);
    await a.s.guardarAjustes({ carpetaModelos: carpeta });
    const r = await post(a.base, admin, "/modelos/escanear");
    assert.equal(r.status, 303);
    await hastaHash(a.base, admin);
    const filas = await tablaRecursos(a.s).list();
    assert.equal(filas.length, 5);
    const por = (n: string) => filas.find((f) => f.nombreArchivo === n)!;
    const lora = por("estilo.safetensors");
    assert.equal(lora.kind, "lora"); assert.equal(lora.architecture, "sdxl"); assert.equal(lora.lora?.rango, 16);
    const esperado = createHash("sha256").update(await readFile(join(carpeta, "loras", "estilo.safetensors"))).digest("hex");
    assert.equal(lora.sha256Calculado, esperado);
    assert.equal(por("copia.safetensors").sha256Calculado, esperado);
    assert.equal(por("flux-q4.gguf").architecture, "flux"); assert.equal(por("flux-q4.gguf").format, "gguf");
    const ckpt = por("viejo.ckpt");
    assert.ok(ckpt.rechazado && /inseguro/i.test(ckpt.rechazado)); assert.equal(ckpt.usage, "incompatible"); assert.equal(ckpt.sha256Calculado, null);
    assert.ok(por("roto.safetensors").rechazado);
    // Lista y ficha con duplicado.
    const html = await (await get(a.base, admin, "/modelos")).text();
    assert.match(html, /estilo/); assert.match(html, /Duplicado/); assert.match(html, /Rechazado/);
    const ficha = await (await get(a.base, admin, `/modelos/${lora.id}`)).text();
    assert.match(ficha, /Mismo contenido/); assert.match(ficha, new RegExp(esperado));
    // Análisis detallado de lib/lab/modelos (relee solo la cabecera; firmas heurísticas declaradas).
    assert.match(ficha, /Análisis detallado \(cabecera\)/); assert.match(ficha, /Precisión/); assert.match(ficha, /heurísticas/);
    assert.doesNotMatch(await (await get(a.base, admin, `/modelos/${ckpt.id}`)).text(), /Análisis detallado/);
    // Activar automático exige licencia; rechazado nunca se activa.
    assert.equal((await post(a.base, admin, `/modelos/${lora.id}/uso`, { destino: "activado-automatico" })).status, 303);
    assert.equal((await tablaRecursos(a.s).get(lora.id))!.usage, "en-evaluacion");
    await post(a.base, admin, `/modelos/${lora.id}/licencia`, { nombre: "Apache-2.0", url: "https://www.apache.org/licenses/LICENSE-2.0", clase: "open", personal: "1", comercial: "yes", excluida: ["KR"] });
    await post(a.base, admin, `/modelos/${lora.id}/uso`, { destino: "activado-automatico" });
    assert.equal((await tablaRecursos(a.s).get(lora.id))!.usage, "activado-automatico");
    await post(a.base, admin, `/modelos/${ckpt.id}/uso`, { destino: "activado-automatico" });
    assert.equal((await tablaRecursos(a.s).get(ckpt.id))!.usage, "incompatible");
    // Verificación contra hash esperado (coincide) y conflicto + prueba.
    await post(a.base, admin, `/modelos/${lora.id}/esperado`, { sha: esperado });
    assert.equal((await tablaRecursos(a.s).get(lora.id))!.inventory, "verificado");
    await post(a.base, admin, `/modelos/${lora.id}/conflicto`, { accion: "añadir", otro: por("flux-q4.gguf").id });
    await post(a.base, admin, `/modelos/${lora.id}/prueba`, { paso: "1", valoracion: "5", peso: "0.8", nota: "<b>ok</b>" });
    const f2 = await (await get(a.base, admin, `/modelos/${lora.id}?arq=flux&region=KR`)).text();
    assert.match(f2, /Incompatible/); assert.match(f2, /&lt;b&gt;ok/); assert.doesNotMatch(f2, /<b>ok/);
  } finally { await a.cerrar(); }
});

test("REAL disco: el catálogo y el estado de uso sobreviven al reinicio; borrar el archivo → faltante al reescanear", async () => {
  const { datos, carpeta } = await entorno();
  let a = await arrancar(datos);
  const admin = await sesion(a.s, "admin", "admin");
  await a.s.guardarAjustes({ carpetaModelos: carpeta });
  await post(a.base, admin, "/modelos/escanear"); await hastaHash(a.base, admin);
  const gguf = (await tablaRecursos(a.s).list()).find((f) => f.nombreArchivo === "flux-q4.gguf")!;
  await post(a.base, admin, `/modelos/${gguf.id}/uso`, { destino: "solo-manual" });
  await a.cerrar();
  a = await arrancar(datos);
  try {
    const admin2 = await sesion(a.s, "otro-admin", "admin");
    const f = await tablaRecursos(a.s).get(gguf.id);
    assert.equal(f!.usage, "solo-manual"); assert.ok(f!.sha256Calculado);
    assert.equal((await tablaRecursos(a.s).list()).length, 5);
    // Reescanear sin cambios no duplica ni pierde el hash.
    await post(a.base, admin2, "/modelos/escanear"); await hastaHash(a.base, admin2);
    assert.equal((await tablaRecursos(a.s).list()).length, 5);
    await rm(join(carpeta, "flux-q4.gguf"));
    await post(a.base, admin2, "/modelos/escanear");
    assert.equal((await tablaRecursos(a.s).get(gguf.id))!.inventory, "faltante");
    assert.match(await (await get(a.base, admin2, `/modelos/${gguf.id}`)).text(), /Faltante/);
    // Quitar del catálogo no borra el archivo de otros.
    const otro = (await tablaRecursos(a.s).list()).find((x) => x.nombreArchivo === "estilo.safetensors")!;
    await post(a.base, admin2, `/modelos/${otro.id}/quitar`);
    assert.equal(await tablaRecursos(a.s).get(otro.id), null);
    assert.ok(await readFile(join(carpeta, "loras", "estilo.safetensors")));
  } finally { await a.cerrar(); }
});

test("REAL: invitado recibe 404 en /modelos (GET y POST); sin sesión redirige; CSRF ausente se rechaza; ruta fuera de carpeta", async () => {
  const { datos, carpeta } = await entorno();
  const a = await arrancar(datos);
  try {
    const admin = await sesion(a.s, "admin", "admin");
    const inv = await sesion(a.s, "invitado", "guest");
    await a.s.guardarAjustes({ carpetaModelos: carpeta });
    for (const ruta of ["/modelos", "/modelos/rec-x", "/api/modelos/estado"]) assert.equal((await get(a.base, inv, ruta)).status, 404, ruta);
    for (const ruta of ["/modelos/escanear", "/modelos/rec-x/uso", "/modelos/rec-x/licencia", "/modelos/rec-x/quitar"]) assert.equal((await post(a.base, inv, ruta, { destino: "desactivado" })).status, 404, ruta);
    assert.equal((await tablaRecursos(a.s).list()).length, 0);
    assert.equal((await fetch(a.base + "/modelos", { redirect: "manual" })).status, 303);
    // CSRF ausente o falso: no escanea.
    assert.equal((await post(a.base, admin, "/modelos/escanear", {}, null)).status, 303);
    assert.equal((await post(a.base, admin, "/modelos/escanear", {}, "falso")).status, 303);
    assert.equal((await tablaRecursos(a.s).list()).length, 0);
    // Ficha inexistente → 404 para admin; datos hostiles se escapan.
    assert.equal((await get(a.base, admin, "/modelos/no-existe")).status, 404);
    await post(a.base, admin, "/modelos/escanear"); await hastaHash(a.base, admin);
    const r = (await tablaRecursos(a.s).list())[0];
    await post(a.base, admin, `/modelos/${r.id}/datos`, { nombre: `<script>alert(1)</script>`, version: "1", kind: "lora", capacidades: "a,b" });
    const h = await (await get(a.base, admin, "/modelos")).text();
    assert.doesNotMatch(h, /<script>alert/); assert.match(h, /&lt;script&gt;/);
    // Un tipo o URL de licencia hostiles se rechazan.
    await post(a.base, admin, `/modelos/${r.id}/licencia`, { nombre: "x", url: "javascript:alert(1)", clase: "open", comercial: "yes" });
    assert.equal((await tablaRecursos(a.s).get(r.id))!.license, null);
  } finally { await a.cerrar(); }
});

test("REAL: carpeta de modelos inexistente o inválida da error y no crea nada", async () => {
  const { datos } = await entorno();
  const a = await arrancar(datos);
  try {
    const admin = await sesion(a.s, "admin", "admin");
    await a.s.guardarAjustes({ carpetaModelos: "relativa/../x" });
    assert.equal((await post(a.base, admin, "/modelos/escanear")).status, 303);
    await a.s.guardarAjustes({ carpetaModelos: join(datos, "no-existe") });
    assert.equal((await post(a.base, admin, "/modelos/escanear")).status, 303);
    assert.equal((await tablaRecursos(a.s).list()).length, 0);
  } finally { await a.cerrar(); }
});

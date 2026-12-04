// Motion Graphics de la aplicación de laboratorio. REAL = ffmpeg/ffprobe y disco reales (sin GPU); SIMULADO = dobles.
// Servidor HTTP real en 127.0.0.1:0, cola persistente real, ejecutores reales de lib/lab/app/ejecutores/motion.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Server } from "node:http";
import { crearAplicacion } from "../../lib/lab/app/servidor.ts";
import { crearServicios, type Servicios } from "../../lib/lab/app/servicios.ts";
import { crearEjecutores } from "../../lib/lab/app/ejecutores/index.ts";
import { ejecutoresMotion, normalizarParametros } from "../../lib/lab/app/ejecutores/motion.ts";
import { probeVideo, nodeExec } from "../../lib/lab/video/ffmpeg.ts";
import { esperarCondicion } from "./ayudantes/esperar.ts";

type Sesion = { cookie: string; csrf: string; id: string };
type Entorno = { dir: string; s: Servicios; server: Server; base: string; cerrar(): Promise<void> };

async function entorno(dir?: string, opciones: Parameters<typeof crearServicios>[0]["ejecutores"] = crearEjecutores): Promise<Entorno> {
  const carpeta = dir ?? (await mkdtemp(join(tmpdir(), "nx-motion-")));
  const s = await crearServicios({ datos: carpeta, ejecutores: opciones });
  await s.arrancar();
  const app = crearAplicacion(s, { registro: () => {} });
  const server = await app.escuchar(0);
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  return { dir: carpeta, s, server, base, async cerrar() { server.close(); await s.trabajos.detener(); } };
}
async function entrar(e: Entorno, nombre: string, rol: "admin" | "guest"): Promise<Sesion> {
  if (!(await e.s.sesiones.listar()).some((u) => u.nombre === nombre)) await e.s.sesiones.crearUsuario({ nombre, rol, contrasena: "contrasena-larga-1" });
  const { token } = await e.s.sesiones.entrar(nombre, "contrasena-larga-1");
  const d = await e.s.sesiones.deToken(token);
  return { cookie: `nx_sesion=${token}`, csrf: d!.csrf, id: nombre };
}
const pedir = (e: Entorno, u: Sesion | null, ruta: string, o: { cuerpo?: Record<string, string>; sinCsrf?: boolean } = {}) =>
  fetch(e.base + ruta, {
    method: o.cuerpo ? "POST" : "GET", redirect: "manual",
    headers: { ...(u ? { cookie: u.cookie } : {}), ...(o.cuerpo ? { "content-type": "application/x-www-form-urlencoded" } : {}) },
    body: o.cuerpo ? new URLSearchParams({ ...(o.sinCsrf || !u ? {} : { _csrf: u.csrf }), ...o.cuerpo }) : undefined,
  });
async function subir(e: Entorno, u: Sesion, nombre: string, datos: Uint8Array): Promise<string> {
  const r = await fetch(`${e.base}/api/subidas`, { method: "POST", headers: { cookie: u.cookie, "x-csrf": u.csrf, "x-nombre": nombre }, body: Buffer.from(datos) });
  assert.equal(r.status, 201);
  return ((await r.json()) as { id: string }).id;
}
async function esperar(e: Entorno, id: string, estados: string[], ms = 120_000) {
  const fin = Date.now() + ms;
  for (;;) {
    const t = (await e.s.almacenes.trabajos.get(id))!;
    if (estados.includes(t.estado)) return t;
    if (Date.now() > fin) throw new Error(`Tiempo agotado esperando ${estados}: estado ${t.estado} ${t.mensaje}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}
const ultimo = async (e: Entorno, tipo: string) => (await e.s.almacenes.trabajos.list()).filter((t) => t.tipo === tipo).sort((a, b) => b.queuedAt.localeCompare(a.queuedAt))[0];

const FORM_HISTORIA = { titulo: "Prueba", plantilla: "cuento", formato: "9:16", calidad: "borrador", personajes: "Luna\nNico #FFC857", guion: "# Inicio\nnarrador: Hola mundo.\nLuna: ¿Quién anda ahí?\n---\nNico: Soy yo.", subtitulos: "", transicion: "", fps: "12", pausa: "0.3" };
const FORM_PUB = { marca: "Aurora", producto: "Café", eslogan: "", oferta: "-30%", precio: "9.9", precioAnterior: "", moneda: "€", cta: "Pídelo", tarjetaTexto: "", tarjetaSub: "", plantilla: "impacto", formato: "1:1", calidad: "borrador", d1: "1", d2: "1", d3: "1", transicion: "", fps: "12" };
const FORM_CREATIVA = { frase: "Mueve el ritmo", formato: "1:1", calidad: "borrador", duracion: "2", fps: "12", preset: "", estilo: "", paleta: "", bpm: "", ppp: "1", formasN: "2", semilla: "" };

async function png(dir: string): Promise<Uint8Array> {
  const f = join(dir, "logo.png");
  execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "color=c=red:s=64x64:d=0.1", "-frames:v", "1", f]);
  return new Uint8Array(await readFile(f));
}
async function wav(dir: string, seg = 1): Promise<Uint8Array> {
  const f = join(dir, "musica.wav");
  execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", `sine=frequency=440:duration=${seg}`, f]);
  return new Uint8Array(await readFile(f));
}
async function sonda(ruta: string) { return probeVideo(nodeExec, ruta, "ffprobe"); }

for (const [h, tipo, form, pideSalida] of [
  ["historias", "motion-historias", FORM_HISTORIA, ["motion.mp4", "poster.png", "voces.json"]],
  ["publicidad", "motion-publicidad", FORM_PUB, ["motion.mp4", "poster.png"]],
  ["creativa", "motion-creativa", FORM_CREATIVA, ["motion.mp4", "poster.png"]],
] as const) {
  test(`REAL: ${h} — GET, plan, render por la cola completa, ffprobe y «Mis generaciones»`, async () => {
    const e = await entorno();
    try {
      const u = await entrar(e, "ana", "admin");
      const pag = await (await pedir(e, u, `/motion-graphics/${h}`)).text();
      assert.match(pag, /Vista previa del plan/);
      assert.match(pag, /name="_csrf"/);
      assert.match(pag, /Paletas y contraste/);
      const plan = await pedir(e, u, `/motion-graphics/${h}/plan`, { cuerpo: form });
      assert.equal(plan.status, 200);
      const ptxt = await plan.text();
      assert.match(ptxt, /Vista previa del plan/);
      assert.match(ptxt, /Zona segura/);
      if (h === "historias") assert.match(ptxt, /pendiente-de-tts/);
      assert.equal((await e.s.almacenes.trabajos.list()).length, 0, "el plan no encola nada");
      const r = await pedir(e, u, `/motion-graphics/${h}/renderizar`, { cuerpo: form });
      assert.equal(r.status, 303);
      const t0 = await ultimo(e, tipo);
      const t = await esperar(e, t0.id, ["completado", "fallido", "pendiente-validacion"]);
      assert.equal(t.estado, "completado", t.mensaje ?? "");
      for (const n of pideSalida) assert.ok(t.salidas.some((s) => s.nombre === n), `falta ${n}`);
      const mp4 = await e.s.trabajos.rutaSalida({ id: u.id, rol: "admin" }, t.id, "motion.mp4");
      const info = await sonda(mp4.ruta);
      assert.equal(info.hasAudio, true);
      assert.ok(info.durationSec > 1);
      assert.equal(info.width, h === "historias" ? 540 : 540);
      const descarga = await pedir(e, u, `/motion-graphics/salida/${t.id}/motion.mp4`);
      assert.equal(descarga.status, 200);
      assert.equal(descarga.headers.get("content-type"), "video/mp4");
      const poster = await pedir(e, u, `/motion-graphics/salida/${t.id}/poster.png`);
      assert.equal(Buffer.from(await poster.arrayBuffer()).subarray(1, 4).toString(), "PNG");
      // El elemento se crea después de marcar «completado» (alCompletar): se espera a la condición, no un tiempo fijo.
      const final = await esperarCondicion("elemento creado en Mis generaciones", async () => { const x = (await e.s.almacenes.trabajos.get(t.id))!; return x.elementoId ? x : null; });
      const el = (await e.s.almacenes.elementos.list()).find((x) => x.id === final.elementoId)!;
      assert.equal((el as { ownerId?: string }).ownerId, u.id);
      const otra = await pedir(e, u, `/motion-graphics/${h}`);
      assert.match(await otra.text(), /<video/);
    } finally { await e.cerrar(); await rm(e.dir, { recursive: true, force: true }); }
  });
}

test("REAL: publicidad con las tres variantes, logotipo propio y música subidos", async () => {
  const e = await entorno();
  try {
    const u = await entrar(e, "ana", "admin");
    const logo = await subir(e, u, "logo.png", await png(e.dir));
    const musica = await subir(e, u, "m.wav", await wav(e.dir));
    await pedir(e, u, "/motion-graphics/publicidad/renderizar", { cuerpo: { ...FORM_PUB, variantes: "1", logotipoId: logo, musicaId: musica } });
    const t = await esperar(e, (await ultimo(e, "motion-publicidad")).id, ["completado", "fallido", "pendiente-validacion"]);
    assert.equal(t.estado, "completado", t.mensaje ?? "");
    const dims: Record<string, [number, number]> = { "motion-9x16.mp4": [540, 960], "motion-1x1.mp4": [540, 540], "motion-16x9.mp4": [960, 540] };
    for (const [n, [w, hh]] of Object.entries(dims)) {
      const info = await sonda((await e.s.trabajos.rutaSalida({ id: u.id, rol: "admin" }, t.id, n)).ruta);
      assert.deepEqual([info.width, info.height], [w, hh]);
      assert.equal(info.hasAudio, true);
    }
  } finally { await e.cerrar(); await rm(e.dir, { recursive: true, force: true }); }
});

test("REAL: cancelar un render en curso mata ffmpeg y deja el trabajo «cancelado»", async () => {
  const e = await entorno();
  try {
    const u = await entrar(e, "ana", "admin");
    // Render largo (final, 1080p, muchas palabras) para dar tiempo a cancelar.
    await pedir(e, u, "/motion-graphics/creativa/renderizar", { cuerpo: { ...FORM_CREATIVA, calidad: "final", formato: "9:16", duracion: "60", fps: "30", frase: "uno dos tres cuatro cinco seis siete ocho" } });
    const id = (await ultimo(e, "motion-creativa")).id;
    await esperar(e, id, ["ejecutando"]);
    // Se cancela con ffmpeg realmente en marcha (condición), no tras un tiempo fijo.
    const contar = () => Number(execFileSync("sh", ["-c", `ps -eo args | grep -c "[f]fmpeg.*${id}" || true`]).toString().trim());
    await esperarCondicion("ffmpeg del trabajo en marcha", async () => contar() > 0, 30_000);
    const r = await pedir(e, u, `/motion-graphics/trabajos/${id}/cancelar`, { cuerpo: {} });
    assert.equal(r.status, 303);
    const t = await esperar(e, id, ["cancelado", "completado", "fallido"], 30_000);
    assert.equal(t.estado, "cancelado");
    await esperarCondicion("no queda ffmpeg del trabajo", async () => contar() === 0, 30_000, 100);
  } finally { await e.cerrar(); await rm(e.dir, { recursive: true, force: true }); }
});

test("REAL: reinicio a mitad — un trabajo «ejecutando» al caer se reanuda y termina", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nx-motion-rei-"));
  let e = await entorno(dir);
  const u = await entrar(e, "ana", "admin");
  await pedir(e, u, "/motion-graphics/creativa/renderizar", { cuerpo: { ...FORM_CREATIVA, calidad: "final", formato: "9:16", duracion: "60", fps: "30", frase: "uno dos tres cuatro cinco seis" } });
  const id = (await ultimo(e, "motion-creativa")).id;
  await esperar(e, id, ["ejecutando"]);
  // Caída (como un kill -9): detener() no marca nada como cancelado, el trabajo queda «ejecutando» en disco.
  const tabla = join(dir, "tablas", "trabajos.json");
  await e.cerrar();
  // Causa de la inestabilidad: el ejecutor escribe el progreso sin esperar (`void actualizar(...)`) y detener() no espera esas
  // escrituras; bajo carga una escritura atrasada de la instancia vieja aterrizaba DESPUÉS de reescribir la tabla aquí,
  // restauraba el render de 60 s a 1080p y la reanudación tardaba más que el límite. Una escritura awaited por la misma cola
  // serializada garantiza que todas las anteriores ya están en disco antes de leer y modificar la tabla.
  await e.s.almacenes.trabajos.update(id, {});
  const caido = await readFile(tabla, "utf8");
  assert.match(caido, /"ejecutando"/);
  // Se vuelve a pedir un render corto para que la reanudación sea rápida: se cambia el trabajo caído por parámetros cortos.
  const filas = JSON.parse(caido) as unknown;
  const lista = (Array.isArray(filas) ? filas : (filas as { filas?: unknown[] }).filas ?? []) as { id: string; parametros: { entrada: { duracionSec?: number }; calidad: string } }[];
  const f = lista.find((x) => x.id === id)!;
  f.parametros.calidad = "borrador"; f.parametros.entrada.duracionSec = 2;
  await writeFile(tabla, JSON.stringify(Array.isArray(filas) ? lista : { ...(filas as object), filas: lista }));
  e = await entorno(dir);
  try {
    const t = await esperar(e, id, ["completado", "fallido", "cancelado"]);
    assert.equal(t.estado, "completado", t.mensaje ?? "");
    assert.ok(t.intentos >= 2, "se reintentó tras el reinicio");
    const info = await sonda((await e.s.trabajos.rutaSalida({ id: "ana", rol: "admin" }, id, "motion.mp4")).ruta);
    assert.ok(info.durationSec >= 1.5);
  } finally { await e.cerrar(); await rm(dir, { recursive: true, force: true }); }
});

test("REAL: permisos, CSRF y datos hostiles", async () => {
  const e = await entorno();
  try {
    const ana = await entrar(e, "ana", "admin");
    const beto = await entrar(e, "beto", "guest");
    // Sin sesión → redirige a entrar; sin CSRF → rechazado y sin trabajo.
    assert.equal((await pedir(e, null, "/motion-graphics/historias")).status, 303);
    const sin = await pedir(e, ana, "/motion-graphics/historias/renderizar", { cuerpo: FORM_HISTORIA, sinCsrf: true });
    assert.equal(sin.status, 303);
    assert.equal((await e.s.almacenes.trabajos.list()).length, 0);
    // Invitado puede usar la herramienta.
    assert.equal((await pedir(e, beto, "/motion-graphics")).status, 200);
    // Logotipo ajeno → no encontrado y sin trabajo.
    const logoAna = await subir(e, ana, "logo.png", await png(e.dir));
    const r = await pedir(e, beto, "/motion-graphics/publicidad/renderizar", { cuerpo: { ...FORM_PUB, logotipoId: logoAna } });
    assert.equal(r.status, 303);
    assert.equal((await e.s.almacenes.trabajos.list()).length, 0);
    // Música que en realidad es una imagen → error 400.
    const rr = await pedir(e, ana, "/motion-graphics/historias/renderizar", { cuerpo: { ...FORM_HISTORIA, musicaId: logoAna } });
    assert.equal(rr.status, 400);
    assert.match(await rr.text(), /debe ser audio/);
    // Texto enorme y HTML hostil: se acota/escapa, no revienta.
    const enorme = "x".repeat(19000);
    const rh = await pedir(e, ana, "/motion-graphics/historias/plan", { cuerpo: { ...FORM_HISTORIA, titulo: "<script>alert(1)</script>", guion: `narrador: ${enorme}` } });
    const txt = await rh.text();
    assert.ok(!txt.includes("<script>alert(1)</script>"));
    const muchas = Array.from({ length: 60 }, (_, i) => `narrador: línea ${i}`).join("\n---\n");
    const rm2 = await pedir(e, ana, "/motion-graphics/historias/plan", { cuerpo: { ...FORM_HISTORIA, guion: muchas } });
    assert.equal(rm2.status, 400);
    assert.match(await rm2.text(), /demasiadas escenas/);
    assert.equal((await e.s.almacenes.trabajos.list()).length, 0);
    // Trabajo de ana: beto no lo ve, no lo cancela, no descarga sus salidas.
    await pedir(e, ana, "/motion-graphics/creativa/renderizar", { cuerpo: FORM_CREATIVA });
    const t = await esperar(e, (await ultimo(e, "motion-creativa")).id, ["completado", "fallido"]);
    assert.equal(t.estado, "completado", t.mensaje ?? "");
    assert.equal((await pedir(e, beto, `/motion-graphics/salida/${t.id}/motion.mp4`)).status, 404);
    assert.equal((await pedir(e, beto, `/motion-graphics/salida/${t.id}/../x`)).status, 404);
    await pedir(e, beto, `/motion-graphics/trabajos/${t.id}/reintentar`, { cuerpo: {} });
    assert.equal((await e.s.almacenes.trabajos.get(t.id))!.estado, "completado");
    assert.ok(!(await (await pedir(e, beto, "/motion-graphics/creativa")).text()).includes(t.id));
    assert.equal((await pedir(e, ana, `/motion-graphics/salida/${t.id}/motion.mp4`)).status, 200);
    // Parámetros hostiles directos a la cola (API de servicios).
    assert.throws(() => normalizarParametros("publicidad", { entrada: { marca: "a", producto: "b", cta: "c", precio: 1 }, logotipoId: "../../etc/passwd" }), /logotipo/);
  } finally { await e.cerrar(); await rm(e.dir, { recursive: true, force: true }); }
});

test("SIMULADO: sin ffmpeg o sin fuente el trabajo queda «pendiente-validacion» con motivo (no se simula)", async () => {
  // Sin fuente (doble de findFont).
  const e = await entorno(undefined, (c) => ejecutoresMotion(c, { buscarFuente: async () => null }));
  try {
    const u = await entrar(e, "ana", "admin");
    await pedir(e, u, "/motion-graphics/creativa/renderizar", { cuerpo: FORM_CREATIVA });
    const t = await esperar(e, (await ultimo(e, "motion-creativa")).id, ["pendiente-validacion", "completado", "fallido"]);
    assert.equal(t.estado, "pendiente-validacion");
    assert.match(t.mensaje ?? "", /fuente/);
    const pag = await (await pedir(e, u, "/motion-graphics/creativa")).text();
    assert.match(pag, /Pendiente de validación/);
    assert.match(pag, /Reintentar/);
  } finally { await e.cerrar(); await rm(e.dir, { recursive: true, force: true }); }
  // Sin ffmpeg (doble del comprobador del motor).
  const dir = await mkdtemp(join(tmpdir(), "nx-motion-sinff-"));
  const s = await crearServicios({ datos: dir, ejecutores: crearEjecutores, motor: { exec: async () => ({ stdout: "", stderr: "no", code: 127 }), cacheMs: 0 } });
  try {
    const d = await s.trabajos.disponibilidad();
    assert.match(d["motion-historias"] ?? "", /ffmpeg/);
  } finally { await s.trabajos.detener(); await rm(dir, { recursive: true, force: true }); }
});

test("REAL: índice con las tres herramientas y aviso honesto de voces; páginas sin JS en línea", async () => {
  const e = await entorno();
  try {
    const u = await entrar(e, "ana", "admin");
    const t = await (await pedir(e, u, "/motion-graphics")).text();
    for (const n of ["Historias animadas", "Publicidad animada", "Animación creativa", "pendiente-de-tts"]) assert.match(t, new RegExp(n));
    for (const h of ["historias", "publicidad", "creativa"]) {
      const p = await pedir(e, u, `/motion-graphics/${h}`);
      assert.equal(p.status, 200);
      const x = await p.text();
      assert.ok(!/ on[a-z]+=/.test(x), "sin manejadores en línea");
      assert.match(x, /\/estatico\/motion\.css/);
    }
    assert.equal((await pedir(e, u, "/estatico/motion.css")).status, 200);
    assert.equal((await pedir(e, u, "/estatico/motion.js")).status, 200);
  } finally { await e.cerrar(); await rm(e.dir, { recursive: true, force: true }); }
});

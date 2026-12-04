// Ejecutor «motion-flujo». PURO (traducción) + REAL (servidor HTTP en 127.0.0.1:0, cola persistente en disco, ffmpeg/ffprobe reales, sin GPU).
// No se prueba ninguna voz ni IA: esos nodos deben salir «bloqueado» con su motivo y no producir nada.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Server } from "node:http";
import { crearAplicacion } from "../../lib/lab/app/servidor.ts";
import { crearServicios, type Servicios } from "../../lib/lab/app/servicios.ts";
import { crearEjecutores } from "../../lib/lab/app/ejecutores/index.ts";
import { TIPO_FLUJO, tablaFlujos } from "../../lib/lab/app/ejecutores/motion-flujo.ts";
import { clasificarTipo } from "../../lib/lab/app/nucleo/recursos.ts";
import { probeVideo, nodeExec } from "../../lib/lab/video/ffmpeg.ts";
import { esperarCondicion } from "./ayudantes/esperar.ts";
import { PUBLICA_EN_REDES, TIPOS_NODO, parsearGuionHistoria, parsearGuionPublicidad, parsearPersonajes, planificar, proponerFlujo, traducirFlujo } from "../../lib/lab/motion/flujos/index.ts";

const prop = (descripcion: string, herramienta: "historias" | "publicidad" | "creativa") => proponerFlujo({ descripcion, herramienta, id: "t", creadoEn: "2026-12-04T00:00:00Z" });

test("traducción: historias con voz e imágenes IA → voz/IA bloqueados con motivo, render de Historias con escenas del guion", () => {
  const { flujo } = prop("Un cuento de noche sobre un zorro y la luna, vertical para TikTok, con voz narrada, imágenes con IA y subtítulos.", "historias");
  const tr = traducirFlujo(flujo);
  const estado = (id: string) => tr.pasos.find((p) => p.id === id)!;
  assert.equal(estado("voz").estado, "bloqueado");
  assert.match(estado("voz").detalle, /motor local no disponible/);
  assert.equal(estado("imagenes").estado, "bloqueado");
  assert.equal(estado("animacion").estado, "ejecutado");
  assert.equal(estado("subtitulos").estado, "ejecutado");
  assert.ok(tr.render);
  assert.equal(tr.render!.herramienta, "historias");
  assert.equal(tr.render!.parametros.entrada.formato, "9:16");
  assert.equal(tr.render!.parametros.entrada.plantilla, "noche");
  assert.ok(tr.avisos.some((a) => /sin voz sintética/.test(a)));
  assert.deepEqual(tr.problemas, []);
  assert.equal(PUBLICA_EN_REDES, false);
  assert.ok(!TIPOS_NODO.some((t) => /publi|subir|enviar/i.test(t.id)), "ningún tipo de nodo publica");
});

test("traducción: guion de Historias (escenas, personajes, texto largo) y personajes", () => {
  const per = parsearPersonajes("Luna #ffc857\nNarrador\nÁlvaro\nLuna");
  assert.deepEqual(per.personajes.map((p) => p.id), ["luna", "alvaro"]);
  assert.equal(per.personajes[0].color, "#ffc857");
  assert.match(per.avisos.join(" "), /repetido/);
  const g = parsearGuionHistoria(`# Inicio\nnarrador: Hola.\nLuna: ¿Quién?\n---\nSuelto sin personaje\nFantasma: boo\n${"palabra ".repeat(120)}`, ["luna"]);
  assert.equal(g.escenas.length, 2);
  assert.equal(g.escenas[0].titulo, "Inicio");
  assert.equal(g.escenas[0].lineas[1].personaje, "luna");
  assert.equal(g.escenas[1].lineas[0].personaje, "narrador");
  assert.ok(g.escenas[1].lineas.every((l) => l.texto.length <= 380));
  assert.match(g.problemas.join(" "), /«Fantasma»/);
});

test("traducción: publicidad exige datos reales y los lee del guion; creativa usa la frase", () => {
  const pub = traducirFlujo(prop("Anuncio de unas zapatillas en verano, formato cuadrado.", "publicidad").flujo);
  assert.ok(pub.render);
  assert.match(pub.problemas.join(" "), /Faltan datos de la publicidad: marca, producto, precio, cta/);
  const ok = parsearGuionPublicidad("Marca: Aurora\nproducto: Café\nPrecio: 9,90 €\nprecio anterior: 12\nCTA: Pídelo\nlinea suelta: ignorada");
  assert.deepEqual(ok.faltan, []);
  assert.equal(ok.entrada.precio, 9.9);
  assert.equal(ok.entrada.precioAnterior, 12);
  const cre = traducirFlujo(prop("Mueve el ritmo ahora mismo", "creativa").flujo);
  assert.deepEqual(cre.render!.parametros.entrada.palabras, ["Mueve", "el", "ritmo", "ahora", "mismo"]);
  assert.equal(cre.render!.parametros.entrada.preset, "pulso");
});

test("traducción: sin «Animación 2D» listo no hay render (motivo) y un flujo bloqueado entero no ejecuta nada", () => {
  const { flujo } = prop("Un cuento breve", "historias");
  const sin = { ...flujo, nodos: flujo.nodos.map((n) => (n.tipo === "animacion-2d" ? { ...n, parametros: { formato: "4:3" } } : n)) };
  const tr = traducirFlujo(sin, planificar(sin));
  assert.equal(tr.render, null);
  assert.match(tr.motivoSinRender ?? "", /bloqueado/);
  assert.equal(tr.pasos.find((p) => p.id === "animacion")!.estado, "bloqueado");
});

test("clasificación: motion-flujo es ligero (render ffmpeg en CPU, como motion-historias)", () => {
  assert.equal(clasificarTipo(TIPO_FLUJO).clase, "ligero");
  assert.equal(clasificarTipo("motion-historias").clase, "ligero");
  assert.equal(clasificarTipo("crear-video").clase, "pesado");
});

type Sesion = { cookie: string; csrf: string; id: string };
type Entorno = { dir: string; s: Servicios; server: Server; base: string; cerrar(): Promise<void> };
async function entorno(): Promise<Entorno> {
  const dir = await mkdtemp(join(tmpdir(), "nx-flujo-ej-"));
  const s = await crearServicios({ datos: dir, ejecutores: crearEjecutores });
  await s.arrancar();
  const server = await crearAplicacion(s, { registro: () => {} }).escuchar(0);
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  return { dir, s, server, base, async cerrar() { server.close(); await s.trabajos.detener(); await rm(dir, { recursive: true, force: true }); } };
}
async function entrar(e: Entorno, nombre: string, rol: "admin" | "guest"): Promise<Sesion> {
  const u = await e.s.sesiones.crearUsuario({ nombre, rol, contrasena: "contrasena-larga-1" });
  const { token } = await e.s.sesiones.entrar(nombre, "contrasena-larga-1");
  return { cookie: `nx_sesion=${token}`, csrf: (await e.s.sesiones.deToken(token))!.csrf, id: u.id };
}
const pedir = (e: Entorno, u: Sesion | null, ruta: string, cuerpo?: Record<string, string>) =>
  fetch(e.base + ruta, { method: cuerpo ? "POST" : "GET", redirect: "manual", headers: { ...(u ? { cookie: u.cookie } : {}), ...(cuerpo ? { "content-type": "application/x-www-form-urlencoded" } : {}) },
    body: cuerpo ? new URLSearchParams({ ...(u ? { _csrf: u.csrf } : {}), ...cuerpo }) : undefined });
const B = "/motion-graphics/automatizacion";
async function guardar(e: Entorno, u: Sesion, descripcion: string, herramienta: string): Promise<string> {
  const r = await pedir(e, u, `${B}/guardar`, { descripcion, herramienta, nombre: "Flujo de prueba" });
  assert.equal(r.status, 303);
  return /\/flujo\/([\w-]+)/.exec(r.headers.get("location") ?? "")![1];
}
async function esperar(e: Entorno, id: string) {
  const fin = Date.now() + 120_000;
  for (;;) {
    const t = (await e.s.almacenes.trabajos.get(id))!;
    if (["completado", "fallido", "cancelado", "pendiente-validacion"].includes(t.estado)) return t;
    if (Date.now() > fin) throw new Error(`Tiempo agotado: ${t.estado}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}
const trabajosFlujo = async (e: Entorno) => (await e.s.almacenes.trabajos.list()).filter((t) => t.tipo === TIPO_FLUJO);

test("REAL: «Ejecutar flujo» renderiza con ffmpeg los nodos listos, informa los bloqueados y deja metadatos de texto", async () => {
  const e = await entorno();
  try {
    const ana = await entrar(e, "ana", "admin");
    const id = await guardar(e, ana, "Un cuento corto de noche sobre un zorro, con voz narrada, imágenes con IA y títulos para redes.", "historias");
    const detalle = await (await pedir(e, ana, `${B}/flujo/${id}`)).text();
    assert.match(detalle, /Ejecutar flujo/);
    const r = await pedir(e, ana, `${B}/flujo/${id}/ejecutar`, {});
    assert.equal(r.status, 303);
    assert.match(r.headers.get("location") ?? "", /^\/motion-graphics$/);
    const [cola] = await trabajosFlujo(e);
    assert.ok(cola, "se encoló un trabajo motion-flujo");
    assert.equal(cola.ownerId, ana.id);
    const t = await esperar(e, cola.id);
    assert.equal(t.estado, "completado", t.mensaje ?? "");
    const nombres = t.salidas.map((s) => s.nombre);
    for (const n of ["motion.mp4", "poster.png", "voces.json", "metadatos.json", "informe-flujo.json"]) assert.ok(nombres.includes(n), `falta ${n}: ${nombres}`);
    const dirT = join(e.dir, "salidas", ana.id, t.id);
    const info = await probeVideo(nodeExec, join(dirT, "motion.mp4"), "ffprobe");
    assert.ok(info.durationSec > 1, "vídeo real con duración");
    assert.ok(info.height > info.width, "vertical (9:16) por «vertical para TikTok»");
    const informe = JSON.parse(await readFile(join(dirT, "informe-flujo.json"), "utf8")) as { publica: boolean; nodos: { id: string; estado: string; detalle: string }[] };
    assert.equal(informe.publica, false);
    const por = (n: string) => informe.nodos.find((x) => x.id === n)!;
    assert.equal(por("voz").estado, "bloqueado");
    assert.match(por("voz").detalle, /TTS|motor local/);
    assert.equal(por("imagenes").estado, "bloqueado");
    assert.equal(por("animacion").estado, "ejecutado");
    assert.equal(por("metadatos").estado, "ejecutado");
    const meta = JSON.parse(await readFile(join(dirT, "metadatos.json"), "utf8")) as { titulos: string[]; aviso: string };
    assert.ok(meta.titulos.length >= 1 && /no se publica/.test(meta.aviso));
    // El elemento se crea después de marcar «completado» (alCompletar): se espera a la condición, no se lee de inmediato.
    await esperarCondicion("aparece en Mis generaciones (elementoId)", async () => (await e.s.almacenes.trabajos.get(t.id))?.elementoId);
    assert.match(await (await pedir(e, ana, "/motion-graphics")).text(), /Flujo: Flujo de prueba/);
  } finally { await e.cerrar(); }
});

test("REAL: solo el dueño ejecuta; un trabajo con el flujo ajeno o inexistente falla sin renderizar", async () => {
  const e = await entorno();
  try {
    const ana = await entrar(e, "ana", "admin");
    const beto = await entrar(e, "beto", "guest");
    const id = await guardar(e, ana, "Un cuento corto de noche sobre un zorro", "historias");
    const ajena = await pedir(e, beto, `${B}/flujo/${id}/ejecutar`, {}); // la app responde a lo ajeno con redirección (convención de la app), sin hacer nada
    assert.notEqual(ajena.status, 200);
    assert.ok([303, 404].includes(ajena.status));
    assert.equal((await trabajosFlujo(e)).length, 0);
    assert.notEqual((await pedir(e, ana, `${B}/flujo/${id}/ejecutar`)).status, 200, "GET no ejecuta");
    assert.equal((await pedir(e, null, `${B}/flujo/${id}/ejecutar`, {})).status, 303, "sin sesión no entra");
    assert.equal((await trabajosFlujo(e)).length, 0);
    // Defensa en profundidad: aunque alguien encolara el trabajo por otra vía, el ejecutor compara el dueño.
    const ajeno = await e.s.trabajos.encolar({ id: beto.id, rol: "guest" }, { tipo: TIPO_FLUJO, titulo: "Intento ajeno", parametros: { flujoId: id } });
    const t = await esperar(e, ajeno.id);
    assert.equal(t.estado, "fallido");
    assert.match(t.mensaje ?? "", /Flujo no encontrado/);
    assert.deepEqual(t.salidas, []);
    const huerfano = await e.s.trabajos.encolar({ id: ana.id, rol: "admin" }, { tipo: TIPO_FLUJO, titulo: "Inexistente", parametros: { flujoId: "no-existe" } });
    assert.match((await esperar(e, huerfano.id)).mensaje ?? "", /Flujo no encontrado/);
    await assert.rejects(e.s.trabajos.encolar({ id: ana.id, rol: "admin" }, { tipo: TIPO_FLUJO, titulo: "x", parametros: { flujoId: "../x" } }), /Indica el flujo/);
    assert.ok(await tablaFlujos(e.dir).get(id), "el flujo de ana sigue intacto");
  } finally { await e.cerrar(); }
});

test("REAL: publicidad sin datos del producto falla con lo que falta (no inventa un anuncio) y con datos renderiza", async () => {
  const e = await entorno();
  try {
    const ana = await entrar(e, "ana", "admin");
    const sinDatos = await guardar(e, ana, "Anuncio de unas zapatillas en verano, formato cuadrado.", "publicidad");
    await pedir(e, ana, `${B}/flujo/${sinDatos}/ejecutar`, {});
    const t1 = await esperar(e, (await trabajosFlujo(e))[0].id);
    assert.equal(t1.estado, "fallido");
    assert.match(t1.mensaje ?? "", /Faltan datos de la publicidad: marca, producto, precio, cta/);
    // Con datos: se edita el guion guardado (la pantalla aún no edita nodos) y se ejecuta.
    const fila = (await tablaFlujos(e.dir).get(sinDatos))!;
    const j = JSON.parse(fila.json) as { flujo?: { nodos: { id: string; parametros: Record<string, unknown> }[] }; nodos?: { id: string; parametros: Record<string, unknown> }[] };
    const nodos = (j.flujo ?? j).nodos!;
    nodos.find((n) => n.id === "guion")!.parametros.texto = "marca: Aurora\nproducto: Café\nprecio: 9,90\ncta: Pídelo";
    await tablaFlujos(e.dir).update(sinDatos, { json: JSON.stringify(j) });
    await pedir(e, ana, `${B}/flujo/${sinDatos}/ejecutar`, {});
    const t2 = await esperar(e, (await trabajosFlujo(e)).find((t) => t.id !== t1.id)!.id);
    assert.equal(t2.estado, "completado", t2.mensaje ?? "");
    assert.ok(t2.salidas.some((s) => s.nombre === "motion.mp4"));
  } finally { await e.cerrar(); }
});

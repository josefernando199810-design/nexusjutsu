// Pantallas Crear/Editar imagen sobre servidor HTTP REAL en 127.0.0.1 y servicios reales en carpeta temporal. REAL = ffmpeg y disco
// reales (la cola ejecuta "editar-imagen" de verdad); sin ComfyUI aquí, lo de IA se comprueba como «pendiente de validación».
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, writeFile, mkdir } from "node:fs/promises";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ejecutoresImagen } from "../../lib/lab/app/ejecutores/imagen.ts";
import { crearServicios, type Servicios } from "../../lib/lab/app/servicios.ts";
import { crearAplicacion } from "../../lib/lab/app/servidor.ts";

const hay = spawnSync("ffmpeg", ["-version"]).status === 0 && spawnSync("ffprobe", ["-version"]).status === 0;
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function hasta<T>(f: () => Promise<T | false>, ms = 15000): Promise<T> { const fin = Date.now() + ms; while (Date.now() < fin) { const r = await f(); if (r) return r; await espera(50); } throw new Error("tiempo agotado"); }
const medir = (b: Buffer) => { const r = spawnSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", "-i", "pipe:0"], { input: b, encoding: "utf8" }); const [w, h] = r.stdout.trim().split(",").map(Number); return { w, h }; };
const imagen = (w: number, h: number) => { const r = spawnSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", `testsrc2=s=${w}x${h}`, "-frames:v", "1", "-f", "image2", "-c:v", "png", "pipe:1"], { maxBuffer: 1 << 26 }); assert.equal(r.status, 0); return r.stdout; };

type Sesion = { cookie: string; csrf: string; id: string };
async function arrancar(datos: string) {
  const s = await crearServicios({ datos, ejecutores: (c) => ejecutoresImagen(c) });
  const app = crearAplicacion(s, { registro: () => {} });
  const server: Server = await app.escuchar(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  await s.arrancar();
  const entrar = async (nombre: string, rol: "admin" | "guest"): Promise<Sesion> => {
    const u = (await s.sesiones.listar()).find((x) => x.nombre === nombre) ?? await s.sesiones.crearUsuario({ nombre, rol, contrasena: "contrasena-larga-123" });
    const { token } = await s.sesiones.entrar(nombre, "contrasena-larga-123");
    return { cookie: `nx_sesion=${token}`, csrf: (await s.sesiones.deToken(token))!.csrf, id: u.id };
  };
  const pedir = (se: Sesion | null, ruta: string, o: { post?: Record<string, string>; sinCsrf?: boolean; cuerpo?: Uint8Array } = {}) => {
    const post = o.post ? { ...(o.sinCsrf ? {} : { _csrf: se!.csrf }), ...o.post } : null;
    return fetch(base + ruta, {
      method: o.post || o.cuerpo ? "POST" : "GET", redirect: "manual",
      headers: { ...(se ? { cookie: se.cookie } : {}), ...(post ? { "content-type": "application/x-www-form-urlencoded" } : {}), ...(o.cuerpo ? { "x-csrf": se!.csrf, "x-nombre": "a.png", "content-type": "application/octet-stream" } : {}) },
      body: post ? new URLSearchParams(post).toString() : (o.cuerpo as BodyInit | undefined),
    });
  };
  const subir = async (se: Sesion, b: Uint8Array) => (await (await pedir(se, "/api/subidas?tipo=imagen", { cuerpo: b })).json() as { id: string }).id;
  const cerrar = async () => { await s.trabajos.detener(); server.closeAllConnections(); await new Promise((r) => server.close(r)); };
  return { s, pedir, entrar, subir, cerrar, base };
}
const idDe = (r: Response) => /\/editar-imagen\/([\w-]+)$/.exec(r.headers.get("location") ?? "")?.[1] ?? "";

test("REAL: Crear imagen — formulario, plan con CSRF/datos hostiles, Generar sin ComfyUI queda pendiente de validación y persiste tras reinicio", async () => {
  const datos = await mkdtemp(join(tmpdir(), "nx-ci-"));
  let a = await arrancar(datos);
  const ana = await a.entrar("ana", "admin");
  const pag = await (await a.pedir(ana, "/crear-imagen")).text();
  assert.match(pag, /<textarea id="prompt"/); assert.match(pag, /role="radiogroup"/); assert.match(pag, /data-subir="imagen"/); assert.match(pag, /name="_csrf"/);
  assert.match(pag, /Pendiente de validación/); assert.match(pag, /quedará pendiente de validación/);
  assert.equal((await a.pedir(null, "/crear-imagen")).status, 303);
  // CSRF ausente → rechazado
  const sinCsrf = await a.pedir(ana, "/crear-imagen/generar", { post: { prompt: "x" }, sinCsrf: true });
  assert.equal(sinCsrf.status, 303); assert.equal((await a.s.trabajos.listar({ id: ana.id, rol: "admin" })).length, 0);
  // plan: sin modelos bloquea y lo dice; prompt con HTML se escapa
  const plan = await a.pedir(ana, "/crear-imagen/plan", { post: { prompt: "<script>alert(1)</script> gato", estilo: "Auto", calidad: "Normal", aspecto: "1:1", variantes: "2", semilla: "5" } });
  const t = await plan.text();
  assert.equal(plan.status, 200); assert.match(t, /No hay ningún modelo/); assert.ok(!t.includes("<script>alert(1)"));
  // datos hostiles: variantes enormes, semilla negativa, aspecto raro, referencia ajena
  const mal = await a.pedir(ana, "/crear-imagen/plan", { post: { prompt: "gato @3", variantes: "99999", semilla: "-4", aspecto: "abc", ref1: "no-es-mia" } });
  const tm = await mal.text();
  assert.equal(mal.status, 400); assert.match(tm, /variantes/); assert.match(tm, /semilla/); assert.match(tm, /aspecto/i); assert.match(tm, /autorización/);
  assert.equal((await a.s.trabajos.listar({ id: ana.id, rol: "admin" })).length, 0);
  // Generar sin ComfyUI ni modelo: se encola y queda pendiente
  const g = await a.pedir(ana, "/crear-imagen/generar", { post: { prompt: "un gato astronauta", estilo: "Live Action", calidad: "Medio", aspecto: "16:9", variantes: "3", semilla: "11" } });
  assert.equal(g.status, 303);
  const job = await hasta(async () => (await a.s.trabajos.listar({ id: ana.id, rol: "admin" })).find((x) => x.estado === "pendiente-validacion") ?? false);
  assert.equal(job.tipo, "crear-imagen"); assert.deepEqual((job.parametros as { semillas: number[] }).semillas.length, 3); assert.match(job.mensaje!, /ComfyUI/);
  await a.cerrar();
  a = await arrancar(datos); // reinicio
  const ana2 = await a.entrar("ana", "admin");
  const t2 = await (await a.pedir(ana2, "/crear-imagen")).text();
  assert.match(t2, /un gato astronauta/); assert.match(t2, /Pendiente de validación/);
  await a.cerrar();
});

test("REAL ffmpeg: Editar imagen — subir, operar por la cola, historial deshacer/rehacer persistente tras reinicio, vista previa y aislamiento", { skip: !hay }, async () => {
  const datos = await mkdtemp(join(tmpdir(), "nx-ei-"));
  let a = await arrancar(datos);
  const ana = await a.entrar("ana", "admin"), beto = await a.entrar("beto", "guest");
  assert.match(await (await a.pedir(ana, "/editar-imagen")).text(), /data-subir="imagen"/);
  const sub = await a.subir(ana, imagen(200, 120));
  assert.equal((await a.pedir(ana, "/editar-imagen/nueva", { post: { subida: sub }, sinCsrf: true })).status, 303);
  const nueva = await a.pedir(ana, "/editar-imagen/nueva", { post: { subida: sub, nombre: "Mi foto <b>" } });
  const id = idDe(nueva); assert.ok(id);
  const verPagina = async (se: Sesion) => (await a.pedir(se, `/editar-imagen/${id}`)).text();
  const pag = await verPagina(ana);
  assert.match(pag, /Mi foto &lt;b&gt;/); assert.match(pag, /200×120 px/); assert.match(pag, /id="img-mascara"/); assert.match(pag, /imagen\.js/);
  const prev = async (se: Sesion, ruta = "") => { const r = await a.pedir(se, `/editar-imagen/${id}/imagen${ruta}`); return { r, b: Buffer.from(await r.arrayBuffer()) }; };
  assert.deepEqual(medir((await prev(ana)).b), { w: 200, h: 120 });
  // aislamiento: otra persona (y administración sobre lo de un invitado) → no encontrado
  assert.equal((await a.pedir(beto, `/editar-imagen/${id}`)).status, 404);
  assert.equal((await a.pedir(beto, `/editar-imagen/${id}/imagen`)).status, 404);
  assert.equal((await a.pedir(beto, `/editar-imagen/${id}/operar`, { post: { operacion: "girar", grados: "90" } })).status, 303);
  assert.equal((await a.s.trabajos.listar({ id: beto.id, rol: "guest" })).length, 0);
  assert.equal((await a.pedir(beto, `/editar-imagen/${id}/deshacer`, { post: {} })).status, 303);
  assert.doesNotMatch(await (await a.pedir(beto, "/editar-imagen")).text(), /Mi foto/);
  const subBeto = await a.subir(beto, imagen(64, 64));
  const rb = await a.pedir(ana, "/editar-imagen/nueva", { post: { subida: subBeto } });
  assert.match(decodeURIComponent(rb.headers.get("set-cookie") ?? ""), /no encontrado/i, "no se puede abrir una subida ajena");
  // operar: recortar → girar
  const operar = async (post: Record<string, string>) => {
    const r = await a.pedir(ana, `/editar-imagen/${id}/operar`, { post });
    const n = (await a.s.trabajos.listar({ id: ana.id, rol: "admin" })).filter((t) => t.tipo === "editar-imagen").length;
    await hasta(async () => (await a.s.trabajos.listar({ id: ana.id, rol: "admin" })).every((t) => !["en-cola", "ejecutando"].includes(t.estado)));
    return { r, n };
  };
  await operar({ operacion: "recortar", x: "10", y: "10", ancho: "100", alto: "50" });
  assert.match(await verPagina(ana), /100×50 px/);
  assert.deepEqual(medir((await prev(ana)).b), { w: 100, h: 50 });
  await operar({ operacion: "girar", grados: "90" });
  assert.deepEqual(medir((await prev(ana)).b), { w: 50, h: 100 });
  const op3 = await operar({ operacion: "redimensionar", ancho: "25", mantener: "on" });
  assert.deepEqual(medir((await prev(ana)).b), { w: 25, h: 50 }, "mantener proporción: 50x100 → 25x50");
  // parámetros hostiles → rechazados sin encolar
  const antes = (await a.s.trabajos.listar({ id: ana.id, rol: "admin" })).length;
  for (const post of ([{ operacion: "redimensionar", ancho: "99999999", alto: "5" }, { operacion: "recortar", x: "0", y: "0", ancho: "-3", alto: "2" }, { operacion: "../../etc", }, { operacion: "difuminar", radio: "5", soloZona: "on" }, { operacion: "pixelar", tamano: "9", soloZona: "on", mascaraId: sub.replace(/./, "x") }] as Record<string, string>[]))
    assert.equal((await a.pedir(ana, `/editar-imagen/${id}/operar`, { post })).status, 303);
  assert.equal((await a.s.trabajos.listar({ id: ana.id, rol: "admin" })).length, antes);
  void op3;
  // deshacer / rehacer
  await a.pedir(ana, `/editar-imagen/${id}/deshacer`, { post: {} });
  assert.deepEqual(medir((await prev(ana)).b), { w: 50, h: 100 });
  await a.pedir(ana, `/editar-imagen/${id}/deshacer`, { post: {} });
  assert.deepEqual(medir((await prev(ana)).b), { w: 100, h: 50 });
  await a.cerrar();
  a = await arrancar(datos); // reinicio: el historial persiste
  const ana2 = await a.entrar("ana", "admin");
  assert.deepEqual(medir((await (async () => Buffer.from(await (await a.pedir(ana2, `/editar-imagen/${id}/imagen`)).arrayBuffer()))())), { w: 100, h: 50 });
  assert.match(await (await a.pedir(ana2, `/editar-imagen/${id}`)).text(), /v3/);
  await a.pedir(ana2, `/editar-imagen/${id}/rehacer`, { post: {} });
  assert.deepEqual(medir(Buffer.from(await (await a.pedir(ana2, `/editar-imagen/${id}/imagen`)).arrayBuffer())), { w: 50, h: 100 });
  // una operación nueva tras deshacer crea una rama y conserva la antigua (nada se borra)
  await a.pedir(ana2, `/editar-imagen/${id}/deshacer`, { post: {} });
  await a.pedir(ana2, `/editar-imagen/${id}/operar`, { post: { operacion: "voltear", eje: "vertical" } });
  await hasta(async () => (await a.s.trabajos.listar({ id: ana2.id, rol: "admin" })).every((t) => !["en-cola", "ejecutando"].includes(t.estado)));
  const t = await (await a.pedir(ana2, `/editar-imagen/${id}`)).text();
  assert.match(t, /v4/); assert.match(t, /rama descartada/);
  assert.equal((await a.pedir(ana2, `/editar-imagen/${id}/imagen/v001-000000000000`)).status, 404);
  await a.cerrar();
});

test("REAL ffmpeg: máscara pintada subida como PNG limita difuminar a la zona; IA sin ComfyUI queda pendiente", { skip: !hay }, async () => {
  const datos = await mkdtemp(join(tmpdir(), "nx-em-"));
  const a = await arrancar(datos);
  const ana = await a.entrar("ana", "admin");
  const id = idDe(await a.pedir(ana, "/editar-imagen/nueva", { post: { subida: await a.subir(ana, imagen(160, 100)) } }));
  // máscara 160x100 blanca en la mitad derecha (lo que dibujaría el lienzo)
  const m = spawnSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "color=black:s=80x100", "-f", "lavfi", "-i", "color=white:s=80x100", "-filter_complex", "[0:v][1:v]hstack", "-frames:v", "1", "-f", "image2", "-c:v", "png", "pipe:1"], { maxBuffer: 1 << 26 }).stdout;
  const masc = await a.subir(ana, m);
  const orig = join(datos, "imagen-edicion", ana.id, id, "original.png");
  const leer = (b: Buffer) => spawnSync("ffmpeg", ["-v", "error", "-i", "pipe:0", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], { input: b, maxBuffer: 1 << 26 }).stdout;
  const a0 = leer(await readFile(orig));
  await a.pedir(ana, `/editar-imagen/${id}/operar`, { post: { operacion: "difuminar", radio: "8", soloZona: "on", mascaraId: masc } });
  await hasta(async () => (await a.s.trabajos.listar({ id: ana.id, rol: "admin" })).every((t) => t.estado === "completado") || false);
  const b0 = leer(Buffer.from(await (await a.pedir(ana, `/editar-imagen/${id}/imagen`)).arrayBuffer()));
  const px = (d: Buffer, x: number, y: number) => [...d.subarray((y * 160 + x) * 3, (y * 160 + x) * 3 + 3)];
  assert.deepEqual(px(b0, 10, 50), px(a0, 10, 50), "izquierda (fuera de máscara) idéntica");
  assert.deepEqual(px(b0, 40, 20), px(a0, 40, 20));
  let distintos = 0; for (let y = 0; y < 100; y++) for (let x = 90; x < 150; x++) if (px(b0, x, y).join() !== px(a0, x, y).join()) distintos++;
  assert.ok(distintos > 500, `la zona de la máscara sí cambia (${distintos} píxeles)`);
  // la máscara de otra persona no sirve
  const beto = await a.entrar("beto", "guest"); const mb = await a.subir(beto, m);
  const antes = (await a.s.trabajos.listar({ id: ana.id, rol: "admin" })).length;
  await a.pedir(ana, `/editar-imagen/${id}/operar`, { post: { operacion: "pixelar", tamano: "8", soloZona: "on", mascaraId: mb } });
  assert.equal((await a.s.trabajos.listar({ id: ana.id, rol: "admin" })).length, antes);
  // IA: sin ComfyUI → pendiente de validación (honesto), y el historial no cambia
  const r = await a.pedir(ana, `/editar-imagen/${id}/ia`, { post: { modo: "inpaint", prompt: "un cielo", mascaraId: masc, semilla: "1", fuerza: "1" } });
  assert.equal(r.status, 303);
  const ia = await hasta(async () => (await a.s.trabajos.listar({ id: ana.id, rol: "admin" })).find((t) => t.tipo === "editar-imagen-ia" && t.estado === "pendiente-validacion") ?? false);
  assert.match(ia.mensaje!, /ComfyUI/);
  assert.match(await (await a.pedir(ana, `/editar-imagen/${id}`)).text(), /Pendiente de validación/);
  // inpaint sin máscara → rechazado
  const sinM = (await a.s.trabajos.listar({ id: ana.id, rol: "admin" })).length;
  await a.pedir(ana, `/editar-imagen/${id}/ia`, { post: { modo: "inpaint", prompt: "x", semilla: "1", fuerza: "1" } });
  assert.equal((await a.s.trabajos.listar({ id: ana.id, rol: "admin" })).length, sinM);
  // eliminar
  assert.equal((await a.pedir(ana, `/editar-imagen/${id}/eliminar`, { post: {} })).status, 303);
  assert.equal((await a.pedir(ana, `/editar-imagen/${id}`)).status, 404);
  await a.cerrar();
});
void writeFile; void mkdir; void (null as unknown as Servicios);

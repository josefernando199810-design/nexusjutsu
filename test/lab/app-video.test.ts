// Pruebas de «Crear video» y «Editar video» de la aplicación de laboratorio. REAL = ffmpeg/ffprobe, disco y servidor HTTP
// reales en 127.0.0.1; ComfyUI NO existe aquí (las rutas de IA se prueban solo en su camino «pendiente de validación»).
import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Server } from "node:http";
import { crearEjecutores } from "../../lib/lab/app/ejecutores/index.ts";
import { crearAplicacion } from "../../lib/lab/app/servidor.ts";
import { crearServicios, type Servicios } from "../../lib/lab/app/servicios.ts";

const tmp = () => mkdtemp(join(tmpdir(), "nx-video-"));
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));
const sinRed = (async () => { throw new Error("sin red"); }) as typeof fetch;
const sh = (cmd: string, args: string[]) => new Promise<Buffer>((ok, mal) => execFile(cmd, args, { encoding: "buffer", maxBuffer: 256 * 1024 * 1024 }, (e, o, er) => (e ? mal(new Error(String(er))) : ok(o as Buffer))));

export type Entorno = Awaited<ReturnType<typeof arrancar>>;
export async function arrancar(datos: string, fetchMotor: typeof fetch = sinRed) {
  const s: Servicios = await crearServicios({ datos, ejecutores: crearEjecutores, motor: { fetch: fetchMotor, cacheMs: 0 } });
  await s.arrancar();
  const srv: Server = await crearAplicacion(s, { registro: () => {} }).escuchar(0);
  const base = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
  const ir = (ruta: string, init: RequestInit = {}) => fetch(base + ruta, { redirect: "manual", ...init });
  async function sesion(cookie: string) {
    const html = await (await ir("/", { headers: { cookie } })).text();
    const csrf = /name="nx-csrf" content="([^"]+)"/.exec(html)![1];
    const post = (ruta: string, campos: Record<string, string | string[]>, extra: Record<string, string> = {}) => {
      const f = new URLSearchParams({ _csrf: csrf });
      for (const [k, v] of Object.entries(campos)) for (const x of ([] as string[]).concat(v)) f.append(k, x);
      return ir(ruta, { method: "POST", headers: { cookie, "content-type": "application/x-www-form-urlencoded", ...extra }, body: f.toString() });
    };
    const get = (ruta: string) => ir(ruta, { headers: { cookie } });
    const api = (ruta: string, datos: unknown) => ir(ruta, { method: "POST", headers: { cookie, "x-csrf": csrf, "content-type": "application/json" }, body: JSON.stringify(datos) });
    const subir = async (bytes: Uint8Array, nombre = "clip.mp4") => {
      const r = await ir("/api/subidas", { method: "POST", headers: { cookie, "x-csrf": csrf, "x-nombre": encodeURIComponent(nombre), "content-type": "application/octet-stream" }, body: Buffer.from(bytes) });
      assert.equal(r.status, 201, await r.clone().text());
      return (await r.json()) as { id: string };
    };
    return { cookie, csrf, post, get, api, subir };
  }
  let admin: Awaited<ReturnType<typeof sesion>> | null = null;
  async function comoAdmin() {
    if (admin) return admin;
    const r = await ir("/bienvenida", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "nombre=admin&contrasena=contrasena-larga" });
    admin = await sesion(r.headers.get("set-cookie")!.split(";")[0]);
    return admin;
  }
  async function comoInvitado(nombre = "ana") {
    await comoAdmin();
    await s.sesiones.crearUsuario({ nombre, rol: "guest", contrasena: "contrasena-larga" });
    const { token } = await s.sesiones.entrar(nombre, "contrasena-larga");
    return sesion(`nx_sesion=${encodeURIComponent(token)}`);
  }
  async function esperar(id: string, estados = ["completado", "fallido", "cancelado", "pendiente-validacion"], ms = 60_000) {
    const fin = Date.now() + ms;
    for (;;) {
      const t = (await s.almacenes.trabajos.get(id))!;
      if (estados.includes(t.estado)) return t;
      if (Date.now() > fin) throw new Error(`tiempo agotado (${t.estado})`);
      await espera(50);
    }
  }
  async function ultimoTrabajo(tipo?: string) {
    const l = (await s.almacenes.trabajos.list()).filter((t) => !tipo || t.tipo === tipo).sort((a, b) => b.queuedAt.localeCompare(a.queuedAt));
    return l[0];
  }
  const cerrar = async () => { srv.close(); await s.trabajos.detener(); };
  return { s, srv, ir, sesion, comoAdmin, comoInvitado, esperar, ultimoTrabajo, cerrar, base };
}

/** Vídeo de prueba real: testsrc 320x240, 10 fps, con audio (seno) opcional. */
export async function crearClip(dir: string, nombre: string, o: { seg?: number; audio?: boolean; filtro?: string } = {}): Promise<string> {
  const ruta = join(dir, nombre);
  const args = ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", `testsrc=s=320x240:r=10:d=${o.seg ?? 4}`];
  if (o.audio !== false) args.push("-f", "lavfi", "-i", `sine=f=440:d=${o.seg ?? 4}`);
  if (o.filtro) args.push("-vf", o.filtro);
  args.push("-c:v", "libx264", "-crf", "10", "-pix_fmt", "yuv420p", ...(o.audio !== false ? ["-c:a", "aac", "-shortest"] : []), ruta);
  await sh("ffmpeg", args);
  return ruta;
}
export async function sondear(ruta: string) {
  const j = JSON.parse((await sh("ffprobe", ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", ruta])).toString());
  const v = j.streams.find((x: { codec_type: string }) => x.codec_type === "video");
  return { dur: Number(j.format.duration), w: v ? Number(v.width) : 0, h: v ? Number(v.height) : 0, frames: v ? Number(v.nb_frames) : 0, audio: j.streams.some((x: { codec_type: string }) => x.codec_type === "audio") };
}
/** Fotogramas en gris (rawvideo) de un archivo: array de buffers W*H. */
export async function grises(ruta: string, w: number, h: number): Promise<Buffer[]> {
  const b = await sh("ffmpeg", ["-hide_banner", "-loglevel", "error", "-i", ruta, "-vf", "format=gray", "-f", "rawvideo", "-"]);
  const n = w * h, r: Buffer[] = [];
  for (let i = 0; i + n <= b.length; i += n) r.push(b.subarray(i, i + n));
  return r;
}
/** Diferencia media absoluta entre dos fotogramas dentro de una caja (px). */
export function dif(a: Buffer, b: Buffer, w: number, caja: { x0: number; y0: number; x1: number; y1: number }): number {
  let t = 0, n = 0;
  for (let y = caja.y0; y < caja.y1; y++) for (let x = caja.x0; x < caja.x1; x++) { t += Math.abs(a[y * w + x] - b[y * w + x]); n++; }
  return t / n;
}

async function subirArchivo(u: { subir: (b: Uint8Array, n?: string) => Promise<{ id: string }> }, ruta: string, nombre?: string) {
  return (await u.subir(new Uint8Array(await readFile(ruta)), nombre)).id;
}
async function operar(e: Entorno, u: Awaited<ReturnType<Entorno["comoAdmin"]>>, campos: Record<string, string | string[]>) {
  const r = await u.post("/editar-video/operar", campos);
  assert.equal(r.status, 303);
  const t = await e.ultimoTrabajo("editar-video");
  return e.esperar(t.id);
}
async function salida(e: Entorno, ownerId: string, trabajo: string, nombre: string) {
  const u = { id: ownerId, rol: "admin" as const };
  return (await e.s.trabajos.rutaSalida(u, trabajo, nombre)).ruta;
}

test("REAL ffmpeg: cada operación de «editar-video» produce el resultado esperado", async () => {
  const dir = await tmp();
  const e = await arrancar(join(dir, "datos"));
  try {
    const u = await e.comoAdmin();
    const a = await subirArchivo(u, await crearClip(dir, "a.mp4"));
    const b = await subirArchivo(u, await crearClip(dir, "b.mp4", { seg: 3, filtro: "eq=brightness=0.3" }), "b.mp4");
    const sinAudio = await subirArchivo(u, await crearClip(dir, "c.mp4", { audio: false }), "c.mp4");
    // Cortar 1–3 s → 2 s.
    let t = await operar(e, u, { op: "cortar", v: a, inicio: "1", fin: "3" });
    assert.equal(t.estado, "completado", t.mensaje ?? "");
    let i = await sondear(await salida(e, "admin", t.id, "salida.mp4"));
    assert.ok(Math.abs(i.dur - 2) < 0.15, `duración ${i.dur}`); assert.ok(i.audio);
    // Velocidad ×2 → ~2 s, con audio.
    t = await operar(e, u, { op: "velocidad", v: a, factor: "2" });
    assert.equal(t.estado, "completado", t.mensaje ?? "");
    i = await sondear(await salida(e, "admin", t.id, "salida.mp4"));
    assert.ok(Math.abs(i.dur - 2) < 0.35, `duración ${i.dur}`); assert.ok(i.audio);
    // Color: brillo +0.3 sube la media de gris.
    t = await operar(e, u, { op: "color", v: a, brillo: "0.3", contraste: "1", saturacion: "1", gamma: "1" });
    assert.equal(t.estado, "completado", t.mensaje ?? "");
    const orig = (await grises(join(dir, "a.mp4"), 320, 240))[5], nuevo = (await grises(await salida(e, "admin", t.id, "salida.mp4"), 320, 240))[5];
    const media = (f: Buffer) => f.reduce((s, x) => s + x, 0) / f.length;
    assert.ok(media(nuevo) > media(orig) + 10, `${media(nuevo)} vs ${media(orig)}`);
    // Redimensionar a 360p: 320x240 → 480x360.
    t = await operar(e, u, { op: "redimensionar", v: a, calidad: "360" });
    i = await sondear(await salida(e, "admin", t.id, "salida.mp4"));
    assert.deepEqual([i.w, i.h], [480, 360]);
    // Extraer audio / quitar audio.
    t = await operar(e, u, { op: "extraer-audio", v: a });
    assert.equal(t.estado, "completado", t.mensaje ?? "");
    const au = await sondear(await salida(e, "admin", t.id, "audio.m4a"));
    assert.ok(au.audio && au.h === 0 && Math.abs(au.dur - 4) < 0.3);
    t = await operar(e, u, { op: "quitar-audio", v: a });
    i = await sondear(await salida(e, "admin", t.id, "salida.mp4"));
    assert.equal(i.audio, false); assert.ok(Math.abs(i.dur - 4) < 0.15);
    t = await operar(e, u, { op: "extraer-audio", v: sinAudio });
    assert.equal(t.estado, "fallido"); assert.match(t.mensaje!, /no tiene pista de audio/);
    // Unir con fundido de 5 fotogramas: 40 + 30 − 5 = 65 fotogramas.
    t = await operar(e, u, { op: "unir", v: a, otros: [b], fundido: "5" });
    assert.equal(t.estado, "completado", t.mensaje ?? "");
    i = await sondear(await salida(e, "admin", t.id, "salida.mp4"));
    assert.equal(i.frames, 65);
    // Unir con corte (fundido 0): 70 fotogramas.
    t = await operar(e, u, { op: "unir", v: a, otros: [b], fundido: "0" });
    assert.equal((await sondear(await salida(e, "admin", t.id, "salida.mp4"))).frames, 70);
    // Igualar color: el segundo clip es más brillante → se corrige y queda un informe.
    t = await operar(e, u, { op: "igualar-color", v: a, otros: [b], fundido: "0" });
    assert.equal(t.estado, "completado", t.mensaje ?? "");
    const informe = JSON.parse(await readFile(await salida(e, "admin", t.id, "informe-color.json"), "utf8"));
    assert.equal(informe[1].aplicado, true);
    assert.match(informe[1].filtro, /^lutyuv=/);
    // Guardar un resultado como vídeo nuevo; el original no cambia.
    const antes = (await e.s.subidas.listar({ id: "admin" }, "video")).length;
    const g = await u.post("/editar-video/guardar-salida", { v: a, trabajo: t.id, nombre: "salida.mp4" });
    assert.equal(g.status, 303);
    assert.equal((await e.s.subidas.listar({ id: "admin" }, "video")).length, antes + 1);
  } finally { await e.cerrar(); }
});

test("REAL ffmpeg: efecto de región sin IA solo cambia dentro de la zona y del tramo", async () => {
  const dir = await tmp();
  const e = await arrancar(join(dir, "datos"));
  try {
    const u = await e.comoAdmin();
    const ruta = await crearClip(dir, "a.mp4");
    const v = await subirArchivo(u, ruta);
    // Región: mitad inferior derecha, de 1 s a 2 s, pixelado fuerte… y un polígono (triángulo) con color en 3–3,5 s.
    let r = await u.api(`/api/editar-video/${v}/regiones`, { forma: { kind: "rect", x: 0.5, y: 0.5, w: 0.5, h: 0.5 }, tipo: "objeto", efecto: "color", inicio: 1, fin: 2, intensidad: 1 });
    assert.equal(r.status, 201, await r.clone().text());
    r = await u.api(`/api/editar-video/${v}/regiones`, { forma: { kind: "poligono", points: [{ x: 0.05, y: 0.05 }, { x: 0.4, y: 0.05 }, { x: 0.05, y: 0.4 }] }, tipo: "libre", efecto: "pixelar", inicio: 3, fin: 3.5, intensidad: 0.8 });
    assert.equal(r.status, 201, await r.clone().text());
    // Persistida por proyecto y visible en la página.
    const pag = await (await u.get(`/editar-video?v=${v}`)).text();
    assert.match(pag, /Aplicar regiones sin IA/); assert.match(pag, /Quitar región 2/);
    const ap = await u.post("/editar-video/regiones/aplicar", { v });
    assert.equal(ap.status, 303);
    const t = await e.esperar((await e.ultimoTrabajo("editar-video")).id);
    assert.equal(t.estado, "completado", t.mensaje ?? "");
    const sal = await salida(e, "admin", t.id, "salida.mp4");
    const info = await sondear(sal);
    assert.deepEqual([info.w, info.h, info.frames], [320, 240, 40]); assert.ok(info.audio);
    const A = await grises(ruta, 320, 240), B = await grises(sal, 320, 240);
    const todo = { x0: 0, y0: 0, x1: 320, y1: 240 };
    const dentro = { x0: 170, y0: 130, x1: 310, y1: 230 }; // dentro del rectángulo (con margen al borde)
    const fuera = { x0: 0, y0: 0, x1: 150, y1: 110 }; // fuera del rectángulo y del triángulo (frames 10–19)
    // Fotograma 15 (1,5 s): dentro cambia mucho; fuera casi nada (solo ruido de recodificación).
    assert.ok(dif(A[15], B[15], 320, dentro) > 20, `dentro ${dif(A[15], B[15], 320, dentro)}`);
    assert.ok(dif(A[15], B[15], 320, fuera) < 2, `fuera ${dif(A[15], B[15], 320, fuera)}`);
    // Fuera del tramo (0,5 s y 2,5 s) la misma zona no cambia.
    for (const k of [5, 25]) assert.ok(dif(A[k], B[k], 320, dentro) < 2, `fuera del tramo ${k}: ${dif(A[k], B[k], 320, dentro)}`);
    // Triángulo pixelado en 3,2 s (fotograma 32): cambia dentro del triángulo, no en el resto del fotograma.
    assert.ok(dif(A[32], B[32], 320, { x0: 15, y0: 12, x1: 60, y1: 40 }) > 3, "el triángulo cambió");
    assert.ok(dif(A[32], B[32], 320, { x0: 170, y0: 130, x1: 310, y1: 230 }) < 2, "el resto no cambió");
    assert.ok(dif(A[36], B[36], 320, { x0: 15, y0: 12, x1: 60, y1: 40 }) < 2, "después del tramo no cambió");
    void todo;
    // Quitar una región renumera 1..n.
    const q = await u.post("/editar-video/regiones/quitar", { v, numero: "1" });
    assert.equal(q.status, 303);
    const fila = await e.s.almacenes.subidas.get(v);
    assert.ok(fila);
    const tabla = JSON.parse(await readFile(join(dir, "datos", "tablas", "video-regiones.json"), "utf8"));
    assert.equal(tabla[0].regiones.length, 1); assert.equal(tabla[0].regiones[0].id, 1); assert.equal(tabla[0].regiones[0].efecto, "pixelar");
  } finally { await e.cerrar(); }
});

test("REAL: las regiones persisten tras reiniciar y se rechazan datos hostiles", async () => {
  const dir = await tmp();
  const datos = join(dir, "datos");
  let e = await arrancar(datos);
  const ruta = await crearClip(dir, "a.mp4", { seg: 2 });
  let u = await e.comoAdmin();
  const v = await subirArchivo(u, ruta);
  const cookie = u.cookie;
  const ok = await u.api(`/api/editar-video/${v}/regiones`, { forma: { kind: "rect", x: 0.1, y: 0.1, w: 0.3, h: 0.3 }, tipo: "persona", efecto: "ia", inicio: 0, fin: 1, fuerza: 0.5, prompt: "gorro rojo", negativo: "borroso" });
  assert.equal(ok.status, 201);
  const malos: unknown[] = [
    { forma: { kind: "rect", x: 0.9, y: 0.9, w: 0.5, h: 0.5 }, efecto: "difuminar", inicio: 0, fin: 1 },
    { forma: { kind: "poligono", points: [{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 0, y: 1 }] }, efecto: "difuminar", inicio: 0, fin: 1 },
    { forma: { kind: "trazos", strokes: "x" }, efecto: "difuminar", inicio: 0, fin: 1 },
    { forma: { kind: "rect", x: 0, y: 0, w: 1, h: 1 }, efecto: "difuminar", inicio: 1, fin: 99 },
    { forma: { kind: "rect", x: 0, y: 0, w: 1, h: 1 }, efecto: "borrar-todo", inicio: 0, fin: 1 },
    { forma: { kind: "rect", x: 0, y: 0, w: 1, h: 1 }, efecto: "ia", inicio: 0, fin: 1, prompt: "" },
    { forma: { kind: "rect", x: 0, y: 0, w: 1, h: 1 }, efecto: "ia", inicio: 0, fin: 1, prompt: "x".repeat(5000) },
    { forma: { kind: "rect", x: 0, y: 0, w: 1, h: 1 }, efecto: "difuminar", inicio: 0, fin: 1, intensidad: 7 },
    null, "texto",
  ];
  for (const m of malos) assert.equal((await u.api(`/api/editar-video/${v}/regiones`, m)).status, 400, JSON.stringify(m)?.slice(0, 80));
  assert.equal((await u.api(`/api/editar-video/${v}/regiones`, { forma: { kind: "rect", x: 0, y: 0, w: 1, h: 1 }, efecto: "difuminar", inicio: 0, fin: 1, __proto__: { x: 1 } })).status, 201);
  assert.equal((await u.api("/api/editar-video/../x/regiones", {})).status, 404);
  assert.equal((await u.api(`/api/editar-video/${"a".repeat(40)}/regiones`, {})).status, 404);
  await e.cerrar();
  e = await arrancar(datos);
  // La sesión sigue válida tras el reinicio; la región con IA está en la página, y «Procesar con IA» deja el trabajo pendiente.
  u = await e.sesion(cookie);
  const pag = await (await u.get(`/editar-video?v=${v}`)).text();
  assert.match(pag, /gorro rojo/); assert.match(pag, /Procesar regiones con IA/);
  const ia = await u.post("/editar-video/regiones/ia", { v });
  assert.equal(ia.status, 303);
  const t = await e.esperar((await e.ultimoTrabajo("editar-video-ia")).id);
  assert.equal(t.estado, "pendiente-validacion"); assert.match(t.mensaje!, /ComfyUI/);
  await e.cerrar();
});
test("REAL: aislamiento entre usuarios, CSRF y datos hostiles en «editar-video»", async () => {
  const dir = await tmp();
  const e = await arrancar(join(dir, "datos"));
  try {
    const admin = await e.comoAdmin();
    const ana = await e.comoInvitado("ana");
    const rutaA = await crearClip(dir, "a.mp4", { seg: 2 });
    const vAdmin = await subirArchivo(admin, rutaA);
    const vAna = await subirArchivo(ana, rutaA, "ana.mp4");
    // Lo ajeno: no encontrado (también para páginas, fotogramas, operaciones y regiones).
    assert.equal((await ana.get(`/editar-video?v=${vAdmin}`)).status, 404);
    assert.equal((await ana.get(`/editar-video/fotograma/${vAdmin}`)).status, 404);
    assert.equal((await admin.get(`/editar-video?v=${vAna}`)).status, 404, "ni la administración abre vídeos ajenos aquí");
    assert.equal((await ana.post("/editar-video/operar", { op: "cortar", v: vAdmin, inicio: "0", fin: "1" })).status, 303);
    assert.equal((await e.s.almacenes.trabajos.list()).length, 0, "no se encoló nada con un vídeo ajeno");
    assert.equal((await ana.api(`/api/editar-video/${vAdmin}/regiones`, { forma: { kind: "rect", x: 0, y: 0, w: 1, h: 1 }, efecto: "difuminar", inicio: 0, fin: 1 })).status, 404);
    assert.equal((await ana.post("/editar-video/operar", { op: "unir", v: vAna, otros: [vAdmin], fundido: "0" })).status, 303);
    assert.equal((await e.s.almacenes.trabajos.list()).length, 0, "unir con un vídeo ajeno se rechaza");
    // Fotograma propio: JPEG real; instante fuera del vídeo: 400.
    const f = await ana.get(`/editar-video/fotograma/${vAna}?t=0.5`);
    assert.equal(f.status, 200); assert.equal(f.headers.get("content-type"), "image/jpeg");
    assert.equal((await ana.get(`/editar-video/fotograma/${vAna}?t=999`)).status, 400);
    assert.equal((await ana.get(`/editar-video/fotograma/${vAna}?t=abc`)).status, 400);
    // Salidas de otro usuario: no encontrado.
    await operar(e, ana, { op: "quitar-audio", v: vAna });
    const t = await e.ultimoTrabajo("editar-video");
    assert.equal((await ana.get(`/video/salida/${t.id}/salida.mp4`)).status, 200);
    const otra = await e.comoInvitado("beto");
    assert.equal((await otra.get(`/video/salida/${t.id}/salida.mp4`)).status, 404);
    assert.equal((await otra.get(`/video/salida/${t.id}/..%2F..%2Ftablas`)).status, 404);
    // CSRF ausente → rechazado.
    const sin = await e.ir("/editar-video/operar", { method: "POST", headers: { cookie: ana.cookie, "content-type": "application/x-www-form-urlencoded" }, body: `op=cortar&v=${vAna}&inicio=0&fin=1` });
    assert.equal(sin.status, 303); assert.match(decodeURIComponent(sin.headers.get("set-cookie") ?? ""), /caducó/i);
    assert.equal((await e.s.almacenes.trabajos.list()).filter((x) => x.ownerId === "ana").length, 1);
    assert.equal((await e.ir(`/api/editar-video/${vAna}/regiones`, { method: "POST", headers: { cookie: ana.cookie, "content-type": "application/json" }, body: "{}" })).status, 403);
    // Parámetros hostiles → error 400 con aviso, sin trabajos nuevos.
    const antes = (await e.s.almacenes.trabajos.list()).length;
    for (const campos of [
      { op: "cortar", v: vAna, inicio: "5", fin: "1" }, { op: "cortar", v: vAna, inicio: "99", fin: "100" }, { op: "velocidad", v: vAna, factor: "100" },
      { op: "velocidad", v: vAna, factor: "NaN" }, { op: "redimensionar", v: vAna, calidad: "999" }, { op: "borrar-disco", v: vAna }, { op: "unir", v: vAna, fundido: "0" },
      { op: "color", v: vAna, brillo: "9" }, { op: "cortar", v: "../../etc/passwd", inicio: "0", fin: "1" },
    ] as Record<string, string>[]) {
      const r = await ana.post("/editar-video/operar", campos);
      assert.equal(r.status, 303);
    }
    assert.equal((await e.s.almacenes.trabajos.list()).length, antes);
    // Un archivo que no es vídeo no se puede subir como tal; un MP4 truncado falla con mensaje claro, sin colgar.
    const falso = await ana.subir(new Uint8Array([0, 0, 0, 0x18, ...new TextEncoder().encode("ftypmp42"), 1, 2, 3, 4, 5, 6, 7, 8]), "roto.mp4");
    const pag = await ana.get(`/editar-video?v=${falso.id}`);
    assert.equal(pag.status, 200); assert.match(await pag.text(), /No se pudo leer el vídeo/);
    // Nombres con HTML se escapan.
    const xss = await ana.subir(new Uint8Array(await readFile(rutaA)), `<img src=x onerror=alert(1)>.mp4`);
    const lista = await (await ana.get("/editar-video")).text();
    assert.ok(!lista.includes("<img src=x onerror"), "el nombre se escapa");
    void xss;
  } finally { await e.cerrar(); }
});

test("REAL: «Crear video» — ver plan (fragmentos, continuidad, memoria), generar sin ComfyUI queda pendiente y todo se valida", async () => {
  const dir = await tmp();
  const e = await arrancar(join(dir, "datos"));
  try {
    const u = await e.comoAdmin();
    const pag = await (await u.get("/crear-video")).text();
    assert.match(pag, /Pendiente de validación/); assert.match(pag, /name="prompt"/); assert.match(pag, /formaction="\/crear-video\/generar"/);
    // Vídeo largo con 2 escenas: plan por fragmentos con continuidad.
    const campos = { prompt: "Un gato astronauta", escenas: "El gato sale de la nave\nEl gato explora la luna", estilo: "Anime 2.5D", calidad: "720", duracion: "20", fps: "24", memoria: "bajo" };
    const plan = await (await u.post("/crear-video/plan", campos)).text();
    assert.match(plan, /fragmento\(s\)/); assert.match(plan, /frag-001/); assert.match(plan, /continuar/); assert.match(plan, /corte/); assert.match(plan, /fundido/);
    assert.match(plan, /No hay ningún modelo/); assert.match(plan, /Un gato astronauta/);
    // Generar → trabajo pendiente de validación (no se simula nada).
    const g = await u.post("/crear-video/generar", campos);
    assert.equal(g.status, 303);
    const t = await e.esperar((await e.ultimoTrabajo("crear-video")).id);
    assert.equal(t.estado, "pendiente-validacion"); assert.equal(t.salidas.length, 0); assert.match(t.mensaje!, /ComfyUI|modelo/);
    // Datos inválidos.
    for (const mal of [{ ...campos, prompt: "" }, { ...campos, calidad: "999" }, { ...campos, duracion: "99999" }, { ...campos, estilo: "<script>" }, { ...campos, referencias: ["../x"] }, { ...campos, referencias: ["a".repeat(36)] }]) {
      const antes = (await e.s.almacenes.trabajos.list()).length;
      const r = await u.post("/crear-video/generar", mal as never);
      assert.equal(r.status, 303);
      assert.equal((await e.s.almacenes.trabajos.list()).length, antes);
    }
    const hostil = await (await u.post("/crear-video/plan", { ...campos, prompt: `<script>alert(1)</script>` })).text();
    assert.ok(!hostil.includes("<script>alert(1)</script>"));
    // El estado persiste tras reiniciar: el trabajo sigue pendiente y reintentable.
    await e.cerrar();
    const e2 = await arrancar(join(dir, "datos"));
    assert.equal((await e2.s.almacenes.trabajos.get(t.id))!.estado, "pendiente-validacion");
    await e2.cerrar();
  } finally { await e.cerrar().catch(() => {}); }
});

test("SIMULADO (ComfyUI falso): la IA se habilita solo con motor + modelo en «recursos», y sin servidor real el trabajo falla sin simular salidas; el grafo es válido", async () => {
  const { validarGrafo } = await import("../../lib/lab/app/ejecutores/comfy.ts");
  const { grafoFragmento } = await import("../../lib/lab/app/ejecutores/video.ts");
  for (const img of [undefined, "ref.png"]) validarGrafo(grafoFragmento({ unet: "wan.safetensors", clip: "umt5.safetensors", vae: "wan_vae.safetensors", prompt: "x", negativo: "", ancho: 640, alto: 368, frames: 81, fps: 24, semilla: 1, imagenInicial: img }));
  const dir = await tmp();
  const comfyFalso = (async (url: string | URL | Request) => {
    const u = String(url);
    if (u.endsWith("/system_stats")) return new Response(JSON.stringify({ system: { comfyui_version: "falso" }, devices: [{ name: "GPU falsa", vram_total: 2 ** 33, vram_free: 2 ** 32 }] }));
    if (u.endsWith("/object_info")) return new Response("{}");
    throw new Error("sin red");
  }) as typeof fetch;
  const e = await arrancar(join(dir, "datos"), comfyFalso);
  try {
    const u = await e.comoAdmin();
    const datos = { prompt: "mar", estilo: "Auto", calidad: "360", duracion: "2", fps: "24", memoria: "medio" };
    await u.post("/crear-video/generar", datos);
    let t = await e.esperar((await e.ultimoTrabajo("crear-video")).id);
    assert.equal(t.estado, "pendiente-validacion"); assert.match(t.mensaje!, /modelo de vídeo/);
    // Con el modelo, el codificador y el VAE registrados, el ejecutor está disponible: intenta usar ComfyUI y falla sin inventar nada.
    const fila = (kind: string, name: string) => ({ id: name, name, kind, inventory: "instalado", usage: "activado-automatico", physicalPath: `/m/${name}` });
    await writeFile(join(dir, "datos", "tablas", "recursos.json"), JSON.stringify([fila("diffusion-video", "wan.safetensors"), fila("text-encoder", "umt5.safetensors"), fila("vae", "wan_vae.safetensors")]));
    await e.s.trabajos.reintentar({ id: "admin", rol: "admin" }, t.id);
    t = await e.esperar(t.id);
    assert.equal(t.estado, "fallido"); assert.equal(t.salidas.length, 0);
    // GENJUTSU / edición con IA: con motor y modelo fallan con el motivo de workflow pendiente, sin resultado simulado.
    assert.equal(await e.s.trabajos.disponibilidad().then((d) => d["editar-video-ia"]), null);
  } finally { await e.cerrar(); }
});

// ---------- Crear video: escenas (5 por defecto, hasta 12) ----------
test("REAL: «Crear video» muestra 5 casillas de escena y un botón para añadir hasta 12; el servidor rechaza 13", async () => {
  const dir = await tmp();
  const e = await arrancar(join(dir, "datos"));
  try {
    const u = await e.comoAdmin();
    const pag = await (await u.get("/crear-video")).text();
    assert.equal((pag.match(/name="escena"/g) ?? []).length, 5);
    assert.match(pag, /data-escena-mas/); assert.match(pag, /data-max="12"/);
    const campos = { prompt: "mar", estilo: "Auto", calidad: "360", duracion: "12", fps: "24", memoria: "medio" };
    const doce = Array.from({ length: 12 }, (_, i) => `escena ${i + 1}`);
    const antes = (await e.s.almacenes.trabajos.list()).length;
    assert.equal((await u.post("/crear-video/generar", { ...campos, escena: doce })).status, 303);
    assert.equal((await e.s.almacenes.trabajos.list()).length, antes + 1, "12 escenas se aceptan");
    const trece = [...doce, "escena 13"];
    assert.equal((await u.post("/crear-video/generar", { ...campos, escena: trece })).status, 303);
    assert.equal((await e.s.almacenes.trabajos.list()).length, antes + 1, "13 escenas se rechazan en el servidor");
    const plan = await (await u.post("/crear-video/plan", { ...campos, escena: trece })).text();
    assert.match(plan, /Máximo 12 escenas/);
    // Tras ver el plan con 7 escenas, el formulario conserva las 7 casillas (más de las 5 por defecto).
    const siete = await (await u.post("/crear-video/plan", { ...campos, escena: doce.slice(0, 7) })).text();
    assert.equal((siete.match(/name="escena"/g) ?? []).length, 7);
  } finally { await e.cerrar(); }
});

// ---------- Fragmentos: aprobar, rechazar y regenerar solo los elegidos ----------
test("REAL: panel de fragmentos de la cola — solo el dueño, aprobar/rechazar, regenerar sin motor queda «bloqueado» y la propuesta de calidad solo marca", async () => {
  const { crearManifiestoFragmentos, leerManifiestoFragmentos } = await import("../../lib/lab/continuidad/regeneracion.ts");
  const { mkdir } = await import("node:fs/promises");
  const dir = await tmp();
  const e = await arrancar(join(dir, "datos"));
  try {
    const admin = await e.comoAdmin();
    const ana = await e.comoInvitado("ana");
    const usuarios = await e.s.sesiones.listar();
    const idAdmin = usuarios.find((x) => x.nombre === "admin")!.id, idAna = usuarios.find((x) => x.nombre === "ana")!.id;
    const sembrar = async (id: string, owner: string) => {
      const d = join(dir, "datos", "salidas", owner, id);
      await mkdir(d, { recursive: true });
      const base = [];
      for (let i = 1; i <= 3; i++) {
        await sh("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", i === 2 ? "color=c=black:size=320x240:rate=24:duration=1" : "testsrc2=size=320x240:rate=24:duration=1", "-pix_fmt", "yuv420p", join(d, `frag-00${i}.mp4`)]);
        base.push({ id: `frag-00${i}`, archivo: `frag-00${i}.mp4`, frames: 24, usefulFrames: 24, overlapFrames: 0, continuesScene: false, transicion: "corte" as const, parametros: { prompt: `escena ${i}`, semilla: 10 + i } });
      }
      const m = await crearManifiestoFragmentos(d, { trabajoId: id, ownerId: owner, fps: 24, fragmentos: base });
      const { unirDesdeManifiesto } = await import("../../lib/lab/continuidad/regeneracion.ts");
      await unirDesdeManifiesto(d, m);
      const { informeCalidadVideo } = await import("../../lib/lab/app/ejecutores/calidad.ts");
      await informeCalidadVideo(d, "salida.mp4");
      const ahora = new Date().toISOString();
      await e.s.almacenes.trabajos.insert({ id, ownerId: owner, tipo: "crear-video", titulo: `Vídeo ${id}`, parametros: {}, estado: "completado", progreso: 1, etapa: null, mensaje: null,
        salidas: ["fragmentos-manifiesto.json", "informe-calidad.json", "salida.mp4"].map((nombre) => ({ nombre, mime: nombre.endsWith(".mp4") ? "video/mp4" : "application/json", bytes: 10 })), intentos: 1, queuedAt: ahora, iniciadoEn: ahora, terminadoEn: ahora, elementoId: null } as never);
      return d;
    };
    const dAdmin = await sembrar("t-admin", idAdmin);
    const dAna = await sembrar("t-ana", idAna);
    const antes = (await e.s.almacenes.trabajos.list()).length;
    // El dueño ve el panel con sus fragmentos y la propuesta de calidad (fragmento 2 negro).
    const cola = await (await admin.get("/cola")).text();
    assert.match(cola, /data-fragmentos/); assert.match(cola, /Regenerar los seleccionados/); assert.match(cola, /data-propuesta-calidad/); assert.match(cola, /frag-002/);
    // Privacidad: la administración NO ve los fragmentos ajenos, ni siquiera con «ver los de todos»; y no puede actuar sobre ellos.
    const todos = await (await admin.get("/cola?todos=1")).text();
    assert.equal((todos.match(/data-fragmentos/g) ?? []).length, 1, "solo el panel propio");
    const ajeno = await admin.post("/cola/t-ana/fragmentos", { accion: "aprobar", f: ["frag-001"] });
    assert.equal(ajeno.status, 303);
    assert.equal((await leerManifiestoFragmentos(dAna))!.fragmentos[0].estado, "pendiente");
    assert.equal((await admin.get("/cola/t-ana/fragmento/frag-001")).status, 404);
    // Y a la inversa: ana no puede tocar los del administrador ni ver su vídeo.
    await ana.post("/cola/t-admin/fragmentos", { accion: "aprobar", f: ["frag-001"] });
    assert.equal((await leerManifiestoFragmentos(dAdmin))!.fragmentos[0].estado, "pendiente");
    assert.equal((await ana.get("/cola/t-admin/fragmento/frag-001")).status, 404);
    const colaAna = await (await ana.get("/cola")).text();
    assert.ok(!colaAna.includes("t-admin"), "ana no ve el trabajo ni los fragmentos del administrador");
    assert.equal((colaAna.match(/data-fragmentos/g) ?? []).length, 1, "ana solo ve su propio panel");
    // El dueño reproduce un fragmento suyo.
    const v = await admin.get("/cola/t-admin/fragmento/frag-001");
    assert.equal(v.status, 200); assert.equal(v.headers.get("content-type"), "video/mp4");
    // Aprobar y rechazar.
    await admin.post("/cola/t-admin/fragmentos", { accion: "aprobar", f: ["frag-001", "frag-003"] });
    await admin.post("/cola/t-admin/fragmentos", { accion: "rechazar", f: ["frag-002"] });
    assert.deepEqual((await leerManifiestoFragmentos(dAdmin))!.fragmentos.map((f) => f.estado), ["aprobado", "rechazado", "aprobado"]);
    // Un aprobado no se regenera.
    await admin.post("/cola/t-admin/fragmentos", { accion: "regenerar", f: ["frag-001"] });
    assert.equal((await leerManifiestoFragmentos(dAdmin))!.fragmentos[0].version, 1);
    assert.equal((await e.s.almacenes.trabajos.list()).length, antes, "no se encoló nada");
    // Sin ComfyUI ni modelo: «Regenerar» deja el fragmento «bloqueado» con el motivo y NO encola ni simula.
    const r = await admin.post("/cola/t-admin/fragmentos", { accion: "regenerar", f: ["frag-002"], "prompt_frag-002": "otra cosa", "semilla_frag-002": "99" });
    assert.equal(r.status, 303);
    const m = (await leerManifiestoFragmentos(dAdmin))!;
    assert.equal(m.fragmentos[1].estado, "bloqueado"); assert.match(m.fragmentos[1].motivo!, /ComfyUI|modelo/);
    assert.equal(m.fragmentos[1].solicitud?.semilla, 99); assert.equal(m.fragmentos[1].solicitud?.prompt, "otra cosa");
    assert.equal((await e.s.almacenes.trabajos.list()).length, antes);
    assert.match(await (await admin.get("/cola")).text(), /Bloqueado/);
    // Semilla inválida: error y nada cambia.
    await admin.post("/cola/t-admin/fragmentos", { accion: "regenerar", f: ["frag-002"], "semilla_frag-002": "-5" });
    assert.equal((await leerManifiestoFragmentos(dAdmin))!.fragmentos[1].solicitud?.semilla, 99);
    // «Aceptar propuesta» en el vídeo de ana (nada aprobado): marca fragmentos, NO regenera ni encola.
    const marcar = await ana.post("/cola/t-ana/calidad/aceptar-propuesta", {});
    assert.equal(marcar.status, 303);
    const ma = (await leerManifiestoFragmentos(dAna))!;
    assert.ok(ma.fragmentos[1].estado === "rechazado" && ma.fragmentos[1].solicitud?.origen === "propuesta-calidad");
    assert.deepEqual(ma.fragmentos.map((f) => f.version), [1, 1, 1]);
    assert.equal((await e.s.almacenes.trabajos.list()).length, antes, "aceptar la propuesta no encola nada");
    // El administrador no puede aceptar la propuesta de otra persona.
    await admin.post("/cola/t-ana/calidad/aceptar-propuesta", {});
    assert.equal((await e.s.almacenes.trabajos.list()).length, antes);
  } finally { await e.cerrar(); }
});

test("SIMULADO (ComfyUI falso): con motor y modelo «Regenerar» encola un trabajo; si el motor falla los fragmentos vuelven a «rechazado» y los aprobados quedan idénticos", async () => {
  const { crearManifiestoFragmentos, leerManifiestoFragmentos } = await import("../../lib/lab/continuidad/regeneracion.ts");
  const { esperarCondicion } = await import("./ayudantes/esperar.ts");
  const { createHash } = await import("node:crypto");
  const { mkdir } = await import("node:fs/promises");
  const dir = await tmp();
  const comfyFalso = (async (url: string | URL | Request) => {
    const u = String(url);
    if (u.endsWith("/system_stats")) return new Response(JSON.stringify({ system: { comfyui_version: "falso" }, devices: [{ name: "GPU falsa", vram_total: 2 ** 33, vram_free: 2 ** 32 }] }));
    if (u.endsWith("/object_info")) return new Response("{}");
    throw new Error("sin red");
  }) as typeof fetch;
  const e = await arrancar(join(dir, "datos"), comfyFalso);
  try {
    const admin = await e.comoAdmin();
    const idAdmin = (await e.s.sesiones.listar()).find((x) => x.nombre === "admin")!.id;
    const fila = (kind: string, name: string) => ({ id: name, name, kind, inventory: "instalado", usage: "activado-automatico", physicalPath: `/m/${name}` });
    await writeFile(join(dir, "datos", "tablas", "recursos.json"), JSON.stringify([fila("diffusion-video", "wan.safetensors"), fila("text-encoder", "umt5.safetensors"), fila("vae", "wan_vae.safetensors")]));
    const d = join(dir, "datos", "salidas", idAdmin, "t-uno");
    await mkdir(d, { recursive: true });
    const base = [];
    for (let i = 1; i <= 2; i++) {
      await sh("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=320x240:rate=24:duration=1", "-pix_fmt", "yuv420p", join(d, `frag-00${i}.mp4`)]);
      base.push({ id: `frag-00${i}`, archivo: `frag-00${i}.mp4`, frames: 24, usefulFrames: 24, overlapFrames: 0, continuesScene: false, transicion: "corte" as const, parametros: { prompt: "x", negativo: "", estilo: "Auto", semilla: i, frames: 24, fps: 24, ancho: 320, alto: 240, modo: "inicio", continuaDe: null, indiceReferencia: null, archivoReferencia: null } });
    }
    await crearManifiestoFragmentos(d, { trabajoId: "t-uno", ownerId: idAdmin, fps: 24, fragmentos: base });
    const ahora = new Date().toISOString();
    await e.s.almacenes.trabajos.insert({ id: "t-uno", ownerId: idAdmin, tipo: "crear-video", titulo: "Vídeo uno", parametros: {}, estado: "completado", progreso: 1, etapa: null, mensaje: null,
      salidas: [{ nombre: "fragmentos-manifiesto.json", mime: "application/json", bytes: 10 }], intentos: 1, queuedAt: ahora, iniciadoEn: ahora, terminadoEn: ahora, elementoId: null } as never);
    const sha = async (n: string) => createHash("sha256").update(await readFile(join(d, n))).digest("hex");
    const aprobado = await sha("frag-001.mp4");
    await admin.post("/cola/t-uno/fragmentos", { accion: "aprobar", f: ["frag-001"] });
    await admin.post("/cola/t-uno/fragmentos", { accion: "rechazar", f: ["frag-002"] });
    await admin.post("/cola/t-uno/fragmentos", { accion: "regenerar", f: ["frag-002"] });
    const reg = await e.ultimoTrabajo("regenerar-fragmentos");
    assert.ok(reg, "se encoló el trabajo de regeneración");
    assert.deepEqual((reg.parametros as { ids: string[] }).ids, ["frag-002"]);
    const t = await e.esperar(reg.id);
    assert.equal(t.estado, "fallido", "ComfyUI falso no genera vídeo: el trabajo falla sin inventar nada");
    const esp = await esperarCondicion("fragmento restaurado", async () => { const m = await leerManifiestoFragmentos(d); return m!.fragmentos[1].estado !== "regenerando" ? m : null; });
    assert.equal(esp.fragmentos[1].estado, "rechazado"); assert.equal(esp.fragmentos[1].version, 1);
    assert.equal(await sha("frag-001.mp4"), aprobado, "el aprobado queda idéntico");
    assert.equal(esp.fragmentos[0].sha256, aprobado);
  } finally { await e.cerrar(); }
});

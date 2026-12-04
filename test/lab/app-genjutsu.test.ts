// Pruebas de GENJUTSU CONTROL (aplicación de laboratorio). REAL = servidor HTTP, disco, persistencia y ffmpeg reales;
// SIMULADO = el resultado de la IA (clip de prueba/render) se marca como completado a mano: ComfyUI y modelos NO existen aquí.
import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile } from "node:fs/promises";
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

type Entorno = Awaited<ReturnType<typeof arrancar>>;
async function arrancar(datos: string, fetchMotor: typeof fetch = sinRed) {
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
async function crearClip(dir: string, nombre: string, o: { seg?: number; audio?: boolean; filtro?: string } = {}): Promise<string> {
  const ruta = join(dir, nombre);
  const args = ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", `testsrc=s=320x240:r=10:d=${o.seg ?? 4}`];
  if (o.audio !== false) args.push("-f", "lavfi", "-i", `sine=f=440:d=${o.seg ?? 4}`);
  if (o.filtro) args.push("-vf", o.filtro);
  args.push("-c:v", "libx264", "-crf", "10", "-pix_fmt", "yuv420p", ...(o.audio !== false ? ["-c:a", "aac", "-shortest"] : []), ruta);
  await sh("ffmpeg", args);
  return ruta;
}
async function sondear(ruta: string) {
  const j = JSON.parse((await sh("ffprobe", ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", ruta])).toString());
  const v = j.streams.find((x: { codec_type: string }) => x.codec_type === "video");
  return { dur: Number(j.format.duration), w: v ? Number(v.width) : 0, h: v ? Number(v.height) : 0, frames: v ? Number(v.nb_frames) : 0, audio: j.streams.some((x: { codec_type: string }) => x.codec_type === "audio") };
}
/** Fotogramas en gris (rawvideo) de un archivo: array de buffers W*H. */
async function grises(ruta: string, w: number, h: number): Promise<Buffer[]> {
  const b = await sh("ffmpeg", ["-hide_banner", "-loglevel", "error", "-i", ruta, "-vf", "format=gray", "-f", "rawvideo", "-"]);
  const n = w * h, r: Buffer[] = [];
  for (let i = 0; i + n <= b.length; i += n) r.push(b.subarray(i, i + n));
  return r;
}
/** Diferencia media absoluta entre dos fotogramas dentro de una caja (px). */
function dif(a: Buffer, b: Buffer, w: number, caja: { x0: number; y0: number; x1: number; y1: number }): number {
  let t = 0, n = 0;
  for (let y = caja.y0; y < caja.y1; y++) for (let x = caja.x0; x < caja.x1; x++) { t += Math.abs(a[y * w + x] - b[y * w + x]); n++; }
  return t / n;
}


async function png(dir: string, nombre: string): Promise<Uint8Array> {
  const r = join(dir, nombre);
  await sh("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "color=c=red:s=64x64:d=1", "-frames:v", "1", r]);
  return new Uint8Array(await readFile(r));
}
type U = Awaited<ReturnType<Entorno["comoAdmin"]>>;
const idDe = (r: Response) => /f=([\w-]+)/.exec(r.headers.get("location") ?? "")![1];
const flujos = async (e: Entorno) => JSON.parse(await readFile(join(e.s.datos, "tablas", "genjutsu-flujos.json"), "utf8")) as Array<Record<string, any>>;
async function marcarCompletado(e: Entorno, id: string) {
  await e.s.almacenes.trabajos.update(id, { estado: "completado", progreso: 1, salidas: [{ nombre: "salida.mp4", mime: "video/mp4", bytes: 1 }] });
}
async function prepararSwap(e: Entorno, u: U, dir: string) {
  const v = (await u.subir(new Uint8Array(await readFile(await crearClip(dir, "o.mp4", { seg: 6 }))), "origen.mp4")).id;
  const ref = (await u.subir(await png(dir, "ref.png"), "gato.png")).id;
  const f = idDe(await u.post("/genjutsu-control/nuevo", { modo: "intercambio-movimiento", v, nombre: "Gatos" }));
  return { v, ref, f };
}

test("REAL: flujo completo de «Intercambio de movimiento» (identidades manuales → controles → consentimiento → prueba → aprobación → render) con estado persistido", async () => {
  const dir = await tmp();
  const datos = join(dir, "datos");
  let e = await arrancar(datos);
  try {
    const u = await e.comoAdmin();
    const { v, ref, f } = await prepararSwap(e, u, dir);
    let pag = await (await u.get(`/genjutsu-control/intercambio-movimiento?f=${f}`)).text();
    assert.match(pag, /detección automática de identidades necesita un modelo/); assert.match(pag, /Pendiente de validación/);
    // Sin identidades no se puede confirmar.
    await u.post(`/genjutsu-control/${f}/confirmar`, {});
    assert.equal((await flujos(e))[0].estado, "detectar");
    // Identidades a mano (recuadros en %), con miniatura real recortada por ffmpeg.
    for (const [x, y] of [["5", "10"], ["55", "10"]]) assert.equal((await u.post(`/genjutsu-control/${f}/identidad`, { t: "1", x, y, w: "40", h: "70" })).status, 303);
    const mini = await u.get(`/genjutsu-control/miniatura/${f}/id1`);
    assert.equal(mini.status, 200); assert.equal(mini.headers.get("content-type"), "image/jpeg");
    assert.equal((await flujos(e))[0].panel.identities.length, 2);
    await u.post(`/genjutsu-control/${f}/confirmar`, {});
    assert.equal((await flujos(e))[0].estado, "asignar");
    // Probar sin referencia o sin consentimiento → rechazado y sin trabajos.
    await u.post(`/genjutsu-control/${f}/probar`, {});
    assert.equal((await e.s.almacenes.trabajos.list()).length, 0);
    const panel = { [`ref_id1`]: ref, [`int_id1`]: "0.6", [`ref_id2`]: ref, [`int_id2`]: "0.9", p_ritmo: "1", p_gestos: "1", p_audio: "1", test_ini: "0", test_dur: "3" };
    await u.post(`/genjutsu-control/${f}/panel`, panel);
    // Selector de anatomía del sustituto por identidad: se muestra con las 5 anatomías y «humanoide» por defecto.
    pag = await (await u.get(`/genjutsu-control/intercambio-movimiento?f=${f}`)).text();
    assert.equal((pag.match(/El sustituto es/g) ?? []).length, 2);
    assert.match(pag, /<select name="anat_id1">/); assert.match(pag, /<select name="anat_id2">/);
    assert.equal((pag.match(/<option value="(humanoide|cuadrupedo|ave|serpentiforme|otro)"/g) ?? []).length, 10);
    assert.match(pag, /<option value="humanoide" selected>/);
    // Una anatomía inválida se rechaza sin cambiar el flujo.
    assert.equal((await u.post(`/genjutsu-control/${f}/panel`, { ...panel, anat_id1: "dragon" })).status, 303);
    assert.deepEqual((await flujos(e))[0].anatomias, { id1: "humanoide", id2: "humanoide" });
    // Dos gatos: la anatomía se guarda por identidad y se muestra seleccionada.
    await u.post(`/genjutsu-control/${f}/panel`, { ...panel, anat_id1: "cuadrupedo", anat_id2: "cuadrupedo" });
    assert.deepEqual((await flujos(e))[0].anatomias, { id1: "cuadrupedo", id2: "cuadrupedo" });
    pag = await (await u.get(`/genjutsu-control/intercambio-movimiento?f=${f}`)).text();
    assert.equal((pag.match(/<option value="cuadrupedo" selected>/g) ?? []).length, 2);
    await u.post(`/genjutsu-control/${f}/panel`, panel);
    await u.post(`/genjutsu-control/${f}/probar`, {});
    assert.equal((await e.s.almacenes.trabajos.list()).length, 0, "la misma referencia en dos identidades exige permiso explícito");
    await u.post(`/genjutsu-control/${f}/panel`, { ...panel, compartir: ref });
    await u.post(`/genjutsu-control/${f}/probar`, {});
    assert.equal((await e.s.almacenes.trabajos.list()).length, 0, "falta el consentimiento");
    assert.equal((await u.post(`/genjutsu-control/${f}/consentimiento`, { identidad: "id1", referencia: ref })).status, 303);
    assert.equal((await flujos(e))[0].consentimientos.length, 0, "sin marcar la declaración no se registra");
    for (const i of ["id1", "id2"]) await u.post(`/genjutsu-control/${f}/consentimiento`, { identidad: i, referencia: ref, acepto: "1" });
    assert.equal((await flujos(e))[0].consentimientos.length, 2);
    // Clip de prueba: sin ComfyUI queda pendiente de validación (no se simula).
    await u.post(`/genjutsu-control/${f}/probar`, {});
    let fila = (await flujos(e))[0];
    assert.equal(fila.estado, "probar");
    const prueba = await e.esperar(fila.pruebaTrabajoId);
    assert.equal(prueba.tipo, "genjutsu"); assert.equal(prueba.estado, "pendiente-validacion"); assert.match(prueba.mensaje!, /ComfyUI/);
    assert.deepEqual([(prueba.parametros as any).inicio, (prueba.parametros as any).fin, (prueba.parametros as any).fase], [0, 3, "prueba"]);
    assert.deepEqual((prueba.parametros as any).peticion.anatomias, { id1: "humanoide", id2: "humanoide" }, "la petición incluye anatomias");
    assert.match(await (await u.get(`/genjutsu-control/intercambio-movimiento?f=${f}`)).text(), /Pendiente de validación/);
    // No se puede aprobar sin clip de prueba ni renderizar sin aprobación.
    await u.post(`/genjutsu-control/${f}/aprobar`, { clip: prueba.id });
    assert.equal((await flujos(e))[0].estado, "probar");
    await u.post(`/genjutsu-control/${f}/renderizar`, {});
    assert.equal((await e.s.almacenes.trabajos.list()).length, 1);
    // Reinicio: el estado del flujo se recupera tal cual.
    await e.cerrar();
    e = await arrancar(datos);
    const u2 = await e.sesion(u.cookie);
    fila = (await flujos(e))[0];
    assert.equal(fila.estado, "probar"); assert.equal(fila.panel.identities.length, 2); assert.equal(fila.consentimientos.length, 2);
    assert.match(await (await u2.get(`/genjutsu-control/intercambio-movimiento?f=${f}`)).text(), /Identidad 2/);
    // SIMULADO: la IA «termina» la prueba → el clip queda registrado; se aprueba; el render se encola y termina.
    await marcarCompletado(e, prueba.id);
    await u2.get(`/genjutsu-control/intercambio-movimiento?f=${f}`);
    assert.equal((await flujos(e))[0].testClipId, prueba.id);
    await u2.post(`/genjutsu-control/${f}/aprobar`, { clip: "otro-clip" });
    assert.equal((await flujos(e))[0].estado, "probar", "una aprobación de otro clip se rechaza");
    await u2.post(`/genjutsu-control/${f}/aprobar`, { clip: prueba.id });
    assert.equal((await flujos(e))[0].estado, "aprobar");
    // Cambiar un control invalida prueba y aprobación (vuelve a asignar).
    await u2.post(`/genjutsu-control/${f}/panel`, { ...panel, compartir: ref, int_id1: "0.3" });
    fila = (await flujos(e))[0];
    assert.equal(fila.estado, "asignar"); assert.equal(fila.testClipId, undefined); assert.equal(fila.aprobacion, undefined);
    await u2.post(`/genjutsu-control/${f}/probar`, {});
    const prueba2 = await e.esperar((await flujos(e))[0].pruebaTrabajoId);
    await marcarCompletado(e, prueba2.id);
    await u2.get(`/genjutsu-control/intercambio-movimiento?f=${f}`);
    await u2.post(`/genjutsu-control/${f}/aprobar`, { clip: prueba2.id });
    await u2.post(`/genjutsu-control/${f}/renderizar`, {});
    fila = (await flujos(e))[0];
    assert.equal(fila.estado, "renderizar");
    const render = await e.esperar(fila.renderTrabajoId);
    assert.deepEqual([(render.parametros as any).fase, (render.parametros as any).inicio, (render.parametros as any).fin], ["completo", 0, 6]);
    await marcarCompletado(e, render.id);
    assert.match(await (await u2.get(`/genjutsu-control/intercambio-movimiento?f=${f}`)).text(), /Resultado/);
    assert.equal((await flujos(e))[0].estado, "completado");
    assert.equal((await u2.post(`/genjutsu-control/${f}/eliminar`, {})).status, 303);
    assert.equal((await flujos(e)).length, 0);
    void v;
  } finally { await e.cerrar(); }
});

test("REAL: «Crear video con referencia» usa el mismo flujo con su modo (prompt, referencias, consentimiento, prueba pendiente)", async () => {
  const dir = await tmp();
  const e = await arrancar(join(dir, "datos"));
  try {
    const u = await e.comoAdmin();
    const { ref, f } = await (async () => {
      const v = (await u.subir(new Uint8Array(await readFile(await crearClip(dir, "o.mp4", { seg: 8 }))), "origen.mp4")).id;
      const ref = (await u.subir(await png(dir, "ref.png"), "ref.png")).id;
      return { ref, f: idDe(await u.post("/genjutsu-control/nuevo", { modo: "video-referencia", v })) };
    })();
    assert.equal((await u.post("/genjutsu-control/nuevo", { modo: "video-referencia", v: "" })).status, 303);
    assert.equal((await flujos(e)).length, 1);
    const pag = await (await u.get(`/genjutsu-control/video-referencia?f=${f}`)).text();
    assert.match(pag, /Cómo quieres reinterpretar/); assert.ok(!pag.includes("Identidad 1"));
    assert.equal((await u.get(`/genjutsu-control/intercambio-movimiento?f=${f}`)).status, 404, "otro modo, otro flujo");
    // Sin prompt → rechazado.
    await u.post(`/genjutsu-control/${f}/panel`, { prompt: "  ", p_ritmo: "1", test_ini: "0", test_dur: "2" });
    assert.equal((await flujos(e))[0].refVideo.prompt, "");
    await u.post(`/genjutsu-control/${f}/panel`, { prompt: "Gatos convertidos en ratones medievales", refs: ref, p_ritmo: "1", p_audio: "1", test_ini: "2", test_dur: "5" });
    await u.post(`/genjutsu-control/${f}/probar`, {});
    assert.equal((await e.s.almacenes.trabajos.list()).length, 0, "falta consentimiento");
    await u.post(`/genjutsu-control/${f}/consentimiento`, { identidad: "video", referencia: ref, acepto: "1" });
    await u.post(`/genjutsu-control/${f}/probar`, {});
    const fila = (await flujos(e))[0];
    assert.equal(fila.estado, "probar");
    const t = await e.esperar(fila.pruebaTrabajoId);
    assert.equal(t.estado, "pendiente-validacion");
    assert.deepEqual([(t.parametros as any).herramienta, (t.parametros as any).inicio, (t.parametros as any).fin], ["video-referencia", 2, 7]);
    // Cancelar cancela también el trabajo en espera.
    await u.post(`/genjutsu-control/${f}/cancelar`, {});
    assert.equal((await flujos(e))[0].estado, "cancelado");
    assert.equal((await e.s.almacenes.trabajos.get(t.id))!.estado, "cancelado");
  } finally { await e.cerrar(); }
});

test("REAL: GENJUTSU — aislamiento, CSRF y datos hostiles", async () => {
  const dir = await tmp();
  const e = await arrancar(join(dir, "datos"));
  try {
    const admin = await e.comoAdmin();
    const ana = await e.comoInvitado("ana");
    const { f, ref } = await prepararSwap(e, ana, dir);
    // Ni la administración ni otro usuario ven flujos ajenos.
    for (const quien of [admin, await e.comoInvitado("beto")]) {
      assert.equal((await quien.get(`/genjutsu-control/intercambio-movimiento?f=${f}`)).status, 404);
      assert.equal((await quien.get(`/genjutsu-control/miniatura/${f}/id1`)).status, 404);
      for (const accion of ["identidad", "confirmar", "panel", "probar", "aprobar", "renderizar", "cancelar", "eliminar", "consentimiento", "reasignar", "quitar-identidad"]) {
        const r = await quien.post(`/genjutsu-control/${f}/${accion}`, { x: "1", y: "1", w: "5", h: "5" });
        assert.equal(r.status, 303); assert.equal((await flujos(e))[0].estado, "detectar");
      }
    }
    const lista = await (await admin.get("/genjutsu-control")).text();
    assert.ok(!lista.includes(f), "la portada no lista flujos ajenos");
    // No se puede crear un flujo con el vídeo o referencia de otro.
    const vAdmin = (await admin.subir(new Uint8Array(await readFile(await crearClip(dir, "x.mp4", { seg: 2 }))), "x.mp4")).id;
    const antes = (await flujos(e)).length;
    await ana.post("/genjutsu-control/nuevo", { modo: "intercambio-movimiento", v: vAdmin });
    await ana.post("/genjutsu-control/nuevo", { modo: "borrar", v: vAdmin });
    await ana.post("/genjutsu-control/nuevo", { modo: "video-referencia", v: "../../x" });
    assert.equal((await flujos(e)).length, antes);
    // Recuadros hostiles.
    for (const c of ([{ x: "90", y: "0", w: "50", h: "10" }, { x: "-5", y: "0", w: "10", h: "10" }, { x: "a", y: "0", w: "10", h: "10" }, { x: "0", y: "0", w: "0", h: "0" }, { x: "0", y: "0", w: "10", h: "10", t: "999" }] as Record<string, string>[]))
      await ana.post(`/genjutsu-control/${f}/identidad`, c);
    assert.equal((await flujos(e))[0].panel.identities.length, 0);
    for (let i = 0; i < 10; i++) await ana.post(`/genjutsu-control/${f}/identidad`, { x: "1", y: "1", w: "5", h: "5" });
    assert.equal((await flujos(e))[0].panel.identities.length, 8, "máximo 8 identidades");
    await ana.post(`/genjutsu-control/${f}/confirmar`, {});
    // Referencia ajena (imagen del admin) → la prueba se rechaza aunque exista consentimiento declarado.
    const refAdmin = (await admin.subir(await png(dir, "r2.png"), "r2.png")).id;
    const base = { p_ritmo: "1", test_ini: "0", test_dur: "2" };
    await ana.post(`/genjutsu-control/${f}/panel`, { ...base, ref_id1: refAdmin, int_id1: "0.5" });
    await ana.post(`/genjutsu-control/${f}/consentimiento`, { identidad: "id1", referencia: refAdmin, acepto: "1" });
    await ana.post(`/genjutsu-control/${f}/probar`, {});
    assert.equal((await e.s.almacenes.trabajos.list()).length, 0, "no se puede usar la referencia de otro usuario");
    // Datos hostiles en el panel.
    for (const p of [{ ...base, test_dur: "99" }, { ...base, test_ini: "-1" }, { ...base, test_ini: "999" }, { ...base, ref_id1: ref, int_id1: "7" }, { ...base, ref_id1: "<script>", int_id1: "0.5" }]) {
      const r = await ana.post(`/genjutsu-control/${f}/panel`, p);
      assert.equal(r.status, 303);
    }
    const p1 = (await flujos(e))[0].panel;
    assert.ok(p1.controls.every((c: any) => c.intensity >= 0 && c.intensity <= 1));
    // Consentimiento de un par no asignado → rechazado.
    await ana.post(`/genjutsu-control/${f}/consentimiento`, { identidad: "id3", referencia: ref, acepto: "1" });
    assert.ok((await flujos(e))[0].consentimientos.every((c: any) => c.referenceId !== ref));
    // CSRF ausente → rechazado.
    const sin = await e.ir(`/genjutsu-control/${f}/cancelar`, { method: "POST", headers: { cookie: ana.cookie, "content-type": "application/x-www-form-urlencoded" }, body: "" });
    assert.equal(sin.status, 303); assert.notEqual((await flujos(e))[0].estado, "cancelado");
    // Nombre con HTML se escapa.
    await ana.post("/genjutsu-control/nuevo", { modo: "video-referencia", v: (await e.s.subidas.listar({ id: "ana" }, "video"))[0].id, nombre: "<img src=x onerror=alert(1)>" });
    assert.ok(!(await (await ana.get("/genjutsu-control")).text()).includes("<img src=x onerror"));
  } finally { await e.cerrar(); }
});

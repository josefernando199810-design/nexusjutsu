// GENJUTSU CONTROL (bloque U1): puntos iniciales por personaje (clic sobre el primer fotograma), topología de pose del origen,
// interpolación (RIFE), restauración (SeedVR2) y estado de las 16 etapas del último trabajo en la pantalla.
// REAL: servidor HTTP en 127.0.0.1, servicios y disco reales, ffmpeg real (fotograma extraído en el servidor y etapas 1/6/16), Chromium
// real (clic sobre la imagen) y Chromium sin JavaScript. SIMULADO: nada de IA (ComfyUI no existe aquí): las etapas de GPU quedan «bloqueada».
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crearEjecutores } from "../../lib/lab/app/ejecutores/index.ts";
import { ejecutarEtapasGenjutsu } from "../../lib/lab/app/ejecutores/genjutsu-etapas.ts";
import { crearAplicacion } from "../../lib/lab/app/servidor.ts";
import { crearServicios, type Servicios } from "../../lib/lab/app/servicios.ts";
import { esperarCondicion } from "./ayudantes/esperar.ts";

const require = createRequire(import.meta.url);
const sinRed = (async () => { throw new Error("sin red"); }) as typeof fetch;
const sh = (cmd: string, args: string[]) => new Promise<Buffer>((ok, mal) => execFile(cmd, args, { encoding: "buffer", maxBuffer: 64 * 1024 * 1024 }, (e, o, er) => (e ? mal(new Error(String(er))) : ok(o as Buffer))));

async function arrancar() {
  const dir = await mkdtemp(join(tmpdir(), "nx-gjp-"));
  const s: Servicios = await crearServicios({ datos: join(dir, "datos"), ejecutores: crearEjecutores, motor: { fetch: sinRed, cacheMs: 0 } });
  await s.arrancar();
  const srv: Server = await crearAplicacion(s, { registro: () => {} }).escuchar(0);
  const base = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
  const ir = (ruta: string, init: RequestInit = {}) => fetch(base + ruta, { redirect: "manual", ...init });
  async function sesion(cookie: string) {
    const html = await (await ir("/", { headers: { cookie } })).text();
    const csrf = /name="nx-csrf" content="([^"]+)"/.exec(html)![1];
    const post = (ruta: string, campos: Record<string, string | string[]>) => {
      const f = new URLSearchParams({ _csrf: csrf });
      for (const [k, v] of Object.entries(campos)) for (const x of ([] as string[]).concat(v)) f.append(k, x);
      return ir(ruta, { method: "POST", headers: { cookie, "content-type": "application/x-www-form-urlencoded" }, body: f.toString() });
    };
    const get = (ruta: string) => ir(ruta, { headers: { cookie } });
    const subir = async (bytes: Uint8Array, nombre: string) => {
      const r = await ir("/api/subidas", { method: "POST", headers: { cookie, "x-csrf": csrf, "x-nombre": encodeURIComponent(nombre), "content-type": "application/octet-stream" }, body: Buffer.from(bytes) });
      assert.equal(r.status, 201, await r.clone().text());
      return (await r.json()) as { id: string };
    };
    return { cookie, csrf, post, get, subir };
  }
  const r = await ir("/bienvenida", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "nombre=admin&contrasena=contrasena-larga" });
  const admin = await sesion(r.headers.get("set-cookie")!.split(";")[0]);
  await s.sesiones.crearUsuario({ nombre: "ana", rol: "guest", contrasena: "contrasena-larga" });
  const { token } = await s.sesiones.entrar("ana", "contrasena-larga");
  const ana = await sesion(`nx_sesion=${encodeURIComponent(token)}`);
  const cerrar = async () => { srv.closeAllConnections(); srv.close(); await s.trabajos.detener(); };
  return { s, dir, base, admin, ana, cerrar };
}
type Entorno = Awaited<ReturnType<typeof arrancar>>;

async function crearClip(dir: string, nombre: string, seg = 6): Promise<string> {
  const ruta = join(dir, nombre);
  await sh("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", `testsrc=s=320x240:r=10:d=${seg}`, "-f", "lavfi", "-i", `sine=f=440:d=${seg}`, "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", ruta]);
  return ruta;
}
async function png(dir: string, nombre: string, color: string): Promise<Uint8Array> {
  const r = join(dir, nombre);
  await sh("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", `color=c=${color}:s=64x64:d=1`, "-frames:v", "1", r]);
  return new Uint8Array(await readFile(r));
}
const flash = (r: Response) => { const m = /nx_flash=([^;]*)/.exec(r.headers.get("set-cookie") ?? ""); return m ? JSON.parse(decodeURIComponent(m[1])) as { tipo: string; texto: string } : null; };
const falla = (r: Response, re: RegExp, msg = "") => { assert.equal(r.status, 303, msg); const f = flash(r); assert.equal(f?.tipo, "error", `${msg}: se esperaba un error y llegó ${JSON.stringify(f)}`); assert.match(f!.texto, re, msg); };
const idDe = (r: Response) => /f=([\w-]+)/.exec(r.headers.get("location") ?? "")![1];
const flujos = async (e: Entorno) => JSON.parse(await readFile(join(e.s.datos, "tablas", "genjutsu-flujos.json"), "utf8")) as Array<Record<string, any>>;
const URL_SWAP = (f: string) => `/genjutsu-control/intercambio-movimiento?f=${f}`;

/** Flujo de intercambio con 2 identidades confirmadas, referencias distintas asignadas y consentimiento registrado (listo para probar). */
async function prepararSwap(e: Entorno) {
  const u = e.ana;
  const clip = await crearClip(e.dir, "o.mp4");
  const v = (await u.subir(new Uint8Array(await readFile(clip)), "origen.mp4")).id;
  const ref1 = (await u.subir(await png(e.dir, "r1.png", "red"), "uno.png")).id, ref2 = (await u.subir(await png(e.dir, "r2.png", "blue"), "dos.png")).id;
  const f = idDe(await u.post("/genjutsu-control/nuevo", { modo: "intercambio-movimiento", v, nombre: "Dos gatos" }));
  for (const [x, y] of [["5", "10"], ["55", "10"]]) await u.post(`/genjutsu-control/${f}/identidad`, { t: "0", x, y, w: "40", h: "70" });
  await u.post(`/genjutsu-control/${f}/confirmar`, {});
  await u.post(`/genjutsu-control/${f}/panel`, { ref_id1: ref1, int_id1: "0.6", ref_id2: ref2, int_id2: "0.9", p_ritmo: "1", p_gestos: "1", p_audio: "1", test_ini: "0", test_dur: "3" });
  for (const [i, r] of [["id1", ref1], ["id2", ref2]]) await u.post(`/genjutsu-control/${f}/consentimiento`, { identidad: i, referencia: r, acepto: "1" });
  return { v, f, clip, ref1, ref2 };
}

test("REAL: el primer fotograma lo extrae el servidor con ffmpeg y la pantalla ofrece puntos, topología, interpolar y restaurar (también sin JS: campos X/Y)", async () => {
  const e = await arrancar();
  try {
    const { v, f } = await prepararSwap(e);
    const fot = await e.ana.get(`/editar-video/fotograma/${v}?t=0`);
    assert.equal(fot.status, 200); assert.equal(fot.headers.get("content-type"), "image/jpeg");
    const bytes = new Uint8Array(await fot.arrayBuffer());
    assert.deepEqual([...bytes.slice(0, 3)], [0xff, 0xd8, 0xff], "es un JPEG real");
    const html = await (await e.ana.get(URL_SWAP(f))).text();
    assert.match(html, /Puntos y etapas opcionales/);
    assert.match(html, new RegExp(`src="/editar-video/fotograma/${v}\\?t=0"`));
    for (const id of ["id1", "id2"]) assert.match(html, new RegExp(`name="pt_${id}_x"[^>]*data-pt-x="${id}"`));
    assert.match(html, /name="topologia"/); for (const t of ["coco17", "dwpose133", "ap10k17"]) assert.match(html, new RegExp(`<option value="${t}"`));
    assert.match(html, /name="interpolar"/); assert.match(html, /name="fps_interp"/); assert.match(html, /name="restaurar"/);
    assert.match(html, /sin JavaScript escribe la X y la Y/);
    assert.doesNotMatch(html, /<script(?![^>]*src=)[^>]*>[^<]/, "sin JavaScript en línea (CSP)");
  } finally { await e.cerrar(); }
});

test("validación en el servidor: puntos fuera del fotograma, X sin Y, personaje inexistente, topología, fps de interpolación; aviso si con varios personajes falta algún punto", async () => {
  const e = await arrancar();
  try {
    const u = e.ana;
    const { f, ref1 } = await prepararSwap(e);
    const ruta = `/genjutsu-control/${f}/opciones`;
    falla(await u.post(ruta, { pt_id1_x: "120", pt_id1_y: "10" }), /dentro del fotograma/, "x > 100");
    falla(await u.post(ruta, { pt_id1_x: "-1", pt_id1_y: "10" }), /dentro del fotograma/, "x < 0");
    falla(await u.post(ruta, { pt_id1_x: "abc", pt_id1_y: "10" }), /dentro del fotograma/, "no numérico");
    falla(await u.post(ruta, { pt_id1_x: "20" }), /indica la X y la Y/, "solo una coordenada");
    falla(await u.post(ruta, { pt_id9_x: "20", pt_id9_y: "20" }), /no existe en este flujo/, "personaje inexistente");
    falla(await u.post(ruta, { topologia: "humanoide99" }), /topología/, "topología desconocida");
    falla(await u.post(ruta, { interpolar: "1", fps_interp: "" }), /fotogramas por segundo objetivo/, "sin objetivo");
    falla(await u.post(ruta, { interpolar: "1", fps_interp: "10" }), /debe superar los 10 fps/, "el objetivo no supera los fps del vídeo");
    falla(await u.post(ruta, { interpolar: "1", fps_interp: "500" }), /fotogramas por segundo objetivo/, "más de 240");
    falla(await u.post(ruta, { topologia: "ap10k17" }), /No hay mapa de transferencia/, "un origen animal no mueve a un personaje humanoide");
    assert.equal((await flujos(e))[0].opciones, undefined, "los rechazos no guardan nada");
    // Un solo punto con dos personajes con referencia: la pantalla avisa (SAM 2 necesita el de cada uno); no se bloquea ni se inventa el otro.
    assert.equal((await u.post(ruta, { pt_id1_x: "25", pt_id1_y: "45" })).status, 303);
    assert.deepEqual((await flujos(e))[0].opciones.puntos, { id1: [{ x: 0.25, y: 0.45 }] });
    const html = await (await u.get(URL_SWAP(f))).text();
    assert.match(html, /data-faltan-puntos[^>]*>Hay varios personajes con referencia y falta el punto de: Identidad 2.*quedará bloqueada/);
    await u.post(ruta, { pt_id1_x: "25", pt_id1_y: "45", pt_id2_x: "60", pt_id2_y: "50" });
    assert.doesNotMatch(await (await u.get(URL_SWAP(f))).text(), /data-faltan-puntos/);
    await u.post(ruta, { pt_id1_x: "25", pt_id1_y: "45" });
    // Una referencia compartida con otra persona no cambia nada: el aislamiento por dueño lo da el flujo (404 para el admin).
    assert.equal((await e.admin.get(URL_SWAP(f))).status, 404);
    falla(await e.admin.post(ruta, { pt_id1_x: "1", pt_id1_y: "1" }), /Flujo no encontrado/, "un POST ajeno se rechaza (convención de la app: 303 con aviso)");
    assert.deepEqual((await flujos(e))[0].opciones.puntos, { id1: [{ x: 0.25, y: 0.45 }] }, "y no cambia nada");
    void ref1;
  } finally { await e.cerrar(); }
});

test("la petición del trabajo lleva topologiaOrigen, puntos (0..1), interpolar+fpsInterpolado y restaurar; el estado de las 16 etapas del trabajo se muestra con su motivo", async () => {
  const e = await arrancar();
  try {
    const u = e.ana;
    const { f, clip, ref1, ref2 } = await prepararSwap(e);
    // Origen animal (AP-10K): los sustitutos deben ser cuadrúpedos (si no, la transferencia no existe y se rechaza).
    await u.post(`/genjutsu-control/${f}/panel`, { ref_id1: ref1, int_id1: "0.6", ref_id2: ref2, int_id2: "0.9", anat_id1: "cuadrupedo", anat_id2: "cuadrupedo", p_ritmo: "1", p_gestos: "1", p_audio: "1", test_ini: "0", test_dur: "3" });
    const ok = await u.post(`/genjutsu-control/${f}/opciones`, { topologia: "ap10k17", pt_id1_x: "25", pt_id1_y: "45.5", pt_id2_x: "75", pt_id2_y: "40", interpolar: "1", fps_interp: "30", restaurar: "1" });
    assert.equal(ok.status, 303); assert.equal(flash(ok)?.tipo, "ok");
    const pag = await (await u.get(URL_SWAP(f))).text();
    assert.match(pag, /name="pt_id1_x"[^>]*value="25"/); assert.match(pag, /name="pt_id1_y"[^>]*value="45.5"/);
    assert.match(pag, /<option value="ap10k17" selected>/); assert.match(pag, /name="interpolar" value="1" checked/); assert.match(pag, /name="restaurar" value="1" checked/);
    await u.post(`/genjutsu-control/${f}/probar`, {});
    const fila = (await flujos(e))[0];
    const trabajo = await esperarCondicion("el trabajo de prueba termina de procesarse", async () => { const t = await e.s.almacenes.trabajos.get(fila.pruebaTrabajoId); return t && ["pendiente-validacion", "completado", "fallido"].includes(t.estado) ? t : null; });
    assert.equal(trabajo.estado, "pendiente-validacion", "sin ComfyUI queda pendiente (no se simula)");
    const pet = (trabajo.parametros as any).peticion;
    assert.equal(pet.topologiaOrigen, "ap10k17");
    assert.deepEqual(pet.puntos, { id1: [{ x: 0.25, y: 0.455 }], id2: [{ x: 0.75, y: 0.4 }] });
    assert.equal(pet.interpolar, true); assert.equal(pet.fpsInterpolado, 30); assert.equal(pet.restaurar, true);
    // Sin estado de etapas todavía: la tarjeta lo dice con el motivo del trabajo.
    assert.match(await (await u.get(URL_SWAP(f))).text(), /todavía no ha escrito el estado de las etapas/);
    // Etapas REALES (ffmpeg real en 1, 6 y 16; las de GPU bloqueadas por no haber ComfyUI): se ejecutan en la carpeta del trabajo y se muestran.
    const dirJob = join(e.s.datos, "salidas", trabajo.ownerId, trabajo.id);
    await mkdir(dirJob, { recursive: true });
    const r = await ejecutarEtapasGenjutsu(dirJob, trabajo, "intercambio_movimiento", { duracion: 3, fps: 10, audio: true }, { video: clip, continuarIndependientes: true });
    assert.equal(r.estado === "no_planificado", false, r.estado === "no_planificado" ? r.error : "");
    await e.s.almacenes.trabajos.update(trabajo.id, { estado: "completado", progreso: 1, salidas: r.salidas });
    const html = await (await u.get(URL_SWAP(f))).text();
    assert.match(html, /Etapas de GENJUTSU/);
    const filas = [...html.matchAll(/<tr data-etapa="(\d*)" data-estado-etapa="([\w-]+)">/g)];
    // 16 etapas en total; la 12 (sincronía labial) solo entra si se pidió conservar los labios: aquí no, así que se muestran 15.
    assert.equal(filas.length, 15, "las etapas del plan de este trabajo (sin sincronía labial)");
    const estados = new Map(filas.map((m) => [m[1], m[2]]));
    assert.ok(estados.has("14") && estados.has("15"), "interpolación y restauración entran en el plan porque se pidieron en la pantalla");
    assert.equal(estados.has("12"), false);
    assert.equal(estados.get("1"), "completada", "análisis de escena (ffmpeg real)");
    assert.equal(estados.get("2"), "bloqueada", "seguimiento: sin ComfyUI");
    assert.match(html, /No hay motor disponible/, "motivo de bloqueo legible");
    assert.doesNotMatch(html, new RegExp(e.dir.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), "sin rutas internas");
    // El flujo ajeno no se ve (404) y su trabajo tampoco.
    assert.equal((await e.admin.get(URL_SWAP(f))).status, 404);
  } finally { await e.cerrar(); }
});

async function abrirNavegador() { try { return await (require("playwright") as { chromium: { launch(): Promise<any> } }).chromium.launch(); } catch { return null; } }

test("Chromium REAL: el fotograma se muestra, un clic sobre él fija el punto del personaje elegido y el formulario lo envía al servidor", { timeout: 120_000 }, async (t) => {
  const nav = await abrirNavegador();
  if (!nav) { t.skip("Playwright/Chromium no disponible: verificación NO ejecutada"); return; }
  const e = await arrancar();
  try {
    const { f } = await prepararSwap(e);
    const ctx = await nav.newContext({ viewport: { width: 1280, height: 900 } });
    await ctx.addCookies([{ name: "nx_sesion", value: decodeURIComponent(e.ana.cookie.split("=")[1]), url: e.base }]);
    const p = await ctx.newPage();
    const consola: string[] = [];
    p.on("console", (m: any) => { if (m.type() === "error") consola.push(m.text()); });
    p.on("pageerror", (x: Error) => consola.push(String(x)));
    await p.goto(e.base + URL_SWAP(f), { waitUntil: "load" });
    const img = p.locator("#gj-puntos-img");
    await img.scrollIntoViewIfNeeded();
    await p.waitForFunction(() => { const i = document.getElementById("gj-puntos-img") as HTMLImageElement | null; return !!i && i.complete && i.naturalWidth > 0; }, null, { timeout: 15000 });
    assert.equal(await img.evaluate((i: HTMLImageElement) => i.naturalWidth), 320, "es el fotograma real del vídeo de 320x240 (extraído por ffmpeg en el servidor)");
    const caja = (await img.boundingBox())!;
    // Personaje 1 (seleccionado por defecto) en el 25 % / 40 %; luego el 2 en el 75 % / 60 %.
    await p.mouse.click(caja.x + caja.width * 0.25, caja.y + caja.height * 0.4);
    await p.locator('input[name="gj-sel"][value="id2"]').check();
    await p.mouse.click(caja.x + caja.width * 0.75, caja.y + caja.height * 0.6);
    const val = async (n: string) => Number(await p.locator(`input[name="${n}"]`).inputValue());
    assert.ok(Math.abs((await val("pt_id1_x")) - 25) < 0.6 && Math.abs((await val("pt_id1_y")) - 40) < 0.6, `punto 1 en ≈25/40 %: ${await val("pt_id1_x")}/${await val("pt_id1_y")} caja ${JSON.stringify(caja)} consola ${consola}`);
    assert.ok(Math.abs((await val("pt_id2_x")) - 75) < 0.6 && Math.abs((await val("pt_id2_y")) - 60) < 0.6, "punto 2 en ≈75/60 %");
    assert.equal(await p.locator("[data-punto-de]:not([hidden])").count(), 2, "dos marcas visibles sobre el fotograma");
    await p.locator("input[name=interpolar]").check();
    await p.locator("input[name=fps_interp]").fill("30");
    await p.getByRole("button", { name: "Guardar opciones de etapas" }).click();
    await p.waitForURL(/genjutsu-control\/intercambio-movimiento\?f=/);
    const o = (await flujos(e))[0].opciones;
    assert.ok(Math.abs(o.puntos.id1[0].x - 0.25) < 0.006 && Math.abs(o.puntos.id1[0].y - 0.4) < 0.006, JSON.stringify(o.puntos));
    assert.ok(Math.abs(o.puntos.id2[0].x - 0.75) < 0.006 && Math.abs(o.puntos.id2[0].y - 0.6) < 0.006);
    assert.equal(o.interpolar, true); assert.equal(o.fpsInterpolado, 30);
    // Sin desbordamiento horizontal a 390 px y campos con etiqueta.
    for (const ancho of [1280, 390]) {
      await p.setViewportSize({ width: ancho, height: 800 });
      const r = await p.evaluate(() => { const d = document.documentElement; return { desborda: d.scrollWidth > d.clientWidth + 1, sinEtiqueta: [...document.querySelectorAll("#gj-opciones input:not([type=hidden]), #gj-opciones select")].filter((c) => !((c as HTMLInputElement).labels?.length)).length }; });
      assert.equal(r.desborda, false, `sin desbordamiento a ${ancho}px`); assert.equal(r.sinEtiqueta, 0);
    }
    assert.deepEqual(consola, [], "sin errores de consola");
    await ctx.close();
  } finally { await nav.close(); await e.cerrar(); }
});

test("Chromium REAL sin JavaScript: se escriben X/Y a mano y se guardan igual", { timeout: 120_000 }, async (t) => {
  const nav = await abrirNavegador();
  if (!nav) { t.skip("Playwright/Chromium no disponible: verificación NO ejecutada"); return; }
  const e = await arrancar();
  try {
    const { f } = await prepararSwap(e);
    const ctx = await nav.newContext({ javaScriptEnabled: false });
    await ctx.addCookies([{ name: "nx_sesion", value: decodeURIComponent(e.ana.cookie.split("=")[1]), url: e.base }]);
    const p = await ctx.newPage();
    await p.goto(e.base + URL_SWAP(f), { waitUntil: "load" });
    assert.equal(await p.evaluate(() => typeof (window as any).Nx), "undefined", "el JavaScript está desactivado");
    await p.waitForFunction(() => { const i = document.getElementById("gj-puntos-img") as HTMLImageElement | null; return !!i && i.complete && i.naturalWidth > 0; }, null, { timeout: 15000 });
    await p.locator('input[name="pt_id1_x"]').fill("30"); await p.locator('input[name="pt_id1_y"]').fill("50");
    await p.locator('input[name="pt_id2_x"]').fill("70"); await p.locator('input[name="pt_id2_y"]').fill("55");
    await p.getByRole("button", { name: "Guardar opciones de etapas" }).click();
    await p.waitForURL(/genjutsu-control\/intercambio-movimiento\?f=/);
    assert.deepEqual((await flujos(e))[0].opciones.puntos, { id1: [{ x: 0.3, y: 0.5 }], id2: [{ x: 0.7, y: 0.55 }] });
    await ctx.close();
  } finally { await nav.close(); await e.cerrar(); }
});

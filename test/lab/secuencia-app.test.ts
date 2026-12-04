// Secuencia cinematográfica — pantalla sobre servidor HTTP REAL en 127.0.0.1 con servicios reales en carpeta temporal, y Chromium real.
// REAL: HTTP, CSRF, aislamiento por usuario (404 también para administración), cola y disco. Sin ComfyUI aquí la generación queda
// «pendiente de validación» (se comprueba que se declara); la generación con ComfyUI falso está en secuencia-ejecutores.test.ts.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdir, mkdtemp } from "node:fs/promises";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crearEjecutores } from "../../lib/lab/app/ejecutores/index.ts";
import { crearServicios } from "../../lib/lab/app/servicios.ts";
import { crearAplicacion } from "../../lib/lab/app/servidor.ts";
import { agregarVersion, leer, listar, modificar } from "../../lib/lab/secuencia/almacen.ts";
import * as E from "../../lib/lab/secuencia/escenas.ts";
import { MENU, buildMenu } from "../../lib/lab/interfaz/menu.ts";
import { esperarCondicion } from "./ayudantes/esperar.ts";
import { pngUnico } from "./ayudantes/secuencia-fake.ts";
import { puenteMontaje } from "../../lib/lab/secuencia/puente-montaje.ts";

const require = createRequire(import.meta.url);
type Sesion = { cookie: string; csrf: string; id: string };
const BASE = "/secuencia-cinematografica";

async function arrancar() {
  const datos = await mkdtemp(join(tmpdir(), "nx-sqh-"));
  const s = await crearServicios({ datos, ejecutores: crearEjecutores });
  const server: Server = await crearAplicacion(s, { registro: () => {} }).escuchar(0);
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  await s.arrancar();
  const entrar = async (nombre: string, rol: "admin" | "guest"): Promise<Sesion> => {
    const u = (await s.sesiones.listar()).find((x) => x.nombre === nombre) ?? await s.sesiones.crearUsuario({ nombre, rol, contrasena: "contrasena-larga-123" });
    const { token } = await s.sesiones.entrar(nombre, "contrasena-larga-123");
    return { cookie: `nx_sesion=${token}`, csrf: (await s.sesiones.deToken(token))!.csrf, id: u.id };
  };
  const pedir = (se: Sesion | null, ruta: string, o: { post?: Record<string, string | string[]>; sinCsrf?: boolean } = {}) => {
    const cuerpo = new URLSearchParams();
    if (o.post) { if (!o.sinCsrf) cuerpo.set("_csrf", se!.csrf); for (const [k, v] of Object.entries(o.post)) for (const x of Array.isArray(v) ? v : [v]) cuerpo.append(k, x); }
    return fetch(url + ruta, { method: o.post ? "POST" : "GET", redirect: "manual", headers: { ...(se ? { cookie: se.cookie } : {}), ...(o.post ? { "content-type": "application/x-www-form-urlencoded" } : {}) }, body: o.post ? cuerpo.toString() : undefined });
  };
  const cerrar = async () => { await s.trabajos.detener(); server.closeAllConnections(); await new Promise((r) => server.close(r)); };
  return { s, datos, url, entrar, pedir, cerrar };
}
/** Convención del servidor: un POST que falla responde 303 y deja el motivo en la cookie de aviso (los GET sí devuelven 404/400…). */
const flash = (r: Response) => { const m = /nx_flash=([^;]*)/.exec(r.headers.get("set-cookie") ?? ""); return m ? JSON.parse(decodeURIComponent(m[1])) as { tipo: string; texto: string } : null; };
const falla = (r: Response, re: RegExp, msg = "") => { assert.equal(r.status, 303, msg); const f = flash(r); assert.equal(f?.tipo, "error", `${msg}: se esperaba un aviso de error y llegó ${JSON.stringify(f)}`); assert.match(f!.texto, re, msg); };
const idDe = (r: Response) => /\/secuencia-cinematografica\/([\w-]+)$/.exec(r.headers.get("location") ?? "")?.[1] ?? "";
const crearSec = async (a: Awaited<ReturnType<typeof arrancar>>, se: Sesion, post: Record<string, string | string[]> = {}) => {
  const r = await a.pedir(se, BASE, { post: { titulo: "El faro", prompt: "Un faro en la tormenta y su guardián", cantidad: "7", aspecto: "16:9", estilo: "Auto", ...post } });
  assert.equal(r.status, 303, await r.text());
  return idDe(r);
};

test("menú: «Secuencia cinematográfica» va justo debajo de «Crear imagen», en el orden exacto", () => {
  const ids = MENU[0].entradas.map((e) => e.id).slice(0, 7);
  assert.deepEqual(ids, ["inicio", "prompts", "crear-imagen", "secuencia", "crear-video", "editar-imagen", "editar-video"]);
  const etiquetas = MENU[0].entradas.slice(0, 7).map((e) => e.etiqueta);
  assert.deepEqual(etiquetas, ["Inicio", "Creación de prompts", "Crear imagen", "Secuencia cinematográfica", "Crear video", "Editar imagen", "Editar video"]);
  assert.equal(MENU[0].entradas[3].ruta, BASE);
  const entradas = buildMenu("admin", { "crear-imagen": null })[0].entradas.slice(0, 7);
  assert.deepEqual(entradas.map((e) => e.id), ids);
  assert.equal(entradas[3].estado, "disponible");
  assert.equal(buildMenu("guest", { "crear-imagen": "Falta ComfyUI." })[0].entradas[3].estado, "pendiente", "sin motor se muestra pendiente, no funcional");
});

test("REAL HTTP: crear con 7 escenas, editar, aprobar, mover, duplicar, insertar, eliminar, versiones y descarga; CSRF obligatorio", async () => {
  const a = await arrancar();
  try {
    const ana = await a.entrar("ana", "admin");
    assert.equal((await a.pedir(null, BASE)).status, 303, "sin sesión se redirige a entrar");
    const lista = await (await a.pedir(ana, BASE)).text();
    assert.match(lista, /Nueva secuencia/); assert.match(lista, /name="_csrf"/); assert.match(lista, /data-multi="ref"/); assert.match(lista, /Secuencia cinematográfica/);
    // CSRF ausente → no se crea nada
    const sin = await a.pedir(ana, BASE, { post: { prompt: "x", cantidad: "7" }, sinCsrf: true });
    assert.equal(sin.status, 303); assert.equal((await listar(a.datos, ana.id)).length, 0);
    // datos hostiles
    const mal = await a.pedir(ana, BASE, { post: { prompt: "x", cantidad: "99" } }); assert.equal(mal.status, 400);
    assert.equal((await a.pedir(ana, BASE, { post: { prompt: "x", cantidad: "3", bloqueo: ["inventado"] } })).status, 400);
    assert.equal((await a.pedir(ana, BASE, { post: { prompt: "x", cantidad: "3", ref: ["inexistente|estilo"] } })).status, 400);
    assert.equal((await listar(a.datos, ana.id)).length, 0);
    const id = await crearSec(a, ana, { titulo: "<b>El faro</b>", bloqueo: ["identidad", "paleta"], paleta: "#112233, #ffaa00", estiloGuia: "óleo" });
    assert.ok(id);
    let s = (await leer(a.datos, ana.id, id))!;
    assert.equal(s.escenas.length, 7); assert.deepEqual(s.guia.bloqueos, ["identidad", "paleta"]); assert.equal(s.fuentePrompts, "reglas");
    const html = await (await a.pedir(ana, `${BASE}/${id}`)).text();
    assert.ok(!html.includes("<b>El faro</b>"), "el título se escapa"); assert.match(html, /Unir imágenes y crear video/); assert.match(html, /Mejorar secuencia a Ultra/);
    assert.equal((html.match(/data-escena="/g) ?? []).length, 7);
    assert.match(html, /Animar escena|no está disponible/);
    const e0 = s.escenas[0].id;
    // editar prompt
    let r = await a.pedir(ana, `${BASE}/${id}/escena/${e0}/prompt`, { post: { prompt: "Prompt editado a mano" } }); assert.equal(r.status, 303);
    assert.equal(E.promptEfectivo((await leer(a.datos, ana.id, id))!.escenas[0]), "Prompt editado a mano");
    falla(await a.pedir(ana, `${BASE}/${id}/escena/${e0}/prompt`, { post: { prompt: "" } }), /vacío/);
    // aprobar sin imagen → 409
    falla(await a.pedir(ana, `${BASE}/${id}/escena/${e0}/aprobar`, { post: {} }), /imagen lista/);
    await agregarVersion(a.datos, ana.id, id, e0, pngUnico(), { calidad: "Normal", origen: "generada", semilla: 1, modelo: "m", loras: [] }, (x) => E.fijarEstado(x, "lista"));
    r = await a.pedir(ana, `${BASE}/${id}/escena/${e0}/aprobar`, { post: {} }); assert.equal(r.status, 303);
    assert.equal((await leer(a.datos, ana.id, id))!.escenas[0].estado, "aprobada");
    // regenerar una aprobada exige autorización
    falla(await a.pedir(ana, `${BASE}/${id}/escena/${e0}/regenerar`, { post: {} }), /autorización/);
    // descarga de la versión
    const img = await a.pedir(ana, `${BASE}/${id}/escena/${e0}/v/1?descargar=1`);
    assert.equal(img.status, 200); assert.equal(img.headers.get("content-type"), "image/png"); assert.match(img.headers.get("content-disposition") ?? "", /attachment; filename="escena-01-v1\.png"/);
    assert.equal((await a.pedir(ana, `${BASE}/${id}/escena/${e0}/v/9`)).status, 404);
    // mover, duplicar, insertar, eliminar
    await a.pedir(ana, `${BASE}/${id}/escena/${e0}/mover`, { post: { destino: "abajo" } });
    s = (await leer(a.datos, ana.id, id))!; assert.equal(s.escenas[1].id, e0);
    await a.pedir(ana, `${BASE}/${id}/escena/${e0}/duplicar`, { post: {} });
    s = (await leer(a.datos, ana.id, id))!; assert.equal(s.escenas.length, 8); assert.equal(s.escenas[2].versiones.length, 1, "la copia lleva la imagen");
    await a.pedir(ana, `${BASE}/${id}/insertar`, { post: { prompt: "Escena insertada", despues: e0 } });
    assert.equal((await leer(a.datos, ana.id, id))!.escenas.length, 9);
    const borrar = s.escenas[5].id;
    await a.pedir(ana, `${BASE}/${id}/escena/${borrar}/eliminar`, { post: {} });
    s = (await leer(a.datos, ana.id, id))!; assert.equal(s.escenas.length, 8); assert.deepEqual(s.escenas.map((e) => e.orden), [1, 2, 3, 4, 5, 6, 7, 8]);
    // planificar de nuevo no toca la aprobada
    r = await a.pedir(ana, `${BASE}/${id}/planificar`, { post: { prompt: "Otra historia distinta", cantidad: "5", reemplazar: "on" } }); assert.equal(r.status, 303);
    s = (await leer(a.datos, ana.id, id))!; assert.equal(s.escenas.length, 5);
    assert.ok(s.escenas.some((e) => e.id === e0 && e.estado === "aprobada"));
    falla(await a.pedir(ana, `${BASE}/${id}/planificar`, { post: { prompt: "x", cantidad: "5" } }), /Reemplazar/, "sin «reemplazar» no pisa lo que hay");
    // estado JSON
    const est = await (await a.pedir(ana, `${BASE}/${id}/estado`)).json() as { escenas: unknown[]; vivo: boolean };
    assert.equal(est.escenas.length, 5); assert.equal(est.vivo, false);
  } finally { await a.cerrar(); }
});

test("REAL HTTP: generar sin ComfyUI queda «pendiente de validación» y lo dice; mejorar y montaje igual; nada se simula", async () => {
  const a = await arrancar();
  try {
    const ana = await a.entrar("ana", "admin");
    const id = await crearSec(a, ana, { cantidad: "3" });
    const html = await (await a.pedir(ana, `${BASE}/${id}`)).text();
    assert.match(html, /Pendiente de validación|pendiente de validación/);
    const r = await a.pedir(ana, `${BASE}/${id}/generar`, { post: { calidad: "Normal" } }); assert.equal(r.status, 303);
    const t = await esperarCondicion("el trabajo queda pendiente de validación", async () => (await a.s.trabajos.listar({ id: ana.id, rol: "admin" })).find((x) => x.tipo === "secuencia-imagenes" && x.estado === "pendiente-validacion"));
    assert.match(t.mensaje ?? "", /ComfyUI/);
    falla(await a.pedir(ana, `${BASE}/${id}/generar`, { post: { calidad: "Mega" } }), /Calidad/);
    falla(await a.pedir(ana, `${BASE}/${id}/mejorar`, { post: { calidad: "Ultra" } }), /imágenes que mejorar/);
    const s = (await leer(a.datos, ana.id, id))!;
    assert.ok(s.escenas.every((e) => e.estado !== "lista"), "no se inventó ninguna imagen");
    const pag = await (await a.pedir(ana, `${BASE}/${id}`)).text();
    assert.match(pag, /Trabajos de esta secuencia/); assert.ok(pag.includes(t.id) || /Pendiente de validación/.test(pag));
    assert.equal((await a.pedir(ana, `${BASE}/${id}/pausar`, { post: {} })).status, 303);
  } finally { await a.cerrar(); }
});

test("REAL HTTP: lo ajeno devuelve 404 también para administración (páginas, imágenes y todas las acciones)", async () => {
  const a = await arrancar();
  try {
    const ana = await a.entrar("ana", "admin"), beto = await a.entrar("beto", "guest");
    const id = await crearSec(a, beto, { cantidad: "2" });
    const sec = (await leer(a.datos, beto.id, id))!, eid = sec.escenas[0].id;
    await agregarVersion(a.datos, beto.id, id, eid, pngUnico(), { calidad: "Normal", origen: "generada", semilla: 1, modelo: null, loras: [] }, (x) => E.fijarEstado(x, "lista"));
    assert.equal((await a.pedir(beto, `${BASE}/${id}/escena/${eid}/v/1`)).status, 200);
    for (const ruta of [`${BASE}/${id}`, `${BASE}/${id}/estado`, `${BASE}/${id}/escena/${eid}/v/1`]) assert.equal((await a.pedir(ana, ruta)).status, 404, ruta);
    for (const accion of ["guia", "planificar", "generar", "mejorar", "pausar", "reanudar", "eliminar", "montaje", "continuar", "insertar", "proyecto", `escena/${eid}/aprobar`, `escena/${eid}/regenerar`, `escena/${eid}/prompt`, `escena/${eid}/mover`, `escena/${eid}/duplicar`, `escena/${eid}/reemplazar`, `escena/${eid}/eliminar`, `escena/${eid}/mejorar`, `escena/${eid}/usar`]) {
      // Convención del servidor: un POST que falla redirige con el motivo en el aviso; el contenido ajeno no se modifica.
      falla(await a.pedir(ana, `${BASE}/${id}/${accion}`, { post: { prompt: "x", calidad: "Ultra", n: "1", subida: "x" } }), /no encontrada/i, accion);
    }
    assert.equal((await a.pedir(ana, `${BASE}/${"../".repeat(3)}etc`)).status, 404);
    assert.equal((await listar(a.datos, ana.id)).length, 0);
    assert.equal(await (async () => { const l = await (await a.pedir(ana, BASE)).text(); return l.includes(id); })(), false, "no aparece en la lista de otra persona");
    assert.equal((await leer(a.datos, beto.id, id))!.escenas.length, 2, "nada se modificó");
    // y el dueño sí puede borrarla
    assert.equal((await a.pedir(beto, `${BASE}/${id}/eliminar`, { post: {} })).status, 303);
    assert.equal(await leer(a.datos, beto.id, id), null);
  } finally { await a.cerrar(); }
});

test("REAL HTTP: «Unir imágenes y crear video» valida el plan, y «Animar escena» queda oculta con su motivo", async () => {
  const a = await arrancar();
  try {
    const ana = await a.entrar("ana", "admin");
    const id = await crearSec(a, ana, { cantidad: "3" });
    const s = (await leer(a.datos, ana.id, id))!;
    for (const e of s.escenas) await agregarVersion(a.datos, ana.id, id, e.id, pngUnico(), { calidad: "Normal", origen: "generada", semilla: 1, modelo: null, loras: [] }, (x) => E.fijarEstado(x, "lista"));
    const html = await (await a.pedir(ana, `${BASE}/${id}`)).text();
    for (const campo of ["duracionGeneral", "duracionTotal", "transicion", "transicionS", "movimiento", "intensidad", "color", "resolucion", "aspectoVideo", "fps", "motor", "vistaPrevia", "audio", "audioInicio", "audioFin", "audioVolumen", "fundidoEntrada", "fundidoSalida", "cortesAlRitmo", "narracion"]) assert.ok(html.includes(`name="${campo}"`), `falta el control ${campo}`);
    assert.match(html, /Crear video secuencial/); assert.match(html, /id="sq-animar"/);
    const post = { [`inc_${s.escenas[0].id}`]: "on", [`inc_${s.escenas[1].id}`]: "on", duracionGeneral: "2.5", transicion: "fundido", transicionS: "0.5", movimiento: "zoom", intensidad: "0.4", color: "ninguno", resolucion: "720p", aspectoVideo: "16:9", fps: "30", motor: "auto" };
    const r = await a.pedir(ana, `${BASE}/${id}/montaje`, { post });
    if (puenteMontaje.validarPlan) {
      assert.equal(r.status, 303); assert.equal(flash(r)?.tipo ?? "ok", "ok", JSON.stringify(flash(r)));
      const t = await esperarCondicion("se encola secuencia-video", async () => (await a.s.trabajos.listar({ id: ana.id, rol: "admin" })).find((x) => x.tipo === "secuencia-video"));
      assert.deepEqual((t.parametros as { plan: { escenas: unknown[] } }).plan.escenas.length, 2);
    } else falla(r, /montaje|instalado|cargar/i, "sin el montaje (S2) se explica el motivo");
    falla(await a.pedir(ana, `${BASE}/${id}/montaje`, { post: { duracionGeneral: "2" } }), /montaje|instalado|cargar|escena/i, "sin escenas elegidas");
    falla(await a.pedir(ana, `${BASE}/${id}/montaje`, { post: { ...post, duracionGeneral: "-3" } }), /./, "duración negativa");
  } finally { await a.cerrar(); }
});

test("REAL HTTP: continuar crea una secuencia nueva con la guía y las aprobadas como referencias; Mis proyectos pide generaciones completadas", async () => {
  const a = await arrancar();
  try {
    const ana = await a.entrar("ana", "admin");
    const id = await crearSec(a, ana, { cantidad: "2", bloqueo: ["identidad"] });
    const s = (await leer(a.datos, ana.id, id))!;
    await agregarVersion(a.datos, ana.id, id, s.escenas[0].id, pngUnico(), { calidad: "Normal", origen: "generada", semilla: 1, modelo: null, loras: [] }, (x) => E.fijarEstado(x, "lista"));
    await modificar(a.datos, ana.id, id, (x) => E.aprobar(x, s.escenas[0].id, true));
    const r = await a.pedir(ana, `${BASE}/${id}/continuar`, { post: {} }); assert.equal(r.status, 303);
    const nueva = (await listar(a.datos, ana.id)).find((x) => x.continuaDe === id)!;
    assert.ok(nueva); assert.equal(nueva.guia.referencias.length, 1); assert.equal(nueva.guia.referencias[0].rol, "personaje"); assert.deepEqual(nueva.guia.bloqueos, ["identidad"]);
    falla(await a.pedir(ana, `${BASE}/${id}/proyecto`, { post: {} }), /generaciones completadas/);
  } finally { await a.cerrar(); }
});

async function abrirNavegador() { try { return await (require("playwright") as { chromium: { launch(): Promise<any> } }).chromium.launch(); } catch { return null; } }
test("Chromium REAL: lista y editor (7 escenas con imagen) a 1440, 1024 y 390 px sin desbordamiento, con un <h1> y campos con nombre", { timeout: 180_000 }, async (t) => {
  const nav = await abrirNavegador();
  if (!nav) { t.skip("Playwright/Chromium no disponible: verificación visual NO ejecutada"); return; }
  const a = await arrancar();
  try {
    const ana = await a.entrar("ana", "admin");
    const id = await crearSec(a, ana, { cantidad: "7", bloqueo: ["identidad", "rostro"], paleta: "#112233, #ffaa00" });
    const s = (await leer(a.datos, ana.id, id))!;
    for (const [i, e] of s.escenas.entries()) {
      await agregarVersion(a.datos, ana.id, id, e.id, pngUnico(), { calidad: i > 4 ? "Ultra" : "Normal", origen: "generada", semilla: i, modelo: "m", loras: [], notas: ["Nota larga de prueba para comprobar que el texto largo no desborda la tarjeta de la escena en pantallas estrechas."] }, (x) => E.fijarEstado(x, "lista"));
    }
    await modificar(a.datos, ana.id, id, (x) => { E.aprobar(x, s.escenas[0].id, true); E.aprobar(x, s.escenas[1].id, true); });
    const capturas = process.env.NX_CAPTURAS === "1" ? join(process.cwd(), "docs/lab/app/capturas") : null;
    if (capturas) await mkdir(capturas, { recursive: true });
    const problemas: string[] = [];
    for (const [ancho, alto] of [[1440, 900], [1024, 768], [390, 844]] as const) {
      const ctx = await nav.newContext({ viewport: { width: ancho, height: alto } });
      await ctx.addCookies([{ name: "nx_sesion", value: ana.cookie.split("=")[1], url: a.url }]);
      const p = await ctx.newPage();
      const consola: string[] = [];
      p.on("console", (m: any) => { if (m.type() === "error") consola.push(m.text()); });
      p.on("pageerror", (e: Error) => consola.push(String(e)));
      for (const [ruta, nombre] of [[BASE, "lista"], [`${BASE}/${id}`, "editor"]] as const) {
        await p.goto(a.url + ruta, { waitUntil: "load" });
        for (let y = 0; y < 40; y++) { await p.evaluate((n: number) => window.scrollTo(0, n * 600), y); } // las miniaturas son «lazy»: se recorre la página para cargarlas
        await p.evaluate(() => window.scrollTo(0, 0));
        await p.waitForFunction(() => [...document.images].every((i) => i.complete), null, { timeout: 15000 });
        const r = await p.evaluate(() => {
          const d = document.documentElement, malos: string[] = [];
          if (d.scrollWidth > d.clientWidth + 1) malos.push(`desbordamiento ${d.scrollWidth}>${d.clientWidth}: ${[...document.querySelectorAll("body *")].filter((e) => e.getBoundingClientRect().right > d.clientWidth + 1).slice(0, 3).map((e) => `${e.tagName}.${(e as HTMLElement).className}`).join(", ")}`);
          if (document.querySelectorAll("h1").length !== 1) malos.push(`${document.querySelectorAll("h1").length} <h1>`);
          for (const c of document.querySelectorAll("input:not([type=hidden]), select, textarea")) { const e = c as HTMLInputElement; if (!(e.labels?.length || e.getAttribute("aria-label") || e.title)) malos.push(`campo sin etiqueta: ${e.outerHTML.slice(0, 80)}`); }
          for (const b of document.querySelectorAll("button, a.nx-boton")) if (!(b.textContent ?? "").trim() && !b.getAttribute("aria-label")) malos.push(`botón sin texto: ${b.outerHTML.slice(0, 80)}`);
          for (const i of document.images) if (!i.alt) malos.push(`imagen sin alt: ${i.src.slice(-40)}`);
          return { malos, escenas: document.querySelectorAll("[data-escena]").length, imgs: [...document.images].filter((i) => i.naturalWidth > 0).length };
        });
        if (nombre === "editor") { assert.equal(r.escenas, 7); assert.ok(r.imgs >= 7, "las 7 miniaturas cargaron"); }
        problemas.push(...r.malos.map((m: string) => `${nombre}@${ancho}: ${m}`));
        if (capturas && (nombre === "editor" || ancho === 1440)) await p.screenshot({ path: join(capturas, `secuencia-${nombre}-${ancho}.jpg`), type: "jpeg", quality: 72, fullPage: true });
      }
      problemas.push(...consola.map((c) => `consola@${ancho}: ${c}`));
      await ctx.close();
    }
    assert.deepEqual(problemas, []);
  } finally { await nav.close(); await a.cerrar(); }
});

// ---- F2: secuencia dañada y aviso de escena ----------------------------------------------------------------------------------------
test("REAL HTTP: una secuencia dañada se dice «dañada» al dueño (no 404), no se reescribe y se puede eliminar; la ajena sigue siendo 404", async () => {
  const a = await arrancar();
  try {
    const ana = await a.entrar("ana", "admin"), beto = await a.entrar("beto", "guest");
    const id = await crearSec(a, ana);
    const ruta = join(a.datos, "secuencias", ana.id, id, "secuencia.json");
    const { writeFile, readFile } = await import("node:fs/promises");
    await writeFile(ruta, '{"id":"roto",');
    const r = await a.pedir(ana, `${BASE}/${id}`);
    assert.equal(r.status, 409);
    assert.match(await r.text(), /dañada/);
    assert.equal(await readFile(ruta, "utf8"), '{"id":"roto",', "el archivo dañado no se reescribió");
    assert.equal((await a.pedir(beto, `${BASE}/${id}`)).status, 404, "para otro usuario no existe");
    const lista = await a.pedir(ana, BASE);
    assert.equal(lista.status, 200, "la lista sigue funcionando");
    const del = await a.pedir(ana, `${BASE}/${id}/eliminar`, { post: {} });
    assert.equal(del.status, 303);
    assert.equal(await leer(a.datos, ana.id, id), null);
  } finally { await a.cerrar(); }
});

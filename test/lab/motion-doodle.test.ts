// «Doodle 2D» de Historias animadas. REAL: ffmpeg/librsvg, Remotion (si está instalado) y servidor HTTP con cola real. Puro: SVG, validación, guion.
// Los fotogramas se miden de verdad (píxeles oscuros = contornos negros); nada se simula salvo lo indicado.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  PLANTILLAS_DOODLE, LIMITES_DOODLE, construirDoodle, leerGuionDoodle, validarEntradaDoodle, validarHistoriaDoodle, svgFotograma, escXml,
  renderizarDoodleFfmpeg, comprobarLibrsvg, EXPRESIONES, type EntradaDoodle, type HistoriaDoodle,
} from "../../lib/lab/motion/herramientas/index.ts";
import { detectarRemotion, motorDoodle, propsDoodle, renderizarConRemotion, validarProps } from "../../lib/lab/motion/remotion/index.ts";
import { nodeExec } from "../../lib/lab/video/ffmpeg.ts";
import { crearAplicacion } from "../../lib/lab/app/servidor.ts";
import { crearServicios } from "../../lib/lab/app/servicios.ts";
import { crearEjecutores } from "../../lib/lab/app/ejecutores/index.ts";
import { normalizarParametros } from "../../lib/lab/app/ejecutores/motion.ts";
import { probeVideo } from "../../lib/lab/video/ffmpeg.ts";

const plantilla = (id: "humor" | "romance" | "cotidiano", n?: number, formato: "9:16" | "16:9" | "1:1" = "9:16"): EntradaDoodle => {
  const l = leerGuionDoodle(PLANTILLAS_DOODLE[id].personajes, PLANTILLAS_DOODLE[id].guion);
  assert.deepEqual(l.problemas, []);
  return { titulo: PLANTILLAS_DOODLE[id].titulo, formato, ...l.entrada!, escenas: l.entrada!.escenas.slice(0, n) };
};

/** Fracción de píxeles oscuros (contorno negro) y número de niveles de gris distintos de un fotograma real del MP4. */
function medir(mp4: string, t: number) {
  const buf = execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-ss", String(t), "-i", mp4, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "gray", "-"], { maxBuffer: 64 * 1024 * 1024 });
  let oscuros = 0; const niveles = new Set<number>();
  for (const b of buf) { if (b < 60) oscuros++; niveles.add(b >> 3); }
  return { fraccionOscura: oscuros / buf.length, niveles: niveles.size, bytes: buf.length };
}

function balanceado(svg: string): boolean {
  const pila: string[] = [];
  for (const m of svg.matchAll(/<(\/?)([A-Za-z][\w:-]*)([^>]*?)(\/?)>/g)) {
    if (m[4] === "/") continue;
    if (m[1] === "/") { if (pila.pop() !== m[2]) return false; } else pila.push(m[2]);
  }
  return pila.length === 0;
}

test("plantillas: humor, romance y cotidiano compilan con 5 escenas, expresiones y pistas de voz pendientes", () => {
  for (const id of ["humor", "romance", "cotidiano"] as const) {
    const r = construirDoodle(plantilla(id));
    assert.equal(r.historia.escenas.length, LIMITES_DOODLE.escenasPorDefecto);
    assert.ok(r.duracionSec > 15 && r.duracionSec < 60, `${id}: ${r.duracionSec}`);
    assert.ok(r.pistasVoz.length >= 5 && r.pistasVoz.every((p) => p.estado === "pendiente-de-tts"));
    assert.deepEqual(validarHistoriaDoodle(r.historia), []);
    assert.equal(r.ancho, 540); assert.equal(r.alto, 960);
  }
  const usadas = new Set(["humor", "romance", "cotidiano"].flatMap((id) => construirDoodle(plantilla(id as "humor")).historia.escenas.flatMap((s) => s.actores.map((a) => a.expresion))));
  for (const x of ["alegre", "triste", "sorpresa", "enfado", "enamorado", "miedo", "risa", "verguenza"]) assert.ok(usadas.has(x as never), `las plantillas usan ${x}`);
});

test("SVG de todas las expresiones: XML bien formado, contornos negros y tamaño pedido", () => {
  const h = construirDoodle(plantilla("humor", 1)).historia;
  for (const ex of EXPRESIONES) {
    const hh: HistoriaDoodle = { ...h, escenas: [{ ...h.escenas[0], actores: [{ ...h.escenas[0].actores[0], expresion: ex }] }] };
    for (const t of [0, 0.4, 1.3, 2.6]) {
      const svg = svgFotograma(hh, t, 540, 960);
      assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="540" height="960" viewBox="0 0 900 1600">/);
      assert.ok(balanceado(svg), `${ex}@${t} balanceado`);
      assert.ok(svg.includes('stroke="#111111"'));
      assert.doesNotMatch(svg, /NaN|undefined|Infinity/);
    }
  }
  try { execFileSync("xmllint", ["--noout", "-"], { input: svgFotograma(h, 1.3, 540, 960) }); } catch (e) { if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e; }
});

test("seguridad: los textos del usuario se escapan en el SVG (sin inyección) y los límites se aplican", () => {
  const malo = `</text><script>alert(1)</script><image href="http://x/y.png"/>"&'`;
  const e: EntradaDoodle = { titulo: "t", personajes: [{ nombre: `<b>Ana</b>"&` }], escenas: [{ rotulo: malo.slice(0, 80), actores: [{ personaje: `<b>Ana</b>"&` }], lineas: [{ personaje: `<b>Ana</b>"&`, texto: malo }] }] };
  const r = construirDoodle(e);
  for (const t of [0.3, 1, 2, 3]) {
    const svg = svgFotograma(r.historia, t, 540, 960);
    assert.doesNotMatch(svg, /<script|<image|<b>|<\/b>/i);
    assert.ok(balanceado(svg));
  }
  assert.ok(svgFotograma(r.historia, 3, 540, 960).includes("&lt;"));
  assert.equal(escXml(`a<b>&"'\u0001\u0008`), "a&lt;b&gt;&amp;&quot;&#39;");
  // Un colorín hostil no llega al SVG: solo #RRGGBB o nombres de la paleta.
  assert.ok(validarEntradaDoodle({ ...e, personajes: [{ nombre: "A", ropa: `red" onload="x` }] }).some((m) => /color de ropa/.test(m)));
  const dur = plantilla("humor");
  assert.ok(validarEntradaDoodle({ ...dur, escenas: Array.from({ length: 13 }, () => dur.escenas[0]) }).some((m) => /demasiadas escenas/.test(m)));
  assert.equal(construirDoodle({ ...dur, escenas: Array.from({ length: 12 }, () => dur.escenas[1]) }).historia.escenas.length, 12);
  assert.ok(validarEntradaDoodle({ titulo: "t", personajes: [{ nombre: "x".repeat(21) }], escenas: [{ actores: [{ personaje: "x" }] }] }).some((m) => /nombre supera/.test(m)));
  const largo = { ...dur, escenas: [{ ...dur.escenas[0], lineas: [{ personaje: "Marta", texto: "a".repeat(LIMITES_DOODLE.texto + 1) }] }] };
  assert.ok(validarEntradaDoodle(largo).some((m) => /supera 140/.test(m)));
  assert.ok(validarEntradaDoodle({ ...dur, escenas: [{ ...dur.escenas[0], actores: [{ personaje: "Fantasma" }] }] }).some((m) => /no existe/.test(m)));
  assert.throws(() => construirDoodle({ ...dur, escenas: [{ ...dur.escenas[0], duracionSec: 99 }] }), /duración debe estar entre/);
  // Historia compilada manipulada (props de Remotion): se rechaza.
  const h = construirDoodle(dur).historia;
  assert.ok(validarHistoriaDoodle({ ...h, personajes: [{ ...h.personajes[0], ropa: "url(javascript:x)" }, ...h.personajes.slice(1)] }).length > 0);
  assert.ok(validarHistoriaDoodle({ ...h, escenas: [{ ...h.escenas[0], fondo: "<x>" }] }).length > 0);
});

test("guion de texto: acciones, posiciones, efectos, piensa/grita y errores claros", () => {
  const l = leerGuionDoodle("Ana (rojo, largo, gafas, rubio)\nBeto (azul, mono, oscura)", "# Cartel\nfondo: cafe\nduracion: 6\nAna (sorpresa, saltar, derecha, exclamacion) grita: ¡Hola!\nBeto (enamorado): Ey\n---\nAna piensa: mmm");
  assert.deepEqual(l.problemas, []);
  const [a, b] = l.entrada!.personajes;
  assert.equal(a.pelo, "largo"); assert.equal(a.accesorio, "gafas"); assert.equal(b.pelo, "moño");
  const e1 = l.entrada!.escenas[0];
  assert.equal(e1.rotulo, "Cartel"); assert.equal(e1.fondo, "cafe"); assert.equal(e1.duracionSec, 6);
  assert.deepEqual(e1.actores![0], { personaje: "Ana", expresion: "sorpresa", accion: "saltar", posicion: "derecha", efecto: "exclamacion" });
  assert.equal(e1.lineas![0].tipo, "grita");
  assert.equal(l.entrada!.escenas[1].lineas![0].tipo, "piensa");
  const mal = leerGuionDoodle("Ana (rojo, brillante)", "Zeta: hola\nAna (volando): x\nsin dos puntos");
  assert.ok(mal.problemas.length >= 3 && mal.problemas.some((p) => /brillante/.test(p)));
});

test("ffmpeg real: render 9:16 y 16:9 a MP4 con duración, resolución, audio y contornos negros medidos", { timeout: 240_000 }, async () => {
  assert.equal(await comprobarLibrsvg(nodeExec), null, "este ffmpeg incluye librsvg");
  const dir = await mkdtemp(join(tmpdir(), "nx-doodle-"));
  try {
    for (const [fmt, n] of [["9:16", 2], ["16:9", 1]] as const) {
      const r = construirDoodle(plantilla("romance", n, fmt));
      const progreso: number[] = [];
      const o = await renderizarDoodleFfmpeg({ historia: r.historia, ancho: r.ancho, alto: r.alto, fps: r.fps, workDir: join(dir, fmt.replace(":", "x")), exec: nodeExec, alProgreso: (f) => progreso.push(f) });
      assert.deepEqual(o.problemas, []);
      assert.equal(o.info.width, fmt === "9:16" ? 540 : 960); assert.equal(o.info.height, fmt === "9:16" ? 960 : 540);
      assert.ok(Math.abs(o.info.durationSec - r.duracionSec) < 0.3, `${o.info.durationSec} vs ${r.duracionSec}`);
      assert.equal(o.info.fps, 12); assert.ok(o.info.hasAudio);
      assert.ok(progreso.length > 0);
      for (const t of [0.6, r.duracionSec * 0.5, r.duracionSec - 0.3]) {
        const m = medir(o.output, t);
        assert.ok(m.fraccionOscura > 0.003 && m.fraccionOscura < 0.3, `${fmt}@${t.toFixed(1)}: oscuro ${(m.fraccionOscura * 100).toFixed(2)} %`);
        assert.ok(m.niveles >= 4, `${fmt}: fotograma no plano (${m.niveles} niveles)`);
      }
    }
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("ffmpeg real: cancelar detiene la escritura de fotogramas", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nx-doodle-"));
  try {
    const c = new AbortController(); c.abort();
    const r = construirDoodle(plantilla("humor", 1));
    await assert.rejects(renderizarDoodleFfmpeg({ historia: r.historia, ancho: r.ancho, alto: r.alto, fps: r.fps, workDir: dir, exec: nodeExec, senal: c.signal }), /cancelado/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("ffmpeg sin librsvg: falla con el motivo (no se inventa otro rasterizador)", async () => {
  const falso = async (_c: string, a: string[]) => ({ stdout: a.includes("-decoders") ? " V....D h264\n" : "", stderr: "", code: 0 });
  assert.match((await comprobarLibrsvg(falso)) ?? "", /no incluye librsvg/);
  const r = construirDoodle(plantilla("humor", 1));
  await assert.rejects(renderizarDoodleFfmpeg({ historia: r.historia, ancho: r.ancho, alto: r.alto, fps: r.fps, workDir: tmpdir(), exec: falso }), /librsvg/);
});

test("enrutador: motorDoodle respeta el motor pedido y declara el reemplazo en «auto»", () => {
  const CON = { remotion: true }, SIN = { remotion: false, motivoRemotion: "Remotion no está instalado." };
  assert.equal(motorDoodle("ffmpeg", CON).motor, "ffmpeg");
  assert.equal(motorDoodle("remotion", CON).motor, "remotion");
  const r = motorDoodle("remotion", SIN);
  assert.equal(r.motor, null); assert.match(r.motivo!, /Remotion no está disponible/); assert.match(r.motivo!, /No se sustituye/);
  assert.equal(motorDoodle("auto", CON).motor, "remotion");
  const a = motorDoodle("auto", SIN);
  assert.equal(a.motor, "ffmpeg"); assert.equal(a.usoEquivalente, true); assert.match(a.motivo!, /se usa ffmpeg con librsvg/);
});

test("props de Remotion: HistoriaDoodle se valida con el contrato estricto", () => {
  const r = construirDoodle(plantilla("humor", 1));
  const props = propsDoodle(r.historia, r.ancho, r.alto, r.fps, r.duracionSec);
  assert.deepEqual(validarProps("HistoriaDoodle", props).problemas, []);
  assert.ok(validarProps("HistoriaDoodle", { ...props, extra: 1 }).problemas.some((p) => /Campo no permitido/.test(p)));
  assert.ok(validarProps("HistoriaDoodle", { ...props, historia: { ...r.historia, formato: "4:3" } }).problemas.length > 0);
});

const estado = await detectarRemotion({ dir: join(import.meta.dirname, "..", "..", "remotion") });
test("Remotion real: HistoriaDoodle → MP4 con las mismas medidas (contornos negros, duración, resolución)", { skip: estado.disponible ? false : `Remotion no disponible: ${estado.motivo}`, timeout: 300_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "nx-doodle-rem-"));
  try {
    const r = construirDoodle(plantilla("humor", 1));
    const o = await renderizarConRemotion({ composicion: "HistoriaDoodle", props: propsDoodle(r.historia, r.ancho, r.alto, r.fps, r.duracionSec), workDir: dir, exec: nodeExec, estado });
    assert.deepEqual(o.problemas, []);
    assert.equal(o.info.width, 540); assert.equal(o.info.height, 960); assert.ok(o.info.hasAudio);
    const m = medir(o.output, 1.5);
    assert.ok(m.fraccionOscura > 0.003 && m.fraccionOscura < 0.3, `oscuro ${(m.fraccionOscura * 100).toFixed(2)} %`);
    assert.ok(m.niveles >= 4);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

/* ---------- aplicación (HTTP real, cola real) ---------- */
const FORM = { titulo: "Lunes sin café", estilo: "doodle", formato: "9:16", calidad: "borrador", dFps: "12", dPlantilla: "humor", dPersonajes: PLANTILLAS_DOODLE.humor.personajes, dGuion: PLANTILLAS_DOODLE.humor.guion.split("\n---\n").slice(0, 2).join("\n---\n"), motorDoodle: "ffmpeg", dEscena: "2", dSegundo: "1.5" };

test("normalizarParametros: estilo doodle acepta motor remotion/auto; la historia clásica sigue sin Remotion", () => {
  const entrada = plantilla("humor", 2);
  assert.equal(normalizarParametros("historias", { estilo: "doodle", entrada, motor: "remotion", calidad: "borrador" }).motor, "remotion");
  assert.throws(() => normalizarParametros("historias", { estilo: "doodle", entrada: { ...entrada, escenas: Array.from({ length: 13 }, () => entrada.escenas[0]) } }), /demasiadas escenas/);
  assert.throws(() => normalizarParametros("historias", { entrada: { titulo: "x", personajes: [{ id: "a", nombre: "A" }], escenas: [{ lineas: [{ personaje: "a", texto: "hola" }] }] }, motor: "remotion" }), /aún no tiene versión con Remotion/);
});

test("HTTP real: pantalla Doodle 2D, plan, fotograma y render por la cola (ffmpeg) con MP4 medido", { timeout: 300_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "nx-doodle-app-"));
  const s = await crearServicios({ datos: dir, ejecutores: crearEjecutores });
  await s.arrancar();
  const server = await crearAplicacion(s, { registro: () => {} }).escuchar(0);
  try {
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    await s.sesiones.crearUsuario({ nombre: "ana", rol: "guest", contrasena: "contrasena-larga-1" });
    const { token } = await s.sesiones.entrar("ana", "contrasena-larga-1");
    const csrf = (await s.sesiones.deToken(token))!.csrf;
    const get = (r: string) => fetch(base + r, { headers: { cookie: `nx_sesion=${token}` } });
    const post = (r: string, cuerpo: Record<string, string>) => fetch(base + r, { method: "POST", redirect: "manual", headers: { cookie: `nx_sesion=${token}`, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ _csrf: csrf, ...cuerpo }) });
    const pag = await (await get("/motion-graphics/historias")).text();
    for (const x of [/Doodle 2D/, /name="estilo"/, /name="dGuion"/, /name="dPersonajes"/, /name="motorDoodle"/, /Ver fotograma/, /Humor: lunes sin café/, /Romance: cita en el parque/, /Cotidiano: mañana de prisas/, /data-plantillas=/, /data-remotion="(no-)?disponible"/]) assert.match(pag, x);
    assert.doesNotMatch(pag, /name="motor"/);
    const plan = await post("/motion-graphics/historias/plan", FORM);
    assert.equal(plan.status, 200);
    const ptxt = await plan.text();
    assert.match(ptxt, /Vista previa del plan \(Doodle 2D\)/); assert.match(ptxt, /data:image\/svg\+xml;base64,/); assert.match(ptxt, /enfado, quieto/);
    assert.equal((await s.almacenes.trabajos.list()).length, 0, "el plan no encola nada");
    const f = await (await post("/motion-graphics/historias/fotograma", FORM)).text();
    const b64 = /data:image\/svg\+xml;base64,([A-Za-z0-9+/=]+)/.exec(f)![1];
    const svg = Buffer.from(b64, "base64").toString("utf8");
    assert.ok(svg.startsWith("<svg ") && balanceado(svg));
    // Inyección por el formulario: se escapa en el SVG y en la página.
    const inj = await (await post("/motion-graphics/historias/fotograma", { ...FORM, dGuion: "fondo: cafe\nMarta (alegre): </text><script>alert(1)</script>", dPersonajes: "Marta", dEscena: "1", dSegundo: "2" })).text();
    assert.doesNotMatch(inj, /<script>alert/);
    assert.doesNotMatch(Buffer.from(/base64,([A-Za-z0-9+/=]+)/.exec(inj)![1], "base64").toString("utf8"), /<script/);
    // Errores comprensibles.
    assert.equal((await post("/motion-graphics/historias/plan", { ...FORM, dGuion: "Zeta: hola" })).status, 400);
    assert.match(await (await post("/motion-graphics/historias/plan", { ...FORM, dGuion: "Zeta: hola" })).text(), /no está en la lista de personajes/);
    const muchas = Array.from({ length: 13 }, () => "Marta (alegre): hola").join("\n---\n");
    assert.match(await (await post("/motion-graphics/historias/plan", { ...FORM, dGuion: muchas })).text(), /demasiadas escenas/);
    assert.match(await (await post("/motion-graphics/historias/fotograma", { ...FORM, estilo: "" })).text(), /estilo Doodle 2D/);
    // Render real por la cola.
    assert.equal((await post("/motion-graphics/historias/renderizar", FORM)).status, 303);
    const t0 = (await s.almacenes.trabajos.list()).find((t) => t.tipo === "motion-historias")!;
    const fin = Date.now() + 240_000;
    let t = (await s.almacenes.trabajos.get(t0.id))!;
    while (!["completado", "fallido", "pendiente-validacion"].includes(t.estado) && Date.now() < fin) { await new Promise((r) => setTimeout(r, 150)); t = (await s.almacenes.trabajos.get(t0.id))!; }
    assert.equal(t.estado, "completado", t.mensaje ?? "");
    for (const n of ["motion.mp4", "poster.png", "voces.json"]) assert.ok(t.salidas.some((x) => x.nombre === n), `falta ${n}`);
    const mp4 = await s.trabajos.rutaSalida({ id: "ana", rol: "guest" }, t.id, "motion.mp4").catch(() => null);
    const ruta = mp4?.ruta ?? (await s.trabajos.rutaSalida({ id: t.ownerId, rol: "guest" }, t.id, "motion.mp4")).ruta;
    const info = await probeVideo(nodeExec, ruta);
    assert.equal(info.width, 540); assert.equal(info.height, 960); assert.ok(info.hasAudio); assert.ok(info.durationSec > 8);
    const m = medir(ruta, 2);
    assert.ok(m.fraccionOscura > 0.003 && m.fraccionOscura < 0.3);
    const voces = JSON.parse(await (await get(`/motion-graphics/salida/${t.id}/voces.json`)).text());
    assert.equal(voces.estilo, "doodle"); assert.match(voces.motor, /ffmpeg/); assert.ok(voces.pistas.length >= 3);
    assert.match(await (await get("/motion-graphics/historias")).text(), /video\/?|<video/);
  } finally { server.close(); await s.trabajos.detener(); await rm(dir, { recursive: true, force: true }); }
});

test("HTTP real: render Doodle con motor Remotion por la cola (si Remotion está instalado) y «auto» lo declara", { skip: estado.disponible ? false : `Remotion no disponible: ${estado.motivo}`, timeout: 300_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "nx-doodle-app-"));
  const s = await crearServicios({ datos: dir, ejecutores: crearEjecutores });
  await s.arrancar();
  const server = await crearAplicacion(s, { registro: () => {} }).escuchar(0);
  try {
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    await s.sesiones.crearUsuario({ nombre: "ana", rol: "guest", contrasena: "contrasena-larga-1" });
    const { token } = await s.sesiones.entrar("ana", "contrasena-larga-1");
    const csrf = (await s.sesiones.deToken(token))!.csrf;
    const form = { ...FORM, dGuion: FORM.dGuion.split("\n---\n")[0], motorDoodle: "auto" };
    const r = await fetch(`${base}/motion-graphics/historias/renderizar`, { method: "POST", redirect: "manual", headers: { cookie: `nx_sesion=${token}`, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ _csrf: csrf, ...form }) });
    assert.equal(r.status, 303);
    const t0 = (await s.almacenes.trabajos.list()).find((t) => t.tipo === "motion-historias")!;
    const fin = Date.now() + 240_000;
    let t = (await s.almacenes.trabajos.get(t0.id))!;
    while (!["completado", "fallido", "pendiente-validacion"].includes(t.estado) && Date.now() < fin) { await new Promise((x) => setTimeout(x, 200)); t = (await s.almacenes.trabajos.get(t0.id))!; }
    assert.equal(t.estado, "completado", t.mensaje ?? "");
    const v = JSON.parse(await (await fetch(`${base}/motion-graphics/salida/${t.id}/voces.json`, { headers: { cookie: `nx_sesion=${token}` } })).text());
    assert.match(v.motor, /Remotion/);
    const { ruta } = await s.trabajos.rutaSalida({ id: t.ownerId, rol: "guest" }, t.id, "motion.mp4");
    const m = medir(ruta, 1.5);
    assert.ok(m.fraccionOscura > 0.003 && m.fraccionOscura < 0.3);
  } finally { server.close(); await s.trabajos.detener(); await rm(dir, { recursive: true, force: true }); }
});

// Integración en la app (ejecutor «editar-video» + pantalla). REAL = servidor HTTP en 127.0.0.1, cola, disco y ffmpeg/ffprobe.
// No hay SIMULADO salvo el motor de IA (sin red): estas operaciones solo usan ffmpeg.
import test from "node:test";
import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Server } from "node:http";
import { crearEjecutores } from "../../lib/lab/app/ejecutores/index.ts";
import { crearAplicacion } from "../../lib/lab/app/servidor.ts";
import { crearServicios } from "../../lib/lab/app/servicios.ts";
import { validarEditar } from "../../lib/lab/app/ejecutores/video.ts";

const hay = spawnSync("ffmpeg", ["-version"]).status === 0 && spawnSync("ffprobe", ["-version"]).status === 0;
const skip = hay ? false : "ffmpeg/ffprobe no está instalado: prueba omitida";
const sh = (cmd: string, args: string[]) => new Promise<Buffer>((ok, mal) => execFile(cmd, args, { encoding: "buffer", maxBuffer: 64 * 1024 * 1024 }, (e, o, er) => (e ? mal(new Error(String(er))) : ok(o as Buffer))));
const sinRed = (async () => { throw new Error("sin red"); }) as typeof fetch;
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("[real] editar-video: detectar silencios → aplicar cortes aprobados → reencuadre vertical → clips, desde la pantalla", { skip }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "nx-ei-app-"));
  const s = await crearServicios({ datos: join(dir, "datos"), ejecutores: crearEjecutores, motor: { fetch: sinRed, cacheMs: 0 } });
  await s.arrancar();
  const srv: Server = await crearAplicacion(s, { registro: () => {} }).escuchar(0);
  const base = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
  const ir = (ruta: string, init: RequestInit = {}) => fetch(base + ruta, { redirect: "manual", ...init });
  try {
    const r0 = await ir("/bienvenida", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "nombre=admin&contrasena=contrasena-larga" });
    const cookie = r0.headers.get("set-cookie")!.split(";")[0];
    const html = await (await ir("/", { headers: { cookie } })).text();
    const csrf = /name="nx-csrf" content="([^"]+)"/.exec(html)![1];
    const post = (ruta: string, campos: Record<string, string>) => ir(ruta, { method: "POST", headers: { cookie, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ _csrf: csrf, ...campos }).toString() });
    const esperar = async (id: string) => { for (let i = 0; i < 1200; i++) { const t = (await s.almacenes.trabajos.get(id))!; if (["completado", "fallido", "cancelado", "pendiente-validacion"].includes(t.estado)) return t; await espera(50); } throw new Error("tiempo agotado"); };
    const operar = async (campos: Record<string, string>) => {
      const r = await post("/editar-video/operar", campos);
      assert.equal(r.status, 303, await r.text());
      const t = (await s.almacenes.trabajos.list()).filter((x) => x.tipo === "editar-video").sort((a, b) => b.queuedAt.localeCompare(a.queuedAt))[0];
      return esperar(t.id);
    };
    const rutaSalida = async (id: string, n: string) => (await s.trabajos.rutaSalida({ id: "admin", rol: "admin" }, id, n)).ruta;
    const dur = async (ruta: string) => { const j = JSON.parse((await sh("ffprobe", ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", ruta])).toString()); return { d: Number(j.format.duration), w: j.streams[0].width as number, h: j.streams[0].height as number }; };

    // vídeo real de 10 s con silencios 2–4 y 6–8
    const orig = join(dir, "v.mp4");
    await sh("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=320x240:r=25:d=10", "-f", "lavfi", "-i", "aevalsrc=0.5*sin(2*PI*440*t)*(lt(t\\,2)+between(t\\,4\\,6)+gte(t\\,8)):s=44100:d=10", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", orig]);
    const sub = await ir("/api/subidas", { method: "POST", headers: { cookie, "x-csrf": csrf, "x-nombre": encodeURIComponent("v.mp4"), "content-type": "application/octet-stream" }, body: Buffer.from(await readFile(orig)) });
    assert.equal(sub.status, 201);
    const v = ((await sub.json()) as { id: string }).id;

    // 1) detectar y proponer
    let t = await operar({ op: "detectar-silencios", v, umbralDb: "-30", minSeg: "0.5", relleno: "0.15" });
    assert.equal(t.estado, "completado", t.mensaje ?? "");
    const prop = JSON.parse(await readFile(await rutaSalida(t.id, "propuesta-cortes.json"), "utf8"));
    assert.equal(prop.requiereConfirmacion, true);
    assert.equal(prop.conservar.length, 3);
    assert.match(prop.muletillas.estado, /requiere transcripción local/);

    // la pantalla precarga los tramos de la propuesta y muestra las operaciones nuevas dentro de la herramienta existente
    const pagina = await (await ir(`/editar-video?v=${v}`, { headers: { cookie } })).text();
    for (const txt of ["Detectar silencios y proponer cortes", "Aplicar cortes aprobados", "Reencuadre vertical", "Proponer clips cortos", "Cortar un tramo"]) assert.ok(pagina.includes(txt), `falta «${txt}» en la pantalla`);
    assert.ok(pagina.includes(`${prop.conservar[0].inicio}-${prop.conservar[0].fin}`), "la propuesta debe precargarse en el formulario de aplicar");

    // 2) aplicar sin aprobar → rechazado; aprobado → vídeo recortado
    const n0 = () => s.almacenes.trabajos.list().then((l) => l.length);
    const rechazo = async (campos: Record<string, string>, patron: RegExp) => {
      const antes = await n0(); // el error de validación vuelve a la pantalla (303) con el mensaje en español y sin crear trabajo
      const r = await post("/editar-video/operar", campos);
      assert.equal(r.status, 303);
      const cookies = [cookie, ...(r.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0])].join("; ");
      const txt = await (await ir(r.headers.get("location")!, { headers: { cookie: cookies } })).text();
      assert.match(txt, patron);
      assert.equal(await n0(), antes);
    };
    await rechazo({ op: "aplicar-cortes", v, tramos: "0-1" }, /aprobación|aprobado|aprobar/);
    const tramos = prop.conservar.map((c: { inicio: number; fin: number }) => `${c.inicio}-${c.fin}`).join("\n");
    const n1 = (await s.almacenes.trabajos.list()).length;
    t = await operar({ op: "aplicar-cortes", v, tramos, confirmado: "1" });
    assert.equal((await s.almacenes.trabajos.list()).length, n1 + 1);
    assert.equal(t.estado, "completado", t.mensaje ?? "");
    const rec = await dur(await rutaSalida(t.id, "salida.mp4"));
    assert.ok(Math.abs(rec.d - prop.duracionResultanteSeg) < 0.2, `${rec.d} vs ${prop.duracionResultanteSeg}`);

    // tramo fuera del vídeo → error 400 en español
    await rechazo({ op: "aplicar-cortes", v, tramos: "0-99", confirmado: "1" }, /fuera del vídeo/);

    // 3) reencuadre vertical
    t = await operar({ op: "reencuadre-vertical", v, ancho: "1080", puntos: "0 4 0,1" });
    assert.equal(t.estado, "completado", t.mensaje ?? "");
    const vert = await dur(await rutaSalida(t.id, "salida.mp4"));
    assert.deepEqual([vert.w, vert.h], [1080, 1920]);

    // 4) clips: vídeo de 10 s es más corto que el mínimo → propuesta vacía con aviso (no inventa clips)
    t = await operar({ op: "proponer-clips", v, cantidad: "2", minSeg: "15", maxSeg: "30" });
    assert.equal(t.estado, "completado", t.mensaje ?? "");
    const pc = JSON.parse(await readFile(await rutaSalida(t.id, "propuesta-clips.json"), "utf8"));
    assert.equal(pc.candidatos.length, 0);
    t = await operar({ op: "proponer-clips", v, cantidad: "2", minSeg: "3", maxSeg: "5" });
    const pc2 = JSON.parse(await readFile(await rutaSalida(t.id, "propuesta-clips.json"), "utf8"));
    assert.ok(pc2.candidatos.length >= 1 && pc2.candidatos.every((c: { duracionSeg: number }) => c.duracionSeg >= 2.99 && c.duracionSeg <= 5.01), JSON.stringify(pc2.candidatos));
    t = await operar({ op: "extraer-clips", v, tramos: "1-4\n5-9", confirmado: "1" });
    assert.equal(t.estado, "completado", t.mensaje ?? "");
    assert.deepEqual(t.salidas.map((x) => x.nombre), ["clip-01.mp4", "clip-02.mp4"]);
    assert.ok(Math.abs((await dur(await rutaSalida(t.id, "clip-02.mp4"))).d - 4) < 0.2);
  } finally { srv.close(); await s.trabajos.detener(); await rm(dir, { recursive: true, force: true }); }
});

test("[simulado] validarEditar de las operaciones nuevas: errores en español", () => {
  assert.throws(() => validarEditar({ op: "aplicar-cortes", entradas: ["abc"], tramos: [{ inicio: 0, fin: 1 }], confirmado: false }), /aprobación/);
  assert.throws(() => validarEditar({ op: "aplicar-cortes", entradas: ["abc"], tramos: [{ inicio: 3, fin: 1 }], confirmado: true }), /termina antes de empezar/);
  assert.throws(() => validarEditar({ op: "detectar-silencios", entradas: ["abc"], umbralDb: 12 }), /umbral/i);
  assert.throws(() => validarEditar({ op: "reencuadre-vertical", entradas: ["abc"], puntos: [{ inicio: 0, fin: 1, x: 2 }] }), /entre 0 y 1/);
  assert.throws(() => validarEditar({ op: "proponer-clips", entradas: ["abc"], minSeg: 30, maxSeg: 10 }), /máxima/);
  assert.equal(validarEditar({ op: "detectar-silencios", entradas: ["abc"] }).umbralDb, -30);
});

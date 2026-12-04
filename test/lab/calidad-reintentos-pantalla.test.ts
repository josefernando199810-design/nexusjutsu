// [real: ffmpeg + servidor HTTP en 127.0.0.1] La tarjeta de la cola muestra decisión, criterios no evaluados y mejor intento,
// sin rutas internas, y solo a su dueño. El ejecutor «prueba» es un doble: genera un vídeo REAL con ffmpeg (sin GPU).
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Server } from "node:http";
import { crearServicios } from "../../lib/lab/app/servicios.ts";
import { crearAplicacion } from "../../lib/lab/app/servidor.ts";
import { informeCalidadVideo } from "../../lib/lab/app/ejecutores/calidad.ts";
import type { Ejecutor } from "../../lib/lab/app/nucleo/trabajos.ts";

let hayFfmpeg = true;
try { execFileSync("ffmpeg", ["-version"], { stdio: "ignore" }); } catch { hayFfmpeg = false; }
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function hasta(cond: () => Promise<boolean>, ms = 15000) { const fin = Date.now() + ms; while (Date.now() < fin) { if (await cond()) return; await espera(30); } throw new Error("tiempo agotado"); }

const T = "testsrc2=size=320x240:rate=24:duration=";
let rutaTrabajo = "";
const ejecutor: Ejecutor = {
  async disponible() { return null; },
  validar(p) { return p ?? {}; },
  async ejecutar(_t, c) {
    rutaTrabajo = c.dir;
    execFileSync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", T + "1", "-f", "lavfi", "-i", "color=c=black:size=320x240:rate=24:duration=1", "-f", "lavfi", "-i", T + "1",
      "-filter_complex", "[0:v][1:v][2:v]concat=n=3:v=1:a=0[v]", "-map", "[v]", "-pix_fmt", "yuv420p", join(c.dir, "salida.mp4")]);
    const q = await informeCalidadVideo(c.dir, "salida.mp4");
    return [{ nombre: "salida.mp4", mime: "video/mp4", bytes: 1 }, q.salida];
  },
};

test("[real] cola: la tarjeta muestra decisión, no evaluados y mejor intento, sin rutas, y solo a su dueño", { skip: hayFfmpeg ? false : "ffmpeg no instalado" }, async () => {
  const d = await mkdtemp(join(tmpdir(), "nx-calp-"));
  const s = await crearServicios({ datos: d, ejecutores: () => ({ prueba: ejecutor }) });
  await s.sesiones.crearPrimerAdmin("admin", "contrasena-larga");
  await s.sesiones.crearUsuario({ nombre: "ana", rol: "guest", contrasena: "contrasena-ana1" });
  await s.sesiones.crearUsuario({ nombre: "beto", rol: "guest", contrasena: "contrasena-beto" });
  await s.arrancar();
  const server = await crearAplicacion(s, { registro: () => {} }).escuchar(0);
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  try {
    const tok: Record<string, string> = {};
    for (const [n, c] of [["admin", "contrasena-larga"], ["ana", "contrasena-ana1"], ["beto", "contrasena-beto"]]) tok[n] = (await s.sesiones.entrar(n, c)).token;
    const ver = async (n: string, ruta = "/cola") => (await fetch(base + ruta, { headers: { cookie: `nx_sesion=${encodeURIComponent(tok[n])}` }, redirect: "manual" })).text();
    const t = await s.trabajos.encolar({ id: "ana", rol: "guest" }, { tipo: "prueba", titulo: "Clip con negro", parametros: {} });
    await hasta(async () => (await s.trabajos.obtener({ id: "ana", rol: "admin" }, t.id)).estado === "completado");
    const ana = await ver("ana");
    assert.match(ana, /data-calidad="reintentar-tramo"/);
    assert.match(ana, /Reintento propuesto: solo el tramo afectado/);
    assert.match(ana, /pendiente de motor/);
    assert.match(ana, /No evaluado \(requiere modelo\): Caras, Manos y extremidades, Identidad del personaje, Sincronía labial/);
    assert.match(ana, /Mejor intento: nº 1 \(\d+\/100\)/);
    assert.ok(!ana.includes(rutaTrabajo) && !ana.includes(d), "la pantalla no muestra rutas internas");
    // Aislamiento: ni otro invitado ni la administración (en la vista de todos) abren el informe ajeno.
    assert.ok(!(await ver("beto")).includes("data-calidad"));
    const adm = await ver("admin", "/cola?todos=1");
    assert.ok(adm.includes("Clip con negro") && !adm.includes("data-calidad"), "la administración ve el trabajo pero no el informe ajeno");
  } finally {
    await s.trabajos.detener();
    await new Promise((r) => server.close(r));
    (server as Server).closeAllConnections?.();
  }
});

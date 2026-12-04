// «Reintentar» (continúa desde la última etapa válida) vs «Reiniciar desde cero» (borra el progreso guardado).
// REAL: ffmpeg/ffprobe (etapas 1 y 6 de GENJUTSU), disco, enlaces simbólicos, cola persistente y aplicación HTTP con CSRF.
// SIMULADO: el ejecutor del tipo «etapas» llama a ejecutarEtapasGenjutsu y puede fallar a propósito; no hay ComfyUI, GPU ni modelos.
import test from "node:test";
import assert from "node:assert/strict";
import type { Server } from "node:http";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, readdir, stat, symlink, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crearAlmacenArchivo } from "../../lib/lab/app/nucleo/almacen.ts";
import { crearTrabajos, ErrorTrabajo, type Ejecutor, type TrabajoFila } from "../../lib/lab/app/nucleo/trabajos.ts";
import { ejecutarEtapasGenjutsu } from "../../lib/lab/app/ejecutores/genjutsu-etapas.ts";
import { readManifest } from "../../lib/lab/etapas/manifiesto.ts";
import { crearAplicacion } from "../../lib/lab/app/servidor.ts";
import { crearServicios } from "../../lib/lab/app/servicios.ts";

const hay = spawnSync("ffmpeg", ["-version"]).status === 0 && spawnSync("ffprobe", ["-version"]).status === 0;
const PARAMS = (extra: Record<string, unknown> = {}) => ({ fallar: false, peticion: { videoId: "v1", prompt: "estilo acuarela", referenceIds: ["r1"] }, ...extra });
const hasta = async (cond: () => Promise<boolean>, ms = 30_000) => { const fin = Date.now() + ms; while (!(await cond())) { if (Date.now() > fin) throw new Error("tiempo agotado"); await new Promise((r) => setTimeout(r, 20)); } };
const terminado = (a: { get(id: string): Promise<TrabajoFila | null | undefined> }, id: string) => async () => !["en-cola", "ejecutando"].includes((await a.get(id))!.estado);

function ejecutorEtapas(video: string, veces: { n: number }): Ejecutor {
  return {
    disponible: async () => null, validar: (p) => p,
    async ejecutar(t, c) {
      veces.n++;
      const r = await ejecutarEtapasGenjutsu(c.dir, t, "video_con_referencia", { duracion: 3, fps: 24, audio: true }, { video, senal: c.senal, continuarIndependientes: true });
      if (r.estado === "no_planificado") throw new Error(r.error);
      if ((t.parametros as { fallar?: boolean }).fallar) throw new Error("fallo simulado tras las etapas");
      return r.salidas;
    },
  };
}
async function entorno() {
  const datos = await mkdtemp(join(tmpdir(), "nx-reini-"));
  const video = join(datos, "v.mp4");
  spawnSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=s=160x96:r=24:d=3", "-f", "lavfi", "-i", "sine=f=440:d=3", "-shortest", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", video]);
  const almacen = crearAlmacenArchivo<TrabajoFila>(join(datos, "cola"), "trabajos");
  const veces = { n: 0 };
  const cola = crearTrabajos({ almacen, dirSalidas: join(datos, "s"), ejecutores: { etapas: ejecutorEtapas(video, veces) } });
  return { datos, almacen, cola, veces, dirJob: (t: TrabajoFila) => join(datos, "s", t.ownerId, t.id) };
}
const dueno = { id: "u1", rol: "guest" as const };

test("REAL ffmpeg: Reintentar conserva las etapas válidas; Reiniciar desde cero borra todo y las repite todas", { skip: !hay }, async () => {
  const e = await entorno();
  const t = await e.cola.encolar(dueno, { tipo: "etapas", titulo: "t", parametros: PARAMS({ fallar: true }) });
  await hasta(terminado(e.almacen, t.id));
  assert.equal((await e.almacen.get(t.id))!.estado, "fallido");
  const dir = e.dirJob(t);
  const m1 = await readManifest(dir);
  assert.equal(m1!.entries.analisis_escena.attempts, 1);
  assert.equal(m1!.entries.audio.attempts, 1);
  const sha1 = m1!.entries.analisis_escena.files[0].sha256;

  // Reintentar: continúa desde la última etapa válida (1 y 6 se reutilizan, sha256 íntegro).
  await e.almacen.update(t.id, { parametros: PARAMS({ fallar: false }) });
  await e.cola.reintentar(dueno, t.id);
  await hasta(terminado(e.almacen, t.id));
  assert.equal((await e.almacen.get(t.id))!.estado, "completado");
  const m2 = await readManifest(dir);
  assert.equal(m2!.entries.analisis_escena.attempts, 1, "etapa 1 reutilizada");
  assert.equal(m2!.entries.audio.attempts, 1, "etapa 6 reutilizada");
  assert.equal(m2!.entries.analisis_escena.files[0].sha256, sha1);
  const est = JSON.parse(await readFile(join(dir, "estado-etapas.json"), "utf8"));
  assert.deepEqual(est.etapas.filter((x: { reutilizada?: boolean }) => x.reutilizada).map((x: { stageId: string }) => x.stageId).sort(), ["analisis_escena", "audio"]);

  // Se vuelve a fallar para poder reiniciar (el reinicio solo vale en fallido/cancelado/pendiente).
  await e.almacen.update(t.id, { estado: "fallido", parametros: PARAMS({ fallar: false }) });
  await writeFile(join(dir, "resto.txt"), "debe desaparecer");
  await e.cola.reiniciar(dueno, t.id);
  await hasta(terminado(e.almacen, t.id));
  const fin = (await e.almacen.get(t.id))!;
  assert.equal(fin.estado, "completado", fin.mensaje ?? "");
  assert.ok(!(await readdir(dir)).includes("resto.txt"), "la carpeta se borró entera");
  const m3 = await readManifest(dir);
  assert.equal(m3!.entries.analisis_escena.attempts, 1, "empezó de cero: intento 1 otra vez, no 2");
  assert.equal(m3!.entries.audio.attempts, 1);
  const est3 = JSON.parse(await readFile(join(dir, "estado-etapas.json"), "utf8"));
  assert.equal(est3.etapas.filter((x: { reutilizada?: boolean }) => x.reutilizada).length, 0, "ninguna etapa reutilizada");
  assert.equal(fin.intentos, 1);
  await e.cola.detener();
});

test("REAL ffmpeg: al reintentar con parámetros editados las etapas independientes del cambio (1 y 6) se reutilizan", { skip: !hay }, async () => {
  const e = await entorno();
  const t = await e.cola.encolar(dueno, { tipo: "etapas", titulo: "t", parametros: PARAMS({ fallar: true }) });
  await hasta(terminado(e.almacen, t.id));
  const dir = e.dirJob(t);
  // Cambia el prompt: afecta a «instrucciones» y dependientes, no al análisis ni al audio (ffmpeg, independientes del texto).
  await e.almacen.update(t.id, { parametros: PARAMS({ fallar: false, peticion: { videoId: "v1", prompt: "otro estilo distinto", referenceIds: ["r1"] } }) });
  await e.cola.reintentar(dueno, t.id);
  await hasta(terminado(e.almacen, t.id));
  const m = await readManifest(dir);
  assert.equal(m!.entries.analisis_escena.attempts, 1);
  assert.equal(m!.entries.audio.attempts, 1);
  await e.cola.detener();
});

test("permisos: un ajeno no puede reiniciar (no encontrado y no se borra nada); la administración sí (misma política que reintentar); estados inválidos se rechazan", async () => {
  const datos = await mkdtemp(join(tmpdir(), "nx-reini-perm-"));
  const almacen = crearAlmacenArchivo<TrabajoFila>(join(datos, "cola"), "trabajos");
  const cola = crearTrabajos({ almacen, dirSalidas: join(datos, "s"), ejecutores: { x: { disponible: async () => "sin motor", validar: (p) => p, ejecutar: async () => [] } } });
  const t = await cola.encolar(dueno, { tipo: "x", titulo: "t", parametros: {} });
  await hasta(async () => (await almacen.get(t.id))!.estado === "pendiente-validacion");
  const dir = join(datos, "s", "u1", t.id);
  await mkdir(dir, { recursive: true }); await writeFile(join(dir, "dato.txt"), "mío");
  await assert.rejects(cola.reiniciar({ id: "u2", rol: "guest" }, t.id), (x: unknown) => x instanceof ErrorTrabajo && x.codigo === "no_encontrado");
  assert.equal(await readFile(join(dir, "dato.txt"), "utf8"), "mío", "el intento ajeno no borró nada");
  await almacen.update(t.id, { estado: "completado" });
  await assert.rejects(cola.reiniciar(dueno, t.id), (x: unknown) => x instanceof ErrorTrabajo && x.codigo === "estado");
  await almacen.update(t.id, { estado: "ejecutando" });
  await assert.rejects(cola.reiniciar(dueno, t.id), (x: unknown) => x instanceof ErrorTrabajo && x.codigo === "estado");
  assert.equal(await readFile(join(dir, "dato.txt"), "utf8"), "mío");
  await almacen.update(t.id, { estado: "cancelado" });
  await cola.reiniciar({ id: "adm", rol: "admin" }, t.id); // como reintentar: la administración puede
  assert.equal(await stat(join(dir, "dato.txt")).catch(() => null), null, "la administración reinició y se borró");
  await cola.detener();
});

test("REAL: un enlace simbólico dentro de la carpeta no se sigue al reiniciar (el destino fuera queda intacto)", async () => {
  const datos = await mkdtemp(join(tmpdir(), "nx-reini-enl-"));
  const fuera = join(datos, "fuera"); await mkdir(join(fuera, "sub"), { recursive: true });
  await writeFile(join(fuera, "secreto.txt"), "no tocar"); await writeFile(join(fuera, "sub", "otro.txt"), "tampoco");
  const almacen = crearAlmacenArchivo<TrabajoFila>(join(datos, "cola"), "trabajos");
  const cola = crearTrabajos({ almacen, dirSalidas: join(datos, "s"), ejecutores: { x: { disponible: async () => "sin motor", validar: (p) => p, ejecutar: async () => [] } } });
  const t = await cola.encolar(dueno, { tipo: "x", titulo: "t", parametros: {} });
  await hasta(async () => (await almacen.get(t.id))!.estado === "pendiente-validacion");
  const dir = join(datos, "s", "u1", t.id);
  await mkdir(join(dir, "interna"), { recursive: true });
  await symlink(fuera, join(dir, "enlace-carpeta")); await symlink(join(fuera, "secreto.txt"), join(dir, "interna", "enlace.txt"));
  await cola.reiniciar(dueno, t.id);
  assert.equal(await stat(dir).catch(() => null), null, "la carpeta del trabajo se borró");
  assert.equal(await readFile(join(fuera, "secreto.txt"), "utf8"), "no tocar");
  assert.equal(await readFile(join(fuera, "sub", "otro.txt"), "utf8"), "tampoco");
  // Si la propia carpeta del trabajo es un enlace, se quita el enlace y no su destino.
  await mkdir(join(datos, "s", "u1"), { recursive: true });
  await symlink(fuera, dir);
  await almacen.update(t.id, { estado: "fallido" });
  await cola.reiniciar(dueno, t.id);
  assert.equal(await readFile(join(fuera, "secreto.txt"), "utf8"), "no tocar");
  await cola.detener();
});

test("cola HTTP: botones y textos claros, solo el dueño ve los suyos, la ruta POST exige CSRF y reinicia", async () => {
  const datos = await mkdtemp(join(tmpdir(), "nx-reini-http-"));
  const s = await crearServicios({ datos, recursos: false, ejecutores: () => ({ x: { disponible: async () => "sin motor aún", validar: (p) => p, ejecutar: async () => [] } }) });
  await s.arrancar();
  const srv: Server = await crearAplicacion(s, { registro: () => {} }).escuchar(0);
  const base = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
  try {
    const r = await fetch(`${base}/bienvenida`, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "nombre=admin&contrasena=contrasena-larga" });
    const cookieAdmin = r.headers.get("set-cookie")!.split(";")[0];
    const ana = await s.sesiones.crearUsuario({ nombre: "ana", rol: "guest", contrasena: "contrasena-larga" });
    await s.sesiones.crearUsuario({ nombre: "beto", rol: "guest", contrasena: "contrasena-larga" });
    const sa = await s.sesiones.entrar("ana", "contrasena-larga"); const sb = await s.sesiones.entrar("beto", "contrasena-larga");
    const cookieAna = `nx_sesion=${encodeURIComponent(sa.token)}`; const cookieBeto = `nx_sesion=${encodeURIComponent(sb.token)}`;
    const t = await s.trabajos.encolar({ id: ana.id, rol: "guest" }, { tipo: "x", titulo: "trabajo-de-ana", parametros: {} });
    await hasta(async () => (await s.almacenes.trabajos.get(t.id))!.estado === "pendiente-validacion");
    const verAna = await (await fetch(`${base}/cola`, { headers: { cookie: cookieAna } })).text();
    assert.match(verAna, /Reintentar \(continúa desde la última etapa válida\)/);
    assert.match(verAna, /Reiniciar desde cero \(borra el progreso guardado\)/);
    assert.match(verAna, new RegExp(`action="/cola/${t.id}/reiniciar"`));
    assert.match(verAna, /data-confirmar="¿Reiniciar desde cero\?/);
    const verBeto = await (await fetch(`${base}/cola`, { headers: { cookie: cookieBeto } })).text();
    assert.ok(!verBeto.includes("trabajo-de-ana") && !verBeto.includes("/reiniciar"), "otro usuario no ve ni los botones");
    // Un ajeno que fuerza la ruta con CSRF válido recibe «no encontrado» y no pasa nada.
    const csrfBeto = (await s.sesiones.deToken(sb.token))!.csrf; const csrfAna = (await s.sesiones.deToken(sa.token))!.csrf;
    const post = (cookie: string, csrf: string | null) => fetch(`${base}/cola/${t.id}/reiniciar`, { method: "POST", redirect: "manual", headers: { cookie, "content-type": "application/x-www-form-urlencoded", origin: base }, body: csrf ? new URLSearchParams({ _csrf: csrf }).toString() : "" });
    const dirT = join(datos, "salidas", ana.id, t.id);
    await mkdir(dirT, { recursive: true }); await writeFile(join(dirT, "marca.txt"), "de ana");
    const ajeno = await post(cookieBeto, csrfBeto);
    assert.ok([303, 404].includes(ajeno.status));
    assert.equal(await readFile(join(dirT, "marca.txt"), "utf8"), "de ana", "el intento ajeno no borró nada");
    // Sin CSRF se rechaza.
    assert.equal((await post(cookieAna, null)).status, 303, "sin CSRF: redirige con aviso y no ejecuta nada");
    assert.equal(await readFile(join(dirT, "marca.txt"), "utf8"), "de ana", "sin CSRF no se borró nada");
    const ok = await post(cookieAna, csrfAna);
    assert.equal(ok.status, 303, "redirige a /cola");
    // Vuelve a la cola y, al no haber motor, a «pendiente de validación» con intentos a 0.
    await hasta(async () => (await s.almacenes.trabajos.get(t.id))!.estado === "pendiente-validacion");
    assert.equal((await s.almacenes.trabajos.get(t.id))!.intentos, 0);
    assert.equal(await stat(join(dirT, "marca.txt")).catch(() => null), null, "el dueño sí borró su carpeta");
    // La administración (ve todos) también la tiene, igual que Reintentar.
    const verAdmin = await (await fetch(`${base}/cola?todos=1`, { headers: { cookie: cookieAdmin } })).text();
    assert.match(verAdmin, /Reiniciar desde cero/);
  } finally { srv.close(); await s.trabajos.detener(); }
});

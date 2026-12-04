// Cableado final de las etapas de GENJUTSU y de la carpeta del trabajo (Prioridad 4): ejecutores/video.ts -> ejecutarEtapasGenjutsu,
// nucleo/trabajos.ts (reanudación con manifiesto.json) y la tarjeta de la cola.
// REAL: ffmpeg/ffprobe (etapas 1 y 6), disco, enlaces simbólicos, la cola y la aplicación HTTP.
// SIMULADO: ComfyUI es un servidor HTTP FALSO en 127.0.0.1 (devuelve un «vídeo» de texto); no hay GPU, modelos ni ComfyUI real.
import test from "node:test";
import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { createHash } from "node:crypto";
import type { Socket } from "node:net";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crearAlmacenArchivo } from "../../lib/lab/app/nucleo/almacen.ts";
import { crearTrabajos, prepararCarpetaTrabajo, type TrabajoFila } from "../../lib/lab/app/nucleo/trabajos.ts";
import { ejecutoresVideo } from "../../lib/lab/app/ejecutores/video.ts";
import { vistaEstadoEtapas } from "../../lib/lab/app/ejecutores/genjutsu-etapas.ts";
import type { ContextoEjecutores } from "../../lib/lab/app/ejecutores/index.ts";
import type { Plantilla } from "../../lib/lab/app/ejecutores/plantillas.ts";
import { crearAplicacion } from "../../lib/lab/app/servidor.ts";
import { crearServicios } from "../../lib/lab/app/servicios.ts";
import { MANIFEST_FILE, newManifest, writeIntermediate, writeManifest, upsertEntry, readManifest } from "../../lib/lab/etapas/manifiesto.ts";

const hay = spawnSync("ffmpeg", ["-version"]).status === 0 && spawnSync("ffprobe", ["-version"]).status === 0;
const PLANTILLA = (): Plantilla => ({
  id: "w2", nombre: "Ref", version: 1,
  grafo: {
    "1": { class_type: "LoadVideo", inputs: { file: "{{video}}" } },
    "3": { class_type: "CLIPTextEncode", inputs: { text: "{{prompt}}" } },
    "6": { class_type: "SaveVideo", inputs: { video: ["1", 0], filename_prefix: "x" } },
  },
});
const PARAMS = { flujo: "f1", herramienta: "video-referencia", fase: "prueba", entrada: "v1", inicio: 0, fin: 2, peticion: { prompt: "estilo acuarela", referenceIds: ["r1"] } };

async function comfyFalso() {
  let enviados = 0;
  const leer = (q: IncomingMessage) => new Promise<Buffer>((ok) => { const c: Buffer[] = []; q.on("data", (d) => c.push(d)); q.on("end", () => ok(Buffer.concat(c))); });
  const socks: Socket[] = [];
  const srv: Server = createServer(async (q, s) => {
    const u = new URL(q.url ?? "/", "http://x");
    const cuerpo = q.method === "POST" ? await leer(q) : Buffer.alloc(0);
    const j = (o: unknown) => { s.writeHead(200, { "content-type": "application/json" }); s.end(JSON.stringify(o)); };
    if (u.pathname === "/upload/image") { const n = /filename="([^"]+)"/.exec(cuerpo.toString("latin1"))![1]; return j({ name: n, subfolder: "nexus-lab", type: "input" }); }
    if (u.pathname === "/prompt") { enviados++; return j({ prompt_id: "p1", number: 1, node_errors: {} }); }
    if (u.pathname === "/history/p1") return j({ p1: { outputs: { "6": { gifs: [{ filename: "r.mp4", subfolder: "", type: "output" }] } }, status: { status_str: "success", completed: true } } });
    if (u.pathname === "/queue") return j({ queue_running: [], queue_pending: [] });
    if (u.pathname === "/view") { s.writeHead(200, { "content-type": "video/mp4" }); return s.end(Buffer.from("video-de-comfy")); }
    s.writeHead(404); s.end();
  });
  srv.on("upgrade", (q, sock) => {
    sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${createHash("sha1").update(String(q.headers["sec-websocket-key"]) + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64")}\r\n\r\n`);
    socks.push(sock as Socket); sock.on("error", () => undefined);
  });
  await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok));
  return { enviados: () => enviados, url: `http://127.0.0.1:${(srv.address() as { port: number }).port}`, cerrar: () => new Promise<void>((ok) => { for (const x of socks) x.destroy(); srv.closeAllConnections(); srv.close(() => ok()); }) };
}
const hasta = async (cond: () => Promise<boolean>, ms = 30_000) => { const fin = Date.now() + ms; while (!(await cond())) { if (Date.now() > fin) throw new Error("tiempo agotado"); await new Promise((r) => setTimeout(r, 20)); } };
const leerJson = async (ruta: string) => JSON.parse(await readFile(ruta, "utf8"));

async function entorno(url: string) {
  const datos = await mkdtemp(join(tmpdir(), "nx-cab-eta-"));
  const video = join(datos, "v.mp4");
  spawnSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=s=160x96:r=24:d=3", "-f", "lavfi", "-i", "sine=f=440:d=3", "-shortest", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", video]);
  const ref = join(datos, "r.png");
  spawnSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "color=c=red:s=32x32", "-frames:v", "1", ref]);
  const c: ContextoEjecutores = { datos, ajustes: async () => ({ comfyUrl: url }) as never, motor: () => ({ estado: async () => ({ comfy: { ok: true }, ffmpeg: { ok: true } }) }) as never, rutaSubida: async (_o, id) => (id === "r1" ? ref : video), plantilla: async () => PLANTILLA() };
  const almacen = crearAlmacenArchivo<TrabajoFila>(join(datos, "cola"), "trabajos");
  const nuevaCola = () => crearTrabajos({ almacen, dirSalidas: join(datos, "s"), ejecutores: { genjutsu: { ...ejecutoresVideo(c).genjutsu, disponible: async () => null } } });
  return { datos, c, almacen, nuevaCola, dirJob: (t: TrabajoFila) => join(datos, "s", t.ownerId, t.id) };
}

test("REAL ffmpeg + SIMULADO(ComfyUI): GENJUTSU escribe estado-etapas.json (1 y 6 completadas, el resto bloqueadas) y el trabajo SIGUE «completado»", { skip: !hay }, async () => {
  const f = await comfyFalso();
  const e = await entorno(f.url);
  try {
    const cola = e.nuevaCola();
    const t = await cola.encolar({ id: "u1", rol: "admin" }, { tipo: "genjutsu", titulo: "g", parametros: PARAMS });
    await hasta(async () => ["completado", "fallido"].includes((await e.almacen.get(t.id))!.estado));
    const fin = (await e.almacen.get(t.id))!;
    assert.equal(fin.estado, "completado", fin.mensaje ?? "");
    assert.deepEqual(fin.salidas.map((s) => s.nombre), ["salida.mp4", "plantilla.json", "informe-calidad.json", "etapas.json", "estado-etapas.json", "manifiesto.json"]);
    const estado = await leerJson(join(e.dirJob(t), "estado-etapas.json"));
    const por = new Map<string, { estado: string; motivo?: string }>(estado.etapas.map((x: { stageId: string; estado: string; motivo?: string }) => [x.stageId, x]));
    assert.equal(por.get("analisis_escena")!.estado, "completada"); // etapa 1: ffmpeg real
    assert.equal(por.get("audio")!.estado, "completada"); // etapa 6: ffmpeg real
    // Etapa 16 (exportación) depende de «union» (13), que necesita el motor: queda bloqueada por dependencia, no se inventa.
    assert.equal(por.get("exportacion")!.estado, "bloqueada");
    assert.match(por.get("exportacion")!.motivo ?? "", /Depende de/);
    assert.match(por.get("seguimiento_personajes")!.motivo ?? "", /No hay motor disponible/);
    const otras = [...por.entries()].filter(([id]) => !["analisis_escena", "audio"].includes(id));
    assert.ok(otras.every(([, x]) => x.estado === "bloqueada"), "todo lo que no es 1 ni 6 está bloqueado");
    assert.equal(por.size, 13);
    // etapas.json (plan) se mantiene; el vídeo de la plantilla es el de siempre.
    assert.equal((await leerJson(join(e.dirJob(t), "etapas.json"))).estado, "planificado");
    assert.equal(await readFile(join(e.dirJob(t), "salida.mp4"), "utf8"), "video-de-comfy");
    const v = vistaEstadoEtapas(JSON.stringify(estado))!;
    assert.deepEqual([v.completadas, v.bloqueadas, v.fallidas, v.total], [2, 11, 0, 13]);
    await cola.detener();
  } finally { await f.cerrar(); }
});

test("REAL ffmpeg + SIMULADO(ComfyUI): reinicio de servicios con manifiesto -> las etapas completadas NO se repiten y lo suelto se limpia", { skip: !hay }, async () => {
  const f = await comfyFalso();
  const e = await entorno(f.url);
  try {
    let cola = e.nuevaCola();
    const t = await cola.encolar({ id: "u1", rol: "admin" }, { tipo: "genjutsu", titulo: "g", parametros: PARAMS });
    await hasta(async () => (await e.almacen.get(t.id))!.estado === "completado");
    await cola.detener();
    const dir = e.dirJob(t);
    const antes = await readManifest(dir);
    assert.equal(antes!.entries.analisis_escena.attempts, 1);
    const shaAntes = antes!.entries.analisis_escena.files.map((x) => x.sha256);
    // «Reinicio»: el trabajo quedó ejecutando en disco, con restos sueltos de un intento anterior.
    await writeFile(join(dir, "resto-suelto.txt"), "no lo respalda el manifiesto");
    await e.almacen.update(t.id, { estado: "ejecutando", salidas: [] });
    cola = e.nuevaCola();
    assert.deepEqual(await cola.recuperar(), { reanudados: 1, fallidos: 0 });
    cola.iniciar();
    await hasta(async () => (await e.almacen.get(t.id))!.estado === "completado");
    await cola.detener();
    assert.ok(!(await readdir(dir)).includes("resto-suelto.txt"), "lo que el manifiesto no respalda se limpia");
    const despues = await readManifest(dir);
    assert.equal(despues!.entries.analisis_escena.attempts, 1, "la etapa 1 no se volvió a ejecutar");
    assert.equal(despues!.entries.audio.attempts, 1, "la etapa 6 no se volvió a ejecutar");
    assert.deepEqual(despues!.entries.analisis_escena.files.map((x) => x.sha256), shaAntes);
    const estado = await leerJson(join(dir, "estado-etapas.json"));
    const reut = estado.etapas.filter((x: { reutilizada?: boolean }) => x.reutilizada).map((x: { stageId: string }) => x.stageId).sort();
    assert.deepEqual(reut, ["analisis_escena", "audio"]);
    assert.equal(vistaEstadoEtapas(JSON.stringify(estado))!.reutilizadas, 2);
    assert.equal(f.enviados(), 2, "la parte de ComfyUI sí se rehace (no está respaldada por manifiesto)");
  } finally { await f.cerrar(); }
});

test("REAL: sin manifiesto (o con uno dañado/ajeno) la carpeta del trabajo se limpia entera, como antes", async () => {
  const base = await mkdtemp(join(tmpdir(), "nx-cab-lim-"));
  for (const caso of ["sin", "dañado", "ajeno"]) {
    const dir = join(base, caso);
    await mkdir(join(dir, "sub"), { recursive: true });
    await writeFile(join(dir, "salida.mp4"), "x"); await writeFile(join(dir, "sub", "a.txt"), "y");
    if (caso === "dañado") await writeFile(join(dir, MANIFEST_FILE), "{ dañado");
    if (caso === "ajeno") await writeManifest(dir, newManifest("otro-trabajo", "u1"));
    assert.deepEqual(await prepararCarpetaTrabajo(dir, { id: "t1", ownerId: "u1" }), { reanuda: false }, caso);
    assert.deepEqual(await readdir(dir), [], `${caso}: carpeta vacía`);
  }
  assert.deepEqual(await prepararCarpetaTrabajo(join(base, "nueva"), { id: "t1", ownerId: "u1" }), { reanuda: false });
  assert.deepEqual(await readdir(join(base, "nueva")), []);
});

test("REAL: con manifiesto válido se conserva solo lo que respalda; un enlace simbólico no se sigue ni se sale de la carpeta", async () => {
  const base = await mkdtemp(join(tmpdir(), "nx-cab-enl-"));
  const fuera = join(base, "fuera"); await mkdir(fuera);
  await writeFile(join(fuera, "secreto.txt"), "no tocar");
  await mkdir(join(fuera, "carpeta")); await writeFile(join(fuera, "carpeta", "otro.txt"), "tampoco");
  const dir = join(base, "job");
  await mkdir(dir);
  let m = newManifest("t1", "u1");
  const f1 = await writeIntermediate(dir, "analisis_escena", "escenas.json", "{}");
  m = upsertEntry(m, { stageId: "analisis_escena", index: 0, ownerId: "u1", jobId: "t1", schemaVersion: 1, engineVersion: "x", paramsHash: "h", dependencies: [], files: [f1], status: "done", attempts: 1, createdAt: "a", updatedAt: "a" });
  await writeManifest(dir, m);
  await writeFile(join(dir, "salida.mp4"), "viejo");
  await mkdir(join(dir, "analisis_escena", "extra"), { recursive: true }); await writeFile(join(dir, "analisis_escena", "extra", "z.txt"), "z");
  await writeFile(join(dir, "analisis_escena", "otro.json"), "no respaldado");
  await symlink(fuera, join(dir, "enlace-a-carpeta"));
  await symlink(join(fuera, "secreto.txt"), join(dir, "enlace-a-archivo.txt"));
  await symlink(fuera, join(dir, "analisis_escena", "enlace-interno"));
  assert.deepEqual(await prepararCarpetaTrabajo(dir, { id: "t1", ownerId: "u1" }), { reanuda: true });
  assert.deepEqual((await readdir(dir)).sort(), ["analisis_escena", MANIFEST_FILE]);
  assert.deepEqual((await readdir(join(dir, "analisis_escena"))).sort(), ["escenas.json"]);
  assert.equal(await readFile(join(dir, f1.path), "utf8"), "{}");
  // Lo de fuera de la carpeta sigue intacto.
  assert.equal(await readFile(join(fuera, "secreto.txt"), "utf8"), "no tocar");
  assert.equal(await readFile(join(fuera, "carpeta", "otro.txt"), "utf8"), "tampoco");
  // Un archivo respaldado por el manifiesto que es un ENLACE se quita (no se confía en él) y no se toca su destino.
  await rmEnlace(dir, fuera, f1.path);
  assert.equal(await readFile(join(fuera, "secreto.txt"), "utf8"), "no tocar");
  // La carpeta del trabajo misma convertida en enlace: se quita el enlace, no su destino.
  const dirEnlace = join(base, "job2");
  await symlink(fuera, dirEnlace);
  assert.deepEqual(await prepararCarpetaTrabajo(dirEnlace, { id: "t1", ownerId: "u1" }), { reanuda: false });
  assert.equal(await readFile(join(fuera, "secreto.txt"), "utf8"), "no tocar");
  assert.equal((await stat(dirEnlace)).isDirectory(), true);
  assert.deepEqual(await readdir(dirEnlace), []);
});
async function rmEnlace(dir: string, fuera: string, rel: string) {
  const { rm } = await import("node:fs/promises");
  await rm(join(dir, rel), { force: true });
  await symlink(join(fuera, "secreto.txt"), join(dir, rel));
  await prepararCarpetaTrabajo(dir, { id: "t1", ownerId: "u1" });
  assert.ok(!(await readdir(join(dir, "analisis_escena"))).includes("escenas.json"), "el archivo respaldado que es un enlace se retiró");
}

test("REAL: la tarjeta de etapas de GENJUTSU solo la ve su dueño, resume el estado y no muestra rutas internas", async () => {
  const datos = await mkdtemp(join(tmpdir(), "nx-cab-tar-"));
  const estado = {
    trabajo: "x", etapas: [
      { stageId: "analisis_escena", numero: 1, titulo: "Análisis de escena", estado: "completada", archivos: [], intentos: 1 },
      { stageId: "seguimiento_personajes", numero: 2, titulo: "Seguimiento", estado: "bloqueada", motivo: "No hay motor disponible (necesita: ComfyUI/GPU); falló leyendo /home/secreto/datos/salidas/u1/t1/x.json; no se simula.", archivos: [], intentos: 0 },
      { stageId: "audio", numero: 6, titulo: "Audio", estado: "completada", archivos: [], intentos: 1 },
    ],
  };
  const s = await crearServicios({
    datos, recursos: false,
    ejecutores: () => ({ genjutsu: { disponible: async () => null, validar: (p) => p, ejecutar: async (_t, c) => { await writeFile(join(c.dir, "estado-etapas.json"), JSON.stringify(estado)); return [{ nombre: "estado-etapas.json", mime: "application/json", bytes: 10 }]; } } }),
  });
  await s.arrancar();
  const srv: Server = await crearAplicacion(s, { registro: () => {} }).escuchar(0);
  const base = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
  try {
    const r = await fetch(`${base}/bienvenida`, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "nombre=admin&contrasena=contrasena-larga" });
    const cookieAdmin = r.headers.get("set-cookie")!.split(";")[0];
    const ana = await s.sesiones.crearUsuario({ nombre: "ana", rol: "guest", contrasena: "contrasena-larga" });
    const cookieAna = `nx_sesion=${encodeURIComponent((await s.sesiones.entrar("ana", "contrasena-larga")).token)}`;
    const t = await s.trabajos.encolar({ id: ana.id, rol: "guest" }, { tipo: "genjutsu", titulo: "mi genjutsu", parametros: {} });
    await hasta(async () => (await s.almacenes.trabajos.get(t.id))!.estado === "completado");
    const verAna = await (await fetch(`${base}/cola`, { headers: { cookie: cookieAna } })).text();
    assert.match(verAna, /data-etapas="bloqueadas"/);
    assert.match(verAna, /Etapas de GENJUTSU: 2 completada\(s\), 1 bloqueada\(s\)/);
    assert.match(verAna, /Primera etapa bloqueada: Seguimiento: No hay motor disponible/);
    assert.ok(!verAna.includes("/home/secreto"), "sin rutas internas");
    // La administración ve el trabajo ajeno en la lista, pero NO su tarjeta de etapas.
    const verAdmin = await (await fetch(`${base}/cola?todos=1`, { headers: { cookie: cookieAdmin } })).text();
    assert.match(verAdmin, /mi genjutsu/);
    assert.ok(!verAdmin.includes("data-etapas"), "la tarjeta es solo del dueño");
  } finally { srv.close(); await s.trabajos.detener(); }
});

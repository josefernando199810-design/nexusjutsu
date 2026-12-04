// «Animar escena» (bloque U1): «crear-video» con imagen inicial (imagen→vídeo) desde la pantalla de Secuencia cinematográfica.
// REAL: servidor HTTP en 127.0.0.1, servicios, cola y disco reales, almacén de secuencias, validación del grafo con el validador del
// laboratorio, ffmpeg real (unión y calidad del vídeo devuelto), aislamiento por usuario, sha256 de la imagen.
// SIMULADO: ComfyUI es un servidor HTTP FALSO (devuelve un vídeo real generado con ffmpeg; no hay GPU ni modelos): lo que se comprueba es el
// grafo que recibe (nodos de ComfyUI verificados en su código oficial: WanImageToVideo, comfy_extras/nodes_wan.py) y los archivos subidos.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { createServer, type IncomingMessage } from "node:http";
import type { Socket } from "node:net";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crearEjecutores } from "../../lib/lab/app/ejecutores/index.ts";
import { validarCrear } from "../../lib/lab/app/ejecutores/video.ts";
import { crearServicios } from "../../lib/lab/app/servicios.ts";
import { crearAplicacion } from "../../lib/lab/app/servidor.ts";
import { agregarVersion, crear, leer, modificar, rutaArchivo } from "../../lib/lab/secuencia/almacen.ts";
import * as E from "../../lib/lab/secuencia/escenas.ts";
import { esquemaImagenAVideo, grafoImagenAVideo, normalizarFrames, validarGrafoImagenAVideo } from "../../lib/lab/workflows/plantillas-video.ts";
import { esperarCondicion } from "./ayudantes/esperar.ts";
import { pngUnico } from "./ayudantes/secuencia-fake.ts";

const hay = spawnSync("ffmpeg", ["-version"]).status === 0 && spawnSync("ffprobe", ["-version"]).status === 0;
const sha = (b: Uint8Array | Buffer) => createHash("sha256").update(b).digest("hex");
const BASE = "/secuencia-cinematografica";
const MODELO = "wan2.1_i2v_480p_14B_fp8.safetensors", CODIF = "umt5_xxl_fp8.safetensors", VAE = "wan_2.1_vae.safetensors";
const licencia = { name: "x", url: "https://e.org", kind: "open", personalUse: true, commercialUse: "yes", commercialNote: null, excludedRegions: [], verifiedAt: "2026-12-01" };
const recurso = (id: string, kind: string, archivo: string) => ({ id, name: archivo.replace(/\.safetensors$/, ""), kind, architecture: "wan", baseModel: "wan", format: "safetensors", version: "1", source: { origin: "local", url: null, retrievedAt: null }, license: licencia, sizeBytes: 1, sha256: null, dependencies: [], capabilities: [], conflictsWith: [], tests: [], references: [], inventory: "instalado", usage: "activado-automatico", memory: { estimatedMB: 8000, measuredMB: null }, physicalPath: `/m/${archivo}` });
const RECURSOS = [recurso("m1", "diffusion-video", MODELO), recurso("e1", "text-encoder", CODIF), recurso("v1", "vae", VAE)];

type Subida = { nombre: string; sha: string };
/** ComfyUI FALSO por HTTP: guarda el grafo y las subidas; su /object_info se puede cambiar (p. ej. sin WanImageToVideo). */
async function comfyFalso(mp4: Buffer) {
  const r = { prompts: [] as Record<string, { class_type: string; inputs: Record<string, any> }>[], subidas: [] as Subida[], esquema: esquemaImagenAVideo({ unet: [MODELO], clip: [CODIF], vae: [VAE] }) as Record<string, unknown> };
  const leerCuerpo = (q: IncomingMessage) => new Promise<Buffer>((ok) => { const c: Buffer[] = []; q.on("data", (d) => c.push(d)); q.on("end", () => ok(Buffer.concat(c))); });
  const socks: Socket[] = [];
  const srv = createServer(async (q, s) => {
    const u = new URL(q.url ?? "/", "http://x");
    const cuerpo = q.method === "POST" ? await leerCuerpo(q) : Buffer.alloc(0);
    const j = (o: unknown) => { s.writeHead(200, { "content-type": "application/json" }); s.end(JSON.stringify(o)); };
    if (u.pathname === "/system_stats") return j({ system: { comfyui_version: "falso" }, devices: [{ name: "GPU falsa", type: "cuda", vram_total: 24e9, vram_free: 20e9 }] });
    if (u.pathname === "/object_info") return j(r.esquema);
    if (u.pathname === "/upload/image") {
      const texto = cuerpo.toString("latin1");
      const nombre = /filename="([^"]+)"/.exec(texto)![1];
      const ini = texto.indexOf("\r\n\r\n", texto.indexOf('name="image"')) + 4;
      const fin = cuerpo.indexOf(Buffer.from("\r\n--"), ini);
      r.subidas.push({ nombre, sha: sha(cuerpo.subarray(ini, fin)) });
      return j({ name: nombre, subfolder: "nexus-lab", type: "input" });
    }
    if (u.pathname === "/prompt") { r.prompts.push(JSON.parse(cuerpo.toString()).prompt); return j({ prompt_id: "p1", number: 1, node_errors: {} }); }
    if (u.pathname === "/history/p1") return j({ p1: { outputs: { "12": { images: [{ filename: "frag.mp4", subfolder: "", type: "output" }] } }, status: { status_str: "success", completed: true } } });
    if (u.pathname === "/queue") return j({ queue_running: [], queue_pending: [] });
    if (u.pathname === "/view") { s.writeHead(200, { "content-type": "video/mp4" }); return s.end(mp4); }
    s.writeHead(404); s.end();
  });
  srv.on("upgrade", (q, sock) => { sock.destroy(); socks.push(sock as Socket); });
  await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok));
  return { r, url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}`, cerrar: () => new Promise<void>((ok) => { for (const x of socks) x.destroy(); srv.closeAllConnections(); srv.close(() => ok()); }) };
}

async function arrancar(o: { comfy?: boolean } = {}) {
  const datos = await mkdtemp(join(tmpdir(), "nx-anim-"));
  await mkdir(join(datos, "tablas"), { recursive: true });
  await writeFile(join(datos, "tablas", "recursos.json"), JSON.stringify(RECURSOS));
  const mp4 = join(datos, "frag.mp4");
  spawnSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=s=320x192:r=24:d=2", "-pix_fmt", "yuv420p", mp4]);
  const falso = await comfyFalso(await readFile(mp4));
  const s = await crearServicios({ datos, ejecutores: crearEjecutores, motor: { cacheMs: 0 } });
  if (o.comfy !== false) await s.guardarAjustes({ comfyUrl: falso.url });
  else await s.guardarAjustes({ comfyUrl: "http://127.0.0.1:8188" }); // nadie escucha ahí: «sin ComfyUI»
  const server: Server = await crearAplicacion(s, { registro: () => {} }).escuchar(0);
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  await s.arrancar();
  const entrar = async (nombre: string, rol: "admin" | "guest") => {
    const u = (await s.sesiones.listar()).find((x) => x.nombre === nombre) ?? await s.sesiones.crearUsuario({ nombre, rol, contrasena: "contrasena-larga-123" });
    const { token } = await s.sesiones.entrar(nombre, "contrasena-larga-123");
    return { cookie: `nx_sesion=${token}`, csrf: (await s.sesiones.deToken(token))!.csrf, id: u.id };
  };
  type Ses = Awaited<ReturnType<typeof entrar>>;
  const pedir = (se: Ses, ruta: string, post?: Record<string, string>) => {
    const cuerpo = new URLSearchParams(post ? { _csrf: se.csrf, ...post } : {});
    return fetch(url + ruta, { method: post ? "POST" : "GET", redirect: "manual", headers: { cookie: se.cookie, ...(post ? { "content-type": "application/x-www-form-urlencoded" } : {}) }, body: post ? cuerpo.toString() : undefined });
  };
  const cerrar = async () => { await s.trabajos.detener(); server.closeAllConnections(); await new Promise((r) => server.close(r)); await falso.cerrar(); };
  return { s, datos, url, entrar, pedir, falso, cerrar };
}
type A = Awaited<ReturnType<typeof arrancar>>;
const flash = (r: Response) => { const m = /nx_flash=([^;]*)/.exec(r.headers.get("set-cookie") ?? ""); return m ? JSON.parse(decodeURIComponent(m[1])) as { tipo: string; texto: string } : null; };
const terminal = (a: A, id: string) => esperarCondicion(`el trabajo ${id} termina`, async () => { const t = await a.s.almacenes.trabajos.get(id); return t && ["completado", "fallido", "cancelado", "pendiente-validacion"].includes(t.estado) ? t : null; });
const trabajosCrearVideo = async (a: A) => (await a.s.almacenes.trabajos.list()).filter((t) => t.tipo === "crear-video");

/** Secuencia con 2 escenas; la primera con imagen lista (bytes devueltos), la segunda sin imagen. */
async function secuenciaDe(a: A, ownerId: string) {
  const s = await crear(a.datos, ownerId, { titulo: "El faro", promptGeneral: "Un faro", aspecto: "9:16", escenas: [E.escenaNueva("Un faro en la tormenta"), E.escenaNueva("El amanecer")] });
  await modificar(a.datos, ownerId, s.id, (x) => E.renumerar(x));
  const bytes = pngUnico();
  const v = await agregarVersion(a.datos, ownerId, s.id, s.escenas[0].id, bytes, { calidad: "Normal", origen: "generada", semilla: 1, modelo: "m", loras: [] }, (e) => { E.fijarEstado(e, "lista"); });
  return { s, bytes, version: v!, escena: s.escenas[0], vacia: s.escenas[1] };
}
const animar = (a: A, se: Awaited<ReturnType<A["entrar"]>>, sid: string, eid: string, extra: Record<string, string> = {}) =>
  a.pedir(se, `${BASE}/${sid}/escena/${eid}/animar`, { prompt: "la cámara avanza despacio mientras las olas golpean el faro", duracion: "2", calidadVideo: "360", ...extra });

test("plantilla imagen→vídeo: nodos verificados (WanImageToVideo con start_image) y validación contra un /object_info; sin el nodo → no válido", () => {
  const g = grafoImagenAVideo({ unet: MODELO, clip: CODIF, vae: VAE, prompt: "mar", negativo: "", imagen: "a.png", ancho: 270, alto: 480, frames: 50, fps: 24, semilla: 7 });
  const clases = Object.values(g).map((n) => n.class_type);
  for (const c of ["UNETLoader", "CLIPLoader", "VAELoader", "LoadImage", "WanImageToVideo", "ModelSamplingSD3", "KSampler", "VAEDecode", "CreateVideo", "SaveVideo"]) assert.ok(clases.includes(c), c);
  const wan = Object.values(g).find((n) => n.class_type === "WanImageToVideo")!;
  assert.deepEqual(wan.inputs.start_image, ["6", 0], "start_image sale de LoadImage");
  assert.deepEqual([wan.inputs.width, wan.inputs.height], [272, 480], "múltiplos de 16 (paso del nodo)");
  assert.equal(wan.inputs.length, 49, "49 = 4n+1 (50 se ajusta hacia abajo)"); assert.equal(normalizarFrames(81), 81); assert.equal(normalizarFrames(1), 1);
  const esq = esquemaImagenAVideo({ unet: [MODELO], clip: [CODIF], vae: [VAE] });
  const v = validarGrafoImagenAVideo(g, esq);
  assert.equal(v.ok, true, v.errores.join(" ")); assert.equal(v.contraEsquema, true);
  const { WanImageToVideo: _w, ...sin } = esq as Record<string, unknown>; void _w;
  const mal = validarGrafoImagenAVideo(g, sin);
  assert.equal(mal.ok, false); assert.match(mal.errores.join(" "), /Falta el nodo "WanImageToVideo"/);
  const otroModelo = validarGrafoImagenAVideo(g, esquemaImagenAVideo({ unet: ["otro.safetensors"], clip: [CODIF], vae: [VAE] }));
  assert.equal(otroModelo.ok, false); assert.match(otroModelo.errores.join(" "), /unet_name/);
});

test("crear-video sin imagen inicial queda EXACTAMENTE como antes (sin clave imagenInicial); con ella se valida estrictamente", () => {
  const base = { prompt: "mar", estilo: "Auto", calidad: 720, duracion: 5, fps: 24, memoria: "medio" };
  assert.deepEqual(validarCrear(base), { prompt: "mar", negativo: "", estilo: "Auto", calidad: 720, duracion: 5, fps: 24, escenas: [], referencias: [], memoria: "medio", semilla: null });
  assert.equal("imagenInicial" in validarCrear({ ...base, imagenInicial: null }), false);
  assert.deepEqual(validarCrear({ ...base, imagenInicial: { tipo: "subida", id: "abc-1", extra: "x" } }).imagenInicial, { tipo: "subida", id: "abc-1" });
  assert.deepEqual(validarCrear({ ...base, imagenInicial: { tipo: "secuencia", secuenciaId: "s1", escenaId: "e1", version: 2 } }).imagenInicial, { tipo: "secuencia", secuenciaId: "s1", escenaId: "e1", version: 2 });
  for (const mala of [{ tipo: "ruta", id: "/etc/passwd" }, { tipo: "subida", id: "../x" }, { tipo: "secuencia", secuenciaId: "s1", escenaId: "e1", version: 0 }, { tipo: "secuencia", secuenciaId: "s1", escenaId: "e1", version: 1.5 }, { tipo: "secuencia", secuenciaId: "../s", escenaId: "e1", version: 1 }, "x", []])
    assert.throws(() => validarCrear({ ...base, imagenInicial: mala }), /imagen inicial|no es válid|versión|identificador|parámetros/i, JSON.stringify(mala));
});

test("la pantalla de la secuencia muestra «Animar escena» por escena (prompt de movimiento, duración); sin imagen el botón está desactivado y ya no se oculta con un motivo", { skip: !hay }, async () => {
  const a = await arrancar();
  try {
    const ana = await a.entrar("ana", "guest");
    const { s, escena, vacia } = await secuenciaDe(a, ana.id);
    const html = await (await a.pedir(ana, `${BASE}/${s.id}`)).text();
    assert.equal((html.match(/data-animar="/g) ?? []).length, 2, "una por escena");
    assert.match(html, /Animar escena \(imagen → vídeo\)/);
    assert.doesNotMatch(html, /«Animar escena» no está disponible/);
    const bloque = (id: string) => new RegExp(`data-animar="${id}"[\\s\\S]*?</details>`).exec(html)![0];
    assert.match(bloque(escena.id), /name="prompt"/); assert.match(bloque(escena.id), /name="duracion"/);
    assert.doesNotMatch(bloque(escena.id), /disabled/, "la escena con imagen se puede animar");
    assert.match(bloque(vacia.id), /disabled aria-disabled="true"/, "sin imagen lista no se puede animar");
    assert.equal((await a.pedir(ana, `${BASE}/${s.id}/escena/${vacia.id}/animar`, { prompt: "x", duracion: "2" })).status, 303);
    assert.equal(flash(await animar(a, ana, s.id, vacia.id))?.tipo, "error");
    assert.equal((await trabajosCrearVideo(a)).length, 0);
  } finally { await a.cerrar(); }
});

test("SIMULADO(ComfyUI) + REAL: Animar escena encola crear-video con la versión de la escena; ComfyUI recibe el grafo imagen→vídeo con la imagen real; el resultado queda en la cola y en Mis generaciones", { skip: !hay, timeout: 180_000 }, async () => {
  const a = await arrancar();
  try {
    const ana = await a.entrar("ana", "guest");
    const { s, bytes, version, escena } = await secuenciaDe(a, ana.id);
    const r = await animar(a, ana, s.id, escena.id, { prompt: "la cámara avanza despacio", duracion: "2", calidadVideo: "360" });
    assert.equal(r.status, 303); assert.notEqual(flash(r)?.tipo, "error", flash(r)?.texto ?? "");
    assert.match(flash(r)!.texto, /Animación de la escena 1 en cola/);
    const [t0] = await trabajosCrearVideo(a);
    assert.deepEqual((t0.parametros as any).imagenInicial, { tipo: "secuencia", secuenciaId: s.id, escenaId: escena.id, version: version.n });
    assert.equal((t0.parametros as any).duracion, 2); assert.equal((t0.parametros as any).calidad, 360);
    const t = await terminal(a, t0.id);
    assert.equal(t.estado, "completado", `${t.estado}: ${t.mensaje}`);
    // El grafo que recibió ComfyUI (con los nombres de imagen ya sustituidos por los de la subida).
    assert.equal(a.falso.r.prompts.length, 1, "un fragmento de 2 s");
    const g = a.falso.r.prompts[0];
    const por = (c: string) => Object.entries(g).filter(([, n]) => n.class_type === c);
    const [[idCarga, carga]] = por("LoadImage"); const [[, wan]] = por("WanImageToVideo");
    assert.deepEqual(wan.inputs.start_image, [idCarga, 0]);
    assert.match(carga.inputs.image, /^nexus-lab\/.+_inicial\.png$/);
    assert.equal(por("EmptyHunyuanLatentVideo").length, 0, "no hay latente vacío: arranca de la imagen");
    assert.equal(wan.inputs.length % 4, 1, "4n+1 fotogramas");
    assert.ok(wan.inputs.width < wan.inputs.height, "aspecto 9:16 de la secuencia (no el 16:9 por defecto)");
    assert.deepEqual([wan.inputs.width % 16, wan.inputs.height % 16], [0, 0]);
    assert.equal(por("UNETLoader")[0][1].inputs.unet_name, MODELO);
    assert.equal(por("CLIPTextEncode")[0][1].inputs.text.includes("la cámara avanza despacio"), true);
    // La imagen subida a ComfyUI es EXACTAMENTE la versión de la escena.
    const subida = a.falso.r.subidas.find((x) => x.nombre.endsWith("_inicial.png"))!;
    assert.equal(subida.sha, sha(bytes)); assert.equal(subida.sha, version.sha256);
    // Salidas: vídeo real unido, constancia de la imagen inicial y manifiesto regenerable con la misma imagen.
    assert.ok(t.salidas.some((x) => x.nombre === "salida.mp4") && t.salidas.some((x) => x.nombre === "animar.json"));
    const dir = join(a.datos, "salidas", ana.id, t.id);
    const info = JSON.parse(await readFile(join(dir, "animar.json"), "utf8"));
    assert.equal(info.imagenInicial.escenaId, escena.id); assert.equal(info.archivo, "imagen-inicial.png");
    assert.equal(sha(await readFile(join(dir, "imagen-inicial.png"))), sha(bytes));
    const man = JSON.parse(await readFile(join(dir, "fragmentos-manifiesto.json"), "utf8"));
    assert.equal(man.fragmentos[0].parametros.modo, "inicial"); assert.equal(man.fragmentos[0].parametros.imagenInicialArchivo, "imagen-inicial.png");
    const dur = Number(spawnSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", join(dir, "salida.mp4")], { encoding: "utf8" }).stdout);
    assert.ok(dur > 1.5, `el vídeo unido dura ~2 s (${dur})`);
    // Mis generaciones (elemento de la biblioteca creado al completar) y «Trabajos de esta secuencia».
    const fin = await esperarCondicion("el trabajo tiene su elemento en Mis generaciones", async () => (await a.s.almacenes.trabajos.get(t.id))?.elementoId);
    assert.ok(fin);
    assert.equal((await a.pedir(ana, "/biblioteca")).status, 200);
    const pag = await (await a.pedir(ana, `${BASE}/${s.id}`)).text();
    assert.match(pag, /El faro: animar escena 1/); assert.match(pag, /Ver vídeo/);
  } finally { await a.cerrar(); }
});

test("seguridad: una escena o secuencia ajena no se anima (aviso/404), el ejecutor tampoco la resuelve, y una imagen alterada se rechaza por sha256", { skip: !hay, timeout: 180_000 }, async () => {
  const a = await arrancar();
  try {
    const ana = await a.entrar("ana", "guest"), jefa = await a.entrar("jefa", "admin");
    const { s, escena, version } = await secuenciaDe(a, ana.id);
    // Por la pantalla: la jefa (administración) no ve ni anima lo de ana.
    assert.equal((await a.pedir(jefa, `${BASE}/${s.id}`)).status, 404);
    const r = await animar(a, jefa, s.id, escena.id);
    assert.equal(r.status, 303); assert.equal(flash(r)?.tipo, "error"); assert.match(flash(r)!.texto, /Secuencia no encontrada/);
    assert.equal((await trabajosCrearVideo(a)).length, 0);
    // Escena inexistente en una secuencia propia.
    const e2 = await animar(a, ana, s.id, "no-existe");
    assert.match(flash(e2)!.texto, /Escena no encontrada/);
    // Saltándose la pantalla (trabajo directo en la cola de la jefa con la escena de ana): el ejecutor lo resuelve con SU dueño y falla.
    const params = { prompt: "mover", duracion: 2, calidad: 360, imagenInicial: { tipo: "secuencia", secuenciaId: s.id, escenaId: escena.id, version: version.n } };
    const tj = await a.s.trabajos.encolar({ id: jefa.id, role: "admin" } as never, { tipo: "crear-video", titulo: "intruso", parametros: params });
    const fj = await terminal(a, tj.id);
    assert.equal(fj.estado, "fallido"); assert.match(fj.mensaje ?? "", /no existe o no es tuya/);
    assert.equal(a.falso.r.prompts.length, 0, "ComfyUI no recibió nada");
    // Una subida ajena tampoco.
    const subAna = await a.s.subidas.guardar({ id: ana.id, role: "user" } as never, "x.png", pngUnico(), ["imagen"]);
    const ts = await a.s.trabajos.encolar({ id: jefa.id, role: "admin" } as never, { tipo: "crear-video", titulo: "intruso 2", parametros: { ...params, imagenInicial: { tipo: "subida", id: subAna.id } } });
    assert.equal((await terminal(a, ts.id)).estado, "fallido");
    assert.equal(a.falso.r.prompts.length, 0);
    // Versión inexistente / archivo alterado.
    const tv = await a.s.trabajos.encolar({ id: ana.id, role: "user" } as never, { tipo: "crear-video", titulo: "v9", parametros: { ...params, imagenInicial: { ...params.imagenInicial, version: 9 } } });
    const fv = await terminal(a, tv.id); assert.equal(fv.estado, "fallido"); assert.match(fv.mensaje ?? "", /no tiene la versión v9/);
    const sec = (await leer(a.datos, ana.id, s.id))!;
    await writeFile(rutaArchivo(a.datos, ana.id, s.id, sec.escenas[0].versiones[0].archivo), pngUnico());
    const tm = await a.s.trabajos.encolar({ id: ana.id, role: "user" } as never, { tipo: "crear-video", titulo: "alterada", parametros: params });
    const fm = await terminal(a, tm.id); assert.equal(fm.estado, "fallido"); assert.match(fm.mensaje ?? "", /no coincide con su huella/);
    assert.equal(a.falso.r.prompts.length, 0);
  } finally { await a.cerrar(); }
});

test("subida propia como imagen inicial; con un /object_info sin WanImageToVideo el grafo NO se envía y se dice por qué; crear-video normal sigue usando el latente vacío", { skip: !hay, timeout: 240_000 }, async () => {
  const a = await arrancar();
  try {
    const ana = await a.entrar("ana", "guest");
    const bytes = pngUnico();
    const sub = await a.s.subidas.guardar({ id: ana.id, role: "user" } as never, "inicio.png", bytes, ["imagen"]);
    const A = { id: ana.id, role: "user" } as never;
    const base = { prompt: "olas", duracion: 2, calidad: 360 };
    // 1) subida propia
    const t1 = await terminal(a, (await a.s.trabajos.encolar(A, { tipo: "crear-video", titulo: "subida", parametros: { ...base, imagenInicial: { tipo: "subida", id: sub.id } } })).id);
    assert.equal(t1.estado, "completado", `${t1.estado}: ${t1.mensaje}`);
    assert.equal(a.falso.r.subidas.find((x) => x.nombre.endsWith("_inicial.png"))?.sha, sha(bytes));
    assert.ok(Object.values(a.falso.r.prompts[0]).some((n) => n.class_type === "WanImageToVideo"));
    // 2) sin WanImageToVideo en el ComfyUI conectado: no se envía y el error nombra el nodo
    const { WanImageToVideo: _w, ...sin } = a.falso.r.esquema; void _w;
    a.falso.r.esquema = sin;
    const antes = a.falso.r.prompts.length;
    const t2 = await terminal(a, (await a.s.trabajos.encolar(A, { tipo: "crear-video", titulo: "sin nodo", parametros: { ...base, imagenInicial: { tipo: "subida", id: sub.id } } })).id);
    assert.equal(t2.estado, "fallido"); assert.match(t2.mensaje ?? "", /no es válido para tu ComfyUI y no se envía.*WanImageToVideo/);
    assert.equal(a.falso.r.prompts.length, antes, "no se envió ningún grafo");
    // 3) crear-video normal (sin imagen inicial): grafo de siempre, sin animar.json ni imagen subida
    a.falso.r.esquema = esquemaImagenAVideo({ unet: [MODELO], clip: [CODIF], vae: [VAE] });
    a.falso.r.subidas.length = 0;
    const t3 = await terminal(a, (await a.s.trabajos.encolar(A, { tipo: "crear-video", titulo: "normal", parametros: base })).id);
    assert.equal(t3.estado, "completado", `${t3.estado}: ${t3.mensaje}`);
    const g = a.falso.r.prompts[a.falso.r.prompts.length - 1];
    assert.ok(Object.values(g).some((n) => n.class_type === "EmptyHunyuanLatentVideo"));
    assert.equal(Object.values(g).filter((n) => ["WanImageToVideo", "LoadImage"].includes(n.class_type)).length, 0);
    assert.equal(a.falso.r.subidas.length, 0); assert.equal(t3.salidas.some((x) => x.nombre === "animar.json"), false);
    assert.equal((t3.parametros as any).imagenInicial, undefined);
  } finally { await a.cerrar(); }
});

test("sin ComfyUI: «Animar escena» encola y queda pendiente de validación con su motivo (no se simula)", { skip: !hay, timeout: 120_000 }, async () => {
  const a = await arrancar({ comfy: false });
  try {
    const ana = await a.entrar("ana", "guest");
    const { s, escena } = await secuenciaDe(a, ana.id);
    const html = await (await a.pedir(ana, `${BASE}/${s.id}`)).text();
    assert.match(html, /Queda pendiente de validación|Puedes encolarlo igualmente/);
    const r = await animar(a, ana, s.id, escena.id);
    assert.equal(flash(r)?.tipo, "aviso"); assert.match(flash(r)!.texto, /pendiente de validación/);
    const [t0] = await trabajosCrearVideo(a);
    const t = await terminal(a, t0.id);
    assert.equal(t.estado, "pendiente-validacion"); assert.match(t.mensaje ?? "", /ComfyUI/);
    assert.equal(a.falso.r.prompts.length, 0);
    assert.match(await (await a.pedir(ana, `${BASE}/${s.id}`)).text(), /Pendiente de validación/);
  } finally { await a.cerrar(); }
});

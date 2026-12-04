// Carpetas vigiladas → ENTRADA REAL de flujos y trabajos de edición. Disco real, cola real, ffmpeg/ffprobe reales (sin GPU ni IA).
// Se comprueba con medidas (duración, dimensiones, sha256), no con textos: el resultado derivado procede de ESE archivo.
// Esperas por condición (ayudantes/esperar.ts); nada de tiempos fijos para afirmar que algo pasó.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFile, copyFile, mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crearServicios, type Servicios } from "../../lib/lab/app/servicios.ts";
import type { Usuario } from "../../lib/lab/app/nucleo/sesion.ts";
import type { TrabajoFila } from "../../lib/lab/app/nucleo/trabajos.ts";
import { crearEjecutores } from "../../lib/lab/app/ejecutores/index.ts";
import { TIPO_FLUJO, tablaFlujos } from "../../lib/lab/app/ejecutores/motion-flujo.ts";
import { agregarConexion, agregarNodo, crearFlujo, guardarFlujo, planificar, traducirFlujo, type Flujo, type Parametros } from "../../lib/lab/motion/flujos/index.ts";
import { esperarCondicion } from "./ayudantes/esperar.ts";

const RAPIDO = { sondeoMs: 20, antiReboteMs: 60, comprobacionesEstable: 2, intentosValidacion: 2 };
const sha = async (ruta: string) => createHash("sha256").update(await readFile(ruta)).digest("hex");
const ejecutarProceso = (cmd: string, args: string[]) => new Promise<string>((ok, mal) => execFile(cmd, args, { maxBuffer: 1 << 24 }, (e, o, er) => (e ? mal(new Error(`${cmd}: ${er}`)) : ok(String(o)))));
async function medir(ruta: string): Promise<{ dur: number; w: number; h: number }> {
  const j = JSON.parse(await ejecutarProceso("ffprobe", ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", ruta])) as { format: { duration?: string }; streams: { codec_type: string; width?: number; height?: number }[] };
  const v = j.streams.find((s) => s.codec_type === "video");
  return { dur: Number(j.format.duration ?? 0), w: v?.width ?? 0, h: v?.height ?? 0 };
}
/** Medios reales generados con ffmpeg (lavfi): vídeo con audio, imagen y audio. */
const crearVideo = (ruta: string, seg: number) => ejecutarProceso("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", `testsrc=duration=${seg}:size=320x240:rate=25`, "-f", "lavfi", "-i", `sine=frequency=440:duration=${seg}`, "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", ruta]);
const crearImagen = (ruta: string) => ejecutarProceso("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=320x240:rate=1", "-frames:v", "1", ruta]);
const crearAudio = (ruta: string, seg: number) => ejecutarProceso("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", `sine=frequency=330:duration=${seg}`, ruta]);

async function entorno() {
  const raiz = await realpath(await mkdtemp(join(tmpdir(), "nx-entrada-")));
  const datos = join(raiz, "datos");
  const s: Servicios = await crearServicios({ datos, recursos: false, arbitro: false, vigilarUbicaciones: false, ejecutores: crearEjecutores, carpetasVigiladas: RAPIDO });
  await s.arrancar();
  const usuario = (nombre: string, rol: "admin" | "guest" = "admin"): Promise<Usuario> => s.sesiones.crearUsuario({ nombre, rol, contrasena: "contrasena-larga-1" });
  async function carpeta(nombre = "entrada"): Promise<string> { const d = join(raiz, nombre); await mkdir(d, { recursive: true }); return realpath(d); }
  async function flujo(u: Usuario, f: Flujo): Promise<string> {
    await tablaFlujos(datos).insert({ id: f.id, ownerId: u.id, nombre: f.nombre, json: guardarFlujo(f), actualizadoEn: "2026-12-04T00:00:00Z" });
    return f.id;
  }
  const trabajos = () => s.almacenes.trabajos.list();
  const terminado = (id: string) => esperarCondicion(`trabajo ${id} terminado`, async () => { const t = await s.almacenes.trabajos.get(id); return t && ["completado", "fallido", "cancelado"].includes(t.estado) ? t : null; });
  const dirSalida = (t: TrabajoFila) => join(datos, "salidas", t.ownerId, t.id);
  const informe = async (t: TrabajoFila) => JSON.parse(await readFile(join(dirSalida(t), "informe-flujo.json"), "utf8")) as { nodos: { id: string; estado: string; detalle: string }[]; avisos: string[]; entrada?: { sha256: string }; entradaUsada?: { nodo: string; sha256Entrada: string; duracionEntradaSeg: number; duracionSalidaSeg: number | null; sha256Salida: string; bytesEntrada: number }[]; avisoEntrada?: string };
  return { raiz, datos, s, usuario, carpeta, flujo, trabajos, terminado, dirSalida, informe, async cerrar() { await s.trabajos.detener(); await rm(raiz, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); } };
}
const reglaFlujo = (carpeta: string, flujoId: string, ext: string[], extra: Record<string, string> = {}) => {
  const f = new URLSearchParams({ nombre: "Regla", carpeta, destino: "flujo", flujoId, maxMb: "50", maxPorMinuto: "30", activa: "1", ...extra });
  for (const e of ext) f.append("extension", e);
  return f;
};
const flujoEntrada = (id: string, tipo: string, parametros: Parametros, conExportacion = tipo === "entrada-video"): Flujo => {
  let f = agregarNodo(crearFlujo({ id, nombre: `Entrada ${id}`, creadoEn: "2026-12-04T00:00:00Z" }), { id: "entrada", tipo, parametros });
  if (conExportacion) {
    f = agregarNodo(f, { id: "exp", tipo: "exportacion", parametros: { calidad: "borrador" } });
    f = agregarConexion(f, { desde: "entrada", puertoSalida: "video", hasta: "exp", puertoEntrada: "video" });
  }
  return f;
};
const unTrabajo = async (e: Awaited<ReturnType<typeof entorno>>, n = 1) => esperarCondicion(`${n} trabajo(s) encolado(s)`, async () => { const l = await e.trabajos(); return l.length >= n ? l : null; });

test("vídeo en carpeta vigilada → flujo con «Archivo de entrada: vídeo» deriva un 9:16 recortado de ESE archivo (dos archivos distintos, dos resultados distintos)", async () => {
  const e = await entorno();
  try {
    const ana = await e.usuario("ana");
    const dir = await e.carpeta();
    const fid = await e.flujo(ana, flujoEntrada("f-video", "entrada-video", { formato: "9:16", inicio: 0.5, fin: 2.5 }));
    const origen = join(e.raiz, "origen"); await mkdir(origen);
    await crearVideo(join(origen, "corto.mp4"), 3); await crearVideo(join(origen, "largo.mp4"), 6);
    await e.s.carpetas.crear(ana, reglaFlujo(dir, fid, [".mp4"]));
    await copyFile(join(origen, "corto.mp4"), join(dir, "corto.mp4"));
    const [t1] = await unTrabajo(e);
    const r1 = await e.terminado(t1.id);
    assert.equal(r1.estado, "completado", r1.mensaje ?? "");
    assert.ok(r1.salidas.some((s) => s.nombre === "entrada-video.mp4"), r1.salidas.map((s) => s.nombre).join());
    const m1 = await medir(join(e.dirSalida(r1), "entrada-video.mp4"));
    assert.ok(Math.abs(m1.dur - 2) < 0.35, `duración ${m1.dur}`);
    assert.ok(m1.h > m1.w && Math.abs(m1.w / m1.h - 9 / 16) < 0.02, `9:16, salió ${m1.w}x${m1.h}`);
    const inf1 = await e.informe(r1);
    assert.equal(inf1.entradaUsada![0].sha256Entrada, await sha(join(origen, "corto.mp4")), "el sha256 usado es el del archivo detectado");
    assert.ok(Math.abs(inf1.entradaUsada![0].duracionEntradaSeg - 3) < 0.2);
    assert.equal(inf1.entradaUsada![0].sha256Salida, await sha(join(e.dirSalida(r1), "entrada-video.mp4")));
    assert.equal(inf1.nodos.find((n) => n.id === "entrada")!.estado, "ejecutado");
    assert.equal(inf1.nodos.find((n) => n.id === "exp")!.estado, "ejecutado");
    // Otro archivo, otro resultado (prueba de que se usa el archivo real y no un valor fijo): sin recorte ni reencuadre, la duración es la de la fuente.
    await tablaFlujos(e.datos).update(fid, { json: guardarFlujo(flujoEntrada("f-video", "entrada-video", { formato: "original", inicio: 0, fin: 0 })) });
    await copyFile(join(origen, "largo.mp4"), join(dir, "largo.mp4"));
    const [, t2] = (await unTrabajo(e, 2)).sort((a, b) => a.queuedAt.localeCompare(b.queuedAt));
    const r2 = await e.terminado(t2.id);
    assert.equal(r2.estado, "completado", r2.mensaje ?? "");
    const m2 = await medir(join(e.dirSalida(r2), "entrada-video.mp4"));
    assert.ok(Math.abs(m2.dur - 6) < 0.35, `duración ${m2.dur}`);
    assert.equal(m2.w, 320); assert.equal(m2.h, 240);
    assert.equal((await e.informe(r2)).entradaUsada![0].sha256Entrada, await sha(join(origen, "largo.mp4")));
    assert.equal((await readFile(join(dir, "corto.mp4"))).length > 0, true, "el original no se toca");
  } finally { await e.cerrar(); }
});

test("imagen y audio en carpeta vigilada → nodos de entrada de imagen (1:1) y audio (recorte) producen salidas derivadas reales", async () => {
  const e = await entorno();
  try {
    const ana = await e.usuario("ana");
    const origen = join(e.raiz, "origen"); await mkdir(origen);
    await crearImagen(join(origen, "foto.png")); await crearAudio(join(origen, "voz.wav"), 4);
    const dirI = await e.carpeta("imagenes"), dirA = await e.carpeta("audios");
    await e.s.carpetas.crear(ana, reglaFlujo(dirI, await e.flujo(ana, flujoEntrada("f-img", "entrada-imagen", { formato: "1:1" })), [".png"]));
    await e.s.carpetas.crear(ana, reglaFlujo(dirA, await e.flujo(ana, flujoEntrada("f-aud", "entrada-audio", { inicio: 1, fin: 3 })), [".wav"]));
    await copyFile(join(origen, "foto.png"), join(dirI, "foto.png"));
    await copyFile(join(origen, "voz.wav"), join(dirA, "voz.wav"));
    const lista = await unTrabajo(e, 2);
    for (const t of lista) {
      const r = await e.terminado(t.id);
      assert.equal(r.estado, "completado", r.mensaje ?? "");
      const inf = await e.informe(r);
      if (r.salidas.some((s) => s.nombre === "entrada-imagen.png")) {
        const m = await medir(join(e.dirSalida(r), "entrada-imagen.png"));
        assert.equal(m.w, 240); assert.equal(m.h, 240, "cuadrada a partir de 320x240");
        assert.equal(inf.entradaUsada![0].sha256Entrada, await sha(join(origen, "foto.png")));
      } else {
        const m = await medir(join(e.dirSalida(r), "entrada-audio.m4a"));
        assert.ok(Math.abs(m.dur - 2) < 0.3, `duración ${m.dur}`);
        assert.equal(inf.entradaUsada![0].sha256Entrada, await sha(join(origen, "voz.wav")));
      }
    }
    assert.equal(lista.length, 2);
  } finally { await e.cerrar(); }
});

test("flujo con nodo de entrada: sin `entrada` → error claro; tipo equivocado → error claro; `entrada` sin nodo → aviso en el informe", async () => {
  const e = await entorno();
  try {
    const ana = await e.usuario("ana");
    const actor = { id: ana.id, rol: "admin" as const };
    const conNodo = await e.flujo(ana, flujoEntrada("f-con", "entrada-video", {}));
    // Un flujo con metadatos para que «sin nodo de entrada» sí produzca algo.
    let fm = agregarNodo(crearFlujo({ id: "f-meta", nombre: "Metadatos", creadoEn: "2026-12-04T00:00:00Z" }), { id: "g", tipo: "guion", parametros: { texto: "Un cuento corto de un zorro y la luna." } });
    fm = agregarNodo(fm, { id: "m", tipo: "metadatos", parametros: { red: "youtube" } });
    fm = agregarConexion(fm, { desde: "g", puertoSalida: "guion", hasta: "m", puertoEntrada: "guion" });
    const fMeta = await e.flujo(ana, fm);
    const t0 = await e.s.trabajos.encolar(actor, { tipo: TIPO_FLUJO, titulo: "sin entrada", parametros: { flujoId: conNodo } });
    const r0 = await e.terminado(t0.id);
    assert.equal(r0.estado, "fallido");
    assert.match(r0.mensaje ?? "", /Archivo de entrada.*no trae ningún archivo/);
    // Imagen entregada a un flujo que espera vídeo: lo registra la subida real de la carpeta.
    const dir = await e.carpeta();
    await crearImagen(join(dir, "foto.png"));
    await e.s.carpetas.crear(ana, reglaFlujo(dir, conNodo, [".png"]));
    const [t1] = await unTrabajo(e, 2).then((l) => l.filter((t) => t.id !== t0.id));
    const r1 = await e.terminado(t1.id);
    assert.equal(r1.estado, "fallido");
    assert.match(r1.mensaje ?? "", /espera video.*foto\.png/);
    // `entrada` presente pero el flujo no tiene nodo de entrada → se ejecuta y avisa.
    const ent = (t1.parametros as { entrada: Record<string, unknown> }).entrada;
    const t2 = await e.s.trabajos.encolar(actor, { tipo: TIPO_FLUJO, titulo: "entrada ignorada", parametros: { flujoId: fMeta, entrada: ent } });
    const r2 = await e.terminado(t2.id);
    assert.equal(r2.estado, "completado", r2.mensaje ?? "");
    const inf = await e.informe(r2);
    assert.match(inf.avisoEntrada ?? "", /no tiene ningún nodo «Archivo de entrada»/);
    assert.ok(inf.avisos.some((a) => /Archivo de entrada/.test(a)));
  } finally { await e.cerrar(); }
});

test("traducción pura: el nodo de entrada se traduce a un uso con parámetros; sin archivo queda omitido; el audio de entrada alimenta la música del render", () => {
  const f = flujoEntrada("f-t", "entrada-video", { formato: "1:1", inicio: 1, fin: 4 });
  const sin = traducirFlujo(f, planificar(f));
  assert.deepEqual(sin.entradasEsperadas, ["video"]);
  assert.equal(sin.usosEntrada.length, 0);
  assert.equal(sin.pasos.find((p) => p.id === "entrada")!.estado, "omitido");
  const con = traducirFlujo(f, planificar(f), { entrada: { tipo: "video", nombre: "x.mp4" } });
  assert.deepEqual(con.usosEntrada, [{ nodoId: "entrada", tipo: "video", formato: "1:1", inicio: 1, fin: 4, salida: "entrada-video.mp4" }]);
  const mal = traducirFlujo(f, planificar(f), { entrada: { tipo: "audio" } });
  assert.equal(mal.usosEntrada.length, 0);
  assert.match(mal.pasos.find((p) => p.id === "entrada")!.detalle, /Espera un vídeo.*un audio/);
  const inverso = traducirFlujo(flujoEntrada("f-t2", "entrada-video", { inicio: 5, fin: 2 }), undefined, { entrada: { tipo: "video" } });
  assert.match(inverso.problemasEntrada.join(" "), /fin del recorte/);
});

test("regla con tipo de trabajo «editar-video» usa el vídeo detectado como origen; los tipos que no leen archivos no se pueden elegir", async () => {
  const e = await entorno();
  try {
    const ana = await e.usuario("ana");
    const dir = await e.carpeta();
    const f = (extra: Record<string, string>, ext = [".mp4"]) => { const x = new URLSearchParams({ nombre: "Edición", carpeta: dir, destino: "trabajo", tipoTrabajo: "editar-video", maxMb: "50", maxPorMinuto: "30", activa: "1", ...extra }); for (const k of ext) x.append("extension", k); return x; };
    await assert.rejects(e.s.carpetas.crear(ana, f({ tipoTrabajo: "motion-historias" })), /no usa ningún archivo de entrada/);
    await assert.rejects(e.s.carpetas.crear(ana, f({ tipoTrabajo: "crear-imagen" }, [".png"])), /no usa ningún archivo de entrada/);
    await assert.rejects(e.s.carpetas.crear(ana, f({}, [".png"])), /solo recibe video/);
    assert.ok(e.s.carpetas.tiposConEntrada().includes("editar-video") && e.s.carpetas.tiposConEntrada().includes(TIPO_FLUJO));
    assert.ok(!e.s.carpetas.tiposConEntrada().some((t) => ["motion-historias", "crear-imagen", "editar-imagen", "crear-video", "genjutsu"].includes(t)));
    await e.s.carpetas.crear(ana, f({ parametros: JSON.stringify({ op: "cortar", inicio: 0.5, fin: 1.5 }) }));
    const origen = join(e.raiz, "origen"); await mkdir(origen);
    await crearVideo(join(origen, "clip.mp4"), 4);
    await copyFile(join(origen, "clip.mp4"), join(dir, "clip.mp4"));
    const [t] = await unTrabajo(e);
    assert.equal(t.tipo, "editar-video");
    const r = await e.terminado(t.id);
    assert.equal(r.estado, "completado", r.mensaje ?? "");
    const m = await medir(join(e.dirSalida(r), "salida.mp4"));
    assert.ok(Math.abs(m.dur - 1) < 0.3, `duración ${m.dur}`);
    assert.equal(m.w, 320);
    // Una imagen NO se acepta como origen de «editar-video» (aunque alguien encole el trabajo a mano con una entrada de imagen).
    await crearImagen(join(origen, "x.png"));
    const dirImg = await e.carpeta("img");
    await copyFile(join(origen, "x.png"), join(dirImg, "x.png"));
    await e.s.carpetas.crear(ana, reglaFlujo(dirImg, await e.flujo(ana, flujoEntrada("f-i", "entrada-imagen", {})), [".png"]));
    const ti = (await unTrabajo(e, 2)).find((x) => x.tipo === TIPO_FLUJO)!;
    const ent = (ti.parametros as { entrada: Record<string, unknown> }).entrada;
    await assert.rejects(e.s.trabajos.encolar({ id: ana.id, rol: "admin" }, { tipo: "editar-video", titulo: "mal", parametros: { op: "cortar", inicio: 0, fin: 1, entrada: ent } }), /necesita un vídeo/);
  } finally { await e.cerrar(); }
});

test("aislamiento: otro usuario no puede usar la entrada ajena (subida ni copia), ni con rutas, ni con el archivo alterado", async () => {
  const e = await entorno();
  try {
    const ana = await e.usuario("ana"), beto = await e.usuario("beto", "guest");
    const dir = await e.carpeta();
    await crearVideo(join(dir, "v.mp4"), 2);
    await e.s.carpetas.crear(ana, reglaFlujo(dir, await e.flujo(ana, flujoEntrada("f-ana", "entrada-video", {})), [".mp4"]));
    const [ta] = await unTrabajo(e);
    await e.terminado(ta.id);
    const ent = (ta.parametros as { entrada: { subidaId?: string; archivoId?: string; ext: string } }).entrada;
    assert.ok(ent.subidaId, "un vídeo pequeño queda registrado como subida de ana");
    const flujoBeto = await e.flujo(beto, flujoEntrada("f-beto", "entrada-video", {}));
    const actorB = { id: beto.id, rol: "guest" as const };
    // Subida de ana usada por un trabajo de beto → «no encontrado».
    const t1 = await e.s.trabajos.encolar(actorB, { tipo: TIPO_FLUJO, titulo: "ajena", parametros: { flujoId: flujoBeto, entrada: ent } });
    const r1 = await e.terminado(t1.id);
    assert.equal(r1.estado, "fallido");
    assert.match(r1.mensaje ?? "", /no encontrado/i);
    // Lo mismo con editar-video.
    const t2 = await e.s.trabajos.encolar(actorB, { tipo: "editar-video", titulo: "ajena", parametros: { op: "cortar", inicio: 0, fin: 1, entrada: ent } });
    assert.match((await e.terminado(t2.id)).mensaje ?? "", /no encontrado/i);
    // Copia (archivoId) del área de ana referenciada por beto: su área no la contiene.
    const dirAna = join(e.datos, "carpetas-vigiladas", "entradas", ana.id);
    await mkdir(dirAna, { recursive: true });
    await copyFile(join(dir, "v.mp4"), join(dirAna, "copia-ana.mp4"));
    const base = { origen: "carpeta-vigilada", reglaId: "r-x", nombre: "v.mp4", ext: "mp4", bytes: (await readFile(join(dir, "v.mp4"))).length, sha256: await sha(join(dir, "v.mp4")) };
    const t3 = await e.s.trabajos.encolar(actorB, { tipo: TIPO_FLUJO, titulo: "copia ajena", parametros: { flujoId: flujoBeto, entrada: { ...base, archivoId: "copia-ana" } } });
    assert.match((await e.terminado(t3.id)).mensaje ?? "", /ya no está disponible/);
    // Rutas del cliente: rechazadas al validar.
    for (const malo of ["../copia-ana", "/etc/passwd", "a/b", "..\\x"]) await assert.rejects(e.s.trabajos.encolar(actorB, { tipo: TIPO_FLUJO, titulo: "ruta", parametros: { flujoId: flujoBeto, entrada: { ...base, archivoId: malo } } }), /entrada del flujo/);
    // La copia de ana, usada por ana pero con el contenido alterado: sha256 distinto → error (no se procesa algo distinto de lo detectado).
    const flujoAna = await e.flujo(ana, flujoEntrada("f-ana2", "entrada-video", {}));
    await appendFile(join(dirAna, "copia-ana.mp4"), "basura");
    const t4 = await e.s.trabajos.encolar({ id: ana.id, rol: "admin" }, { tipo: TIPO_FLUJO, titulo: "alterada", parametros: { flujoId: flujoAna, entrada: { ...base, archivoId: "copia-ana" } } });
    assert.match((await e.terminado(t4.id)).mensaje ?? "", /no coincide con el que se detectó/);
    // Enlace simbólico dentro del área: no se sigue.
    await rm(join(dirAna, "copia-ana.mp4"));
    const { symlink } = await import("node:fs/promises");
    await symlink(join(dir, "v.mp4"), join(dirAna, "copia-ana.mp4"));
    const t5 = await e.s.trabajos.encolar({ id: ana.id, rol: "admin" }, { tipo: TIPO_FLUJO, titulo: "enlace", parametros: { flujoId: flujoAna, entrada: { ...base, archivoId: "copia-ana" } } });
    assert.match((await e.terminado(t5.id)).mensaje ?? "", /no es válido/);
  } finally { await e.cerrar(); }
});

test("archivo a medio copiar: un vídeo escrito por partes lentamente no se encola hasta estar completo y entonces se procesa entero", async () => {
  const e = await entorno();
  try {
    const ana = await e.usuario("ana");
    const dir = await e.carpeta();
    const origen = join(e.raiz, "origen"); await mkdir(origen);
    await crearVideo(join(origen, "grande.mp4"), 5);
    const bytes = await readFile(join(origen, "grande.mp4"));
    await e.s.carpetas.crear(ana, reglaFlujo(dir, await e.flujo(ana, flujoEntrada("f-p", "entrada-video", {})), [".mp4"]));
    const destino = join(dir, "grande.mp4");
    await writeFile(destino, "");
    const trozos = 8, paso = Math.ceil(bytes.length / trozos);
    for (let i = 0; i < trozos; i++) {
      await appendFile(destino, bytes.subarray(i * paso, (i + 1) * paso));
      await new Promise((r) => setTimeout(r, 40));
      assert.equal((await e.trabajos()).length, 0, `no se encola con ${(i + 1) * paso} de ${bytes.length} bytes`);
    }
    const [t] = await unTrabajo(e);
    const r = await e.terminado(t.id);
    assert.equal(r.estado, "completado", r.mensaje ?? "");
    assert.equal((t.parametros as { entrada: { bytes: number } }).entrada.bytes, bytes.length);
    assert.ok(Math.abs((await medir(join(e.dirSalida(r), "entrada-video.mp4"))).dur - 5) < 0.35);
  } finally { await e.cerrar(); }
});

test("descarga con temporal: «.crdownload» al lado impide procesar; al renombrar al nombre final (misma fecha) se procesa; `.part`, `~$`, `.!ut` también esperan", async () => {
  const e = await entorno();
  try {
    const ana = await e.usuario("ana");
    const dir = await e.carpeta();
    const origen = join(e.raiz, "origen"); await mkdir(origen);
    await crearVideo(join(origen, "ok.mp4"), 2);
    await e.s.carpetas.crear(ana, reglaFlujo(dir, await e.flujo(ana, flujoEntrada("f-c", "entrada-video", {})), [".mp4"]));
    // Estilo Chrome: «dl.mp4.crdownload» se escribe y al terminar se renombra a «dl.mp4».
    await copyFile(join(origen, "ok.mp4"), join(dir, "dl.mp4.crdownload"));
    for (let i = 0; i < 8; i++) await e.s.carpetas.vigilante.tick();
    assert.equal((await e.trabajos()).length, 0, "el .crdownload se ignora");
    await rename(join(dir, "dl.mp4.crdownload"), join(dir, "dl.mp4"));
    const [t] = await unTrabajo(e);
    assert.equal((t.parametros as { entrada: { nombre: string } }).entrada.nombre, "dl.mp4");
    assert.equal((await e.terminado(t.id)).estado, "completado");
    // Archivo ya completo en tamaño pero con compañero temporal (copia que aún no cierra): espera hasta que el compañero desaparece.
    const casos: [string, string][] = [["a.mp4", "a.mp4.part"], ["b.mp4", "~$b.mp4"], ["c.mp4", "c.mp4.!ut"], ["d.mp4", "d.tmp"]];
    for (const [nombre, comp] of casos) {
      await writeFile(join(dir, comp), "temporal");
      // Contenido distinto en cada archivo para que no se descarte por sha256 duplicado.
      await crearVideo(join(dir, nombre), 3 + casos.findIndex((c) => c[0] === nombre) * 0.5);
    }
    const antes = (await e.trabajos()).length;
    for (let i = 0; i < 10; i++) await e.s.carpetas.vigilante.tick();
    assert.equal((await e.trabajos()).length, antes, "con compañero temporal no se encola ninguno");
    const evs = (await e.s.carpetas.eventos.list()).filter((x) => /archivo temporal a su lado/.test(x.mensaje));
    assert.ok(evs.length >= 4, "queda constancia en el diario");
    for (const [, comp] of casos) await rm(join(dir, comp));
    await esperarCondicion("los 4 se encolan al desaparecer los temporales", async () => (await e.trabajos()).length === antes + 4);
  } finally { await e.cerrar(); }
});

test("contenedor ilegible (mp4 truncado, tamaño estable): «aún no estable» unas veces y luego error con motivo; no se encola ni se mueve sin pedirlo", async () => {
  const e = await entorno();
  try {
    const ana = await e.usuario("ana");
    const dir = await e.carpeta();
    const origen = join(e.raiz, "origen"); await mkdir(origen);
    await crearVideo(join(origen, "bueno.mp4"), 4);
    const bytes = await readFile(join(origen, "bueno.mp4"));
    await writeFile(join(dir, "roto.mp4"), bytes.subarray(0, Math.floor(bytes.length / 3))); // sin «moov» al final → ffprobe falla
    const regla = await e.s.carpetas.crear(ana, reglaFlujo(dir, await e.flujo(ana, flujoEntrada("f-r", "entrada-video", {})), [".mp4"], { moverErrores: "1" }));
    const ev = await esperarCondicion("evento de error con motivo", async () => (await e.s.carpetas.eventos.list()).find((x) => x.reglaId === regla.id && x.tipo === "error" && x.archivo === "roto.mp4"));
    assert.match(ev.mensaje, /no se puede leer como mp4 tras 2 intentos.*ffprobe/);
    assert.equal((await e.trabajos()).length, 0, "no se encola");
    const pr = (await e.s.carpetas.procesados.list()).find((p) => p.reglaId === regla.id)!;
    assert.equal(pr.estado, "error");
    await esperarCondicion("movido a errores", async () => (await e.s.carpetas.eventos.list()).some((x) => x.tipo === "movido"));
    assert.equal((await readFile(join(dir, "errores", "roto.mp4"))).length, Math.floor(bytes.length / 3));
    // Un archivo bueno posterior sí se procesa.
    await copyFile(join(origen, "bueno.mp4"), join(dir, "bueno.mp4"));
    const [t] = await unTrabajo(e);
    assert.equal((await e.terminado(t.id)).estado, "completado");
  } finally { await e.cerrar(); }
});

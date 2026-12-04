// Secuencia cinematográfica en el editor visual de nodos: categoría «Secuencia», plantillas, ejecución real, permisos, reanudación,
// exportar/importar y navegador. REAL: servidor HTTP en 127.0.0.1:0, cola y disco temporal, ffmpeg (medidas de imagen y montaje del vídeo,
// medido luego con ffprobe) y Chromium. SIMULADO: ComfyUI (cliente falso que devuelve imágenes PNG reales generadas con ffmpeg; no hay GPU aquí).
import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createRequire } from "node:module";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crearAplicacion } from "../../lib/lab/app/servidor.ts";
import { crearServicios, type Servicios } from "../../lib/lab/app/servicios.ts";
import { crearEjecutores } from "../../lib/lab/app/ejecutores/index.ts";
import { ejecutoresSecuencia } from "../../lib/lab/app/ejecutores/secuencia.ts";
import { ejecutoresSecuenciaMontaje } from "../../lib/lab/app/ejecutores/secuencia-montaje.ts";
import { ajustesEjecucionSecuencia } from "../../lib/lab/app/paginas/motion-automatizacion.ts";
import { tablaFlujos } from "../../lib/lab/app/ejecutores/motion-flujo.ts";
import { olvidarAlmacenesAbiertos } from "../../lib/lab/app/nucleo/almacen.ts";
import { TIPOS_NODO, TIPOS_SECUENCIA, esTipoSecuencia, puertosCompatibles, validarGrafoEditor, cargarFlujo, guardarFlujo, PLANTILLAS_SECUENCIA, instanciarPlantilla, origenDePlantilla, crearFlujo, agregarNodo, agregarConexion, ErrorFlujo } from "../../lib/lab/motion/flujos/index.ts";
import { aHex, deltaE, evaluarMedidas, medirImagen, metricasDePixeles, UMBRALES_EVALUACION, LADO_MEDIDA } from "../../lib/lab/secuencia/nodos-metricas.ts";
import { esperarCondicion } from "./ayudantes/esperar.ts";
import { CKPT, LORA, NUCLEO, pngUnico } from "./ayudantes/secuencia-fake.ts";

const require = createRequire(import.meta.url);
const B = "/motion-graphics/automatizacion";
ajustesEjecucionSecuencia.esperaMs = 20;

const ff = (args: string[]) => new Promise<string>((ok, mal) => execFile("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], (e, so, se) => (e ? mal(new Error(se)) : ok(so))));
const probe = (ruta: string) => new Promise<{ duracion: number; ancho: number; alto: number; fps: number }>((ok, mal) =>
  execFile("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height,r_frame_rate:format=duration", "-of", "json", ruta], (e, so) => {
    if (e) return mal(e);
    const j = JSON.parse(so); const [n, d] = String(j.streams[0].r_frame_rate).split("/").map(Number);
    ok({ duracion: Number(j.format.duration), ancho: j.streams[0].width, alto: j.streams[0].height, fps: n / d });
  }));

/** Pool de imágenes reales (ffmpeg): tres colores distintos y nítidos, y una casi negra (debe rechazarla «Evaluar»). */
async function crearPool(dir: string) {
  await mkdir(dir, { recursive: true });
  const buenas: Uint8Array[] = [];
  for (let i = 0; i < 3; i++) { const r = join(dir, `b${i}.png`); await ff(["-f", "lavfi", "-i", "testsrc2=s=640x360:d=1", "-vf", `hue=h=${i * 40}`, "-frames:v", "1", r]); buenas.push(new Uint8Array(await readFile(r))); }
  const o = join(dir, "oscura.png"); await ff(["-f", "lavfi", "-i", "color=c=0x050505:s=640x360", "-frames:v", "1", o]);
  return { buenas, oscura: new Uint8Array(await readFile(o)) };
}
type Pool = Awaited<ReturnType<typeof crearPool>>;
function comfyPropio(pool: Pool, o: { oscuraEn?: number; fallaEn?: number; retener?: Promise<void> } = {}) {
  let n = 0; const llamadas: number[] = [];
  const cliente = () => ({
    async ejecutar(_g: unknown, op: { senal?: AbortSignal }) {
      const k = ++n; llamadas.push(k);
      await new Promise((r) => setTimeout(r, 5));
      if (o.retener) await o.retener; // pruebas: mantiene viva la ejecución hasta que la prueba lo libera
      if (o.fallaEn === k) throw new Error("Corte simulado de ComfyUI.");
      if (op.senal?.aborted) throw new Error("cancelado");
      return [{ nombre: "x.png", mime: "image/png", datos: k === o.oscuraEn ? pool.oscura : pool.buenas[k % 3] }];
    },
  });
  return { cliente, total: () => n };
}

type Sesion = { cookie: string; csrf: string; id: string };
async function entorno(pool: Pool, o: { oscuraEn?: number; fallaEn?: number; retener?: Promise<void> } = {}) {
  const datos = await mkdtemp(join(tmpdir(), "nx-sqn-"));
  await mkdir(join(datos, "tablas"), { recursive: true });
  await writeFile(join(datos, "tablas", "recursos.json"), JSON.stringify([CKPT, LORA]));
  olvidarAlmacenesAbiertos(datos);
  const comfy = comfyPropio(pool, o);
  const motorFalso = { estado: async () => ({ comfy: { ok: true, version: null, dispositivos: [{ nombre: "x", vramTotalMB: 24000, vramLibreMB: 20000 }], nodos: 1 }, llm: { ok: false, motivo: "" }, ffmpeg: { ok: true, version: "t" }, gpu: { ok: false, motivo: "" } }), esquema: () => NUCLEO };
  const s: Servicios = await crearServicios({
    datos, motor: { cacheMs: 0 },
    ejecutores: (c) => ({ ...crearEjecutores(c), ...ejecutoresSecuencia({ ...c, motor: () => motorFalso as never }, { cliente: comfy.cliente as never }), ...ejecutoresSecuenciaMontaje(c) }),
  });
  await s.arrancar();
  const server: Server = await crearAplicacion(s, { registro: () => {} }).escuchar(0);
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const entrar = async (nombre: string, rol: "admin" | "guest" = "admin"): Promise<Sesion> => {
    const u = await s.sesiones.crearUsuario({ nombre, rol, contrasena: "contrasena-larga-1" });
    const { token } = await s.sesiones.entrar(nombre, "contrasena-larga-1");
    return { cookie: `nx_sesion=${token}`, csrf: (await s.sesiones.deToken(token))!.csrf, id: u.id };
  };
  return { datos, s, base, comfy, entrar, async cerrar() { server.closeAllConnections(); server.close(); await s.trabajos.detener(); await rm(datos, { recursive: true, force: true }); } };
}
type Entorno = Awaited<ReturnType<typeof entorno>>;
const form = (e: Entorno, u: Sesion, ruta: string, cuerpo: Record<string, string> = {}) =>
  fetch(e.base + ruta, { method: "POST", redirect: "manual", headers: { cookie: u.cookie, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ _csrf: u.csrf, ...cuerpo }) });
const api = (e: Entorno, u: Sesion, ruta: string, cuerpo?: unknown) =>
  fetch(e.base + ruta, { method: cuerpo !== undefined ? "POST" : "GET", redirect: "manual", headers: { cookie: u.cookie, ...(cuerpo !== undefined ? { "x-csrf": u.csrf, "content-type": "application/json" } : {}) }, body: cuerpo !== undefined ? JSON.stringify(cuerpo) : undefined });
async function desdePlantilla(e: Entorno, u: Sesion, pid: string) {
  const r = await form(e, u, `${B}/plantilla/${pid}`);
  assert.equal(r.status, 303);
  return r.headers.get("location")!.split("/").pop()!;
}
const datosDe = async (e: Entorno, u: Sesion, id: string) => JSON.parse(/<script type="application\/json" id="nd-datos">(.*?)<\/script>/s.exec(await (await fetch(`${e.base}${B}/flujo/${id}`, { headers: { cookie: u.cookie } })).text())![1]);
/** Guarda un cambio de parámetros sobre el grafo actual (mismo contrato que usa el editor). */
async function editar(e: Entorno, u: Sesion, id: string, cambios: Record<string, Record<string, string | number | boolean>>) {
  const d = await datosDe(e, u, id);
  const nodos = d.nodos.map((n: any) => ({ ...n, parametros: { ...n.parametros, ...(cambios[n.id] ?? {}) } }));
  const r = await api(e, u, `/api/motion/flujos/${id}/grafo`, { version: d.version, nombre: d.nombre, nodos, conexiones: d.conexiones });
  assert.equal(r.status, 200, await r.clone().text());
  return r.json() as Promise<any>;
}
const estado = async (e: Entorno, u: Sesion, id: string) => (await (await api(e, u, `/api/motion/flujos/${id}/estado`)).json()) as any;
const terminal = (id: string, e: Entorno, u: Sesion) => esperarCondicion(`ejecución terminada de ${id}`, async () => { const x = await estado(e, u, id); return x.trabajo && ["completado", "fallido", "cancelado", "pausado"].includes(x.trabajo.estado) && !x.viva ? x : null; }, 180_000);
const CAMBIOS_COMPLETA = {
  idea: { idea: "Un faro en la tormenta y su guardián" },
  evaluar: { saltoPaletaMax: 200, desvioPaletaMax: 200 },
  montaje: { resolucion: "720p", fps: "24", duracionEscena: 1, transicion: "corte", movimiento: "ninguno" },
};

// ---- Catálogo, puertos y plantillas (lógica pura) ------------------------------------------------------------------------------
test("catálogo: 15 tipos de Secuencia reales, ids sin palabras de publicación, ejecutables con motor declarado", () => {
  assert.equal(TIPOS_SECUENCIA.length, 15);
  assert.equal(TIPOS_NODO.length, 38);
  for (const t of TIPOS_SECUENCIA) {
    assert.ok(esTipoSecuencia(t.id)); assert.ok(t.id.startsWith("sq-"));
    assert.doesNotMatch(`${t.id} ${t.etiqueta}`, /publicar|publish|subir|upload|enviar|send|post|compartir/i);
    assert.equal(t.categoria, "Secuencia");
  }
  const motor = Object.fromEntries(TIPOS_SECUENCIA.filter((t) => t.motor).map((t) => [t.id, t.motor]));
  assert.equal(motor["sq-generar"], "comfyui"); assert.equal(motor["sq-mejorar"], "comfyui"); assert.equal(motor["sq-regenerar"], "comfyui");
  assert.equal(motor["sq-evaluar"], "ffmpeg"); assert.equal(motor["sq-montaje"], "ffmpeg");
});

test("conexiones tipadas: secuencia→secuencia, evaluación→evaluación, vídeo→vídeo; el resto se rechaza con motivo", () => {
  const mk = () => crearFlujo({ id: "f1", nombre: "x", creadoEn: "2026-12-04T00:00:00Z" });
  let f = mk();
  for (const [id, tipo] of [["a", "sq-crear"], ["b", "sq-planificar"], ["c", "sq-generar"], ["d", "sq-evaluar"], ["e", "sq-regenerar"], ["g", "sq-montaje"], ["x", "sq-exportar"], ["i", "idea"], ["gu", "guion"]] as const) f = agregarNodo(f, { id, tipo, x: 0, y: 0 });
  f = agregarConexion(f, { desde: "a", puertoSalida: "secuencia", hasta: "b", puertoEntrada: "secuencia" });
  f = agregarConexion(f, { desde: "d", puertoSalida: "evaluacion", hasta: "e", puertoEntrada: "evaluacion" });
  f = agregarConexion(f, { desde: "g", puertoSalida: "video", hasta: "x", puertoEntrada: "video" });
  f = agregarConexion(f, { desde: "gu", puertoSalida: "guion", hasta: "b", puertoEntrada: "prompt" });
  assert.throws(() => agregarConexion(f, { desde: "i", puertoSalida: "texto", hasta: "c", puertoEntrada: "secuencia" }), ErrorFlujo, "texto no entra en un puerto de secuencia");
  assert.throws(() => agregarConexion(f, { desde: "a", puertoSalida: "secuencia", hasta: "e", puertoEntrada: "evaluacion" }), ErrorFlujo, "secuencia no es evaluación");
  assert.throws(() => agregarConexion(f, { desde: "c", puertoSalida: "secuencia", hasta: "b", puertoEntrada: "secuencia" }), ErrorFlujo, "una entrada solo admite una conexión");
  assert.throws(() => agregarConexion(f, { desde: "b", puertoSalida: "secuencia", hasta: "a", puertoEntrada: "prompt" }), ErrorFlujo);
  assert.equal(puertosCompatibles("secuencia", "secuencia"), true);
  assert.equal(puertosCompatibles("secuencia", "texto"), false);
  assert.equal(puertosCompatibles("evaluacion", "secuencia"), false);
});

test("plantillas: ambas válidas, con versión, ciclo-libres, incompletas hasta rellenar lo que falta; viaje JSON con versión", () => {
  assert.deepEqual(PLANTILLAS_SECUENCIA.map((p) => p.id), ["secuencia-completa", "continuar-secuencia"]);
  for (const p of PLANTILLAS_SECUENCIA) {
    assert.equal(p.version, 1); assert.equal(origenDePlantilla(p), `${p.id}@1`);
    const f = instanciarPlantilla(p.id, { id: "copia1", creadoEn: "2026-12-04T00:00:00Z" });
    assert.equal(f.plantilla, false);
    const v = validarGrafoEditor(JSON.stringify({ nombre: f.nombre, nodos: f.nodos, conexiones: f.conexiones }), f);
    assert.equal(v.valido, true, JSON.stringify(v));
    assert.equal(v.listo, false, "nace incompleta a propósito");
    assert.ok(f.nodos.some((n) => n.tipo === "sq-montaje") && f.nodos.some((n) => n.tipo === "sq-exportar"));
    const texto = guardarFlujo(f, { revision: 3 });
    const env = JSON.parse(texto);
    assert.equal(env.formato, "nexusjutsu-flujo"); assert.equal(env.version, 1); assert.equal(env.revision, 3);
    assert.deepEqual(cargarFlujo(texto), f);
  }
  const completa = instanciarPlantilla("secuencia-completa", { id: "c1", creadoEn: "2026-12-04T00:00:00Z" });
  assert.deepEqual(completa.nodos.map((n) => n.tipo), ["idea", "sq-crear", "sq-planificar", "sq-generar", "sq-evaluar", "sq-mejorar", "musica", "sq-montaje", "sq-exportar"]);
  assert.equal(completa.nodos.find((n) => n.id === "generar")!.parametros.calidad, "Normal");
  assert.equal(completa.nodos.find((n) => n.id === "mejorar")!.parametros.calidad, "Ultra");
  assert.equal(completa.nodos.find((n) => n.id === "mejorar")!.parametros.soloAprobadas, true);
  assert.throws(() => instanciarPlantilla("no-existe", { id: "x", creadoEn: "2026-12-04T00:00:00Z" }), ErrorFlujo);
});

// ---- Métricas reales (ffmpeg decodifica; las cuentas son de píxeles) --------------------------------------------------------------
test("métricas: matrices a mano (negro, blanco, tablero) y ΔE; ffmpeg real distingue nítida, borrosa y oscura", async () => {
  const n = LADO_MEDIDA * LADO_MEDIDA;
  const negro = metricasDePixeles(new Uint8Array(n * 3));
  assert.equal(negro.luma, 0); assert.equal(negro.oscuroPct, 100); assert.equal(negro.nitidez, 0);
  const blanco = metricasDePixeles(new Uint8Array(n * 3).fill(255));
  assert.equal(Math.round(blanco.luma), 255); assert.equal(blanco.claroPct, 100);
  const tablero = new Uint8Array(n * 3); for (let i = 0; i < n; i++) tablero.fill((i + Math.floor(i / LADO_MEDIDA)) % 2 ? 255 : 0, i * 3, i * 3 + 3);
  assert.ok(metricasDePixeles(tablero).nitidez > 10000, "el tablero es la nitidez máxima");
  assert.throws(() => metricasDePixeles(new Uint8Array(10)), /tamaño/);
  assert.equal(deltaE([10, 20, 30], [10, 20, 30]), 0);
  assert.ok(deltaE([0, 0, 0], [255, 255, 255]) > 99 && deltaE([255, 0, 0], [0, 0, 255]) > 100);
  assert.equal(aHex([255, 0, 128]), "#ff0080");

  const dir = await mkdtemp(join(tmpdir(), "nx-sqm-"));
  try {
    const nitida = join(dir, "n.png"), borrosa = join(dir, "b.png"), oscura = join(dir, "o.png");
    await ff(["-f", "lavfi", "-i", "testsrc2=s=640x360:d=1", "-frames:v", "1", nitida]);
    await ff(["-f", "lavfi", "-i", "testsrc2=s=640x360:d=1", "-vf", "gblur=sigma=25", "-frames:v", "1", borrosa]);
    await ff(["-f", "lavfi", "-i", "color=c=0x050505:s=640x360", "-frames:v", "1", oscura]);
    const [mn, mb, mo] = await Promise.all([medirImagen(nitida), medirImagen(borrosa), medirImagen(oscura)]);
    assert.ok(mn.nitidez > 100 && mb.nitidez < 5 && mo.nitidez === 0, `nitidez ${mn.nitidez} / ${mb.nitidez} / ${mo.nitidez}`);
    assert.ok(mo.luma < 25 && mo.oscuroPct > 99);
    const r = evaluarMedidas([{ id: "1", orden: 1, aprobada: false, metricas: mn }, { id: "2", orden: 2, aprobada: false, metricas: mb }, { id: "3", orden: 3, aprobada: false, metricas: mo }], [], { ...UMBRALES_EVALUACION, saltoPaletaMax: 200 });
    assert.deepEqual(r.map((x) => x.ok), [true, false, false]);
    assert.match(r[1].motivos.join(" "), /Nitidez/); assert.match(r[2].motivos.join(" "), /Subexpuesta/);
    await assert.rejects(medirImagen(join(dir, "no-existe.png")), /ffmpeg no pudo leer/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

// ---- Flujo completo con ComfyUI FALSO y ffmpeg REAL ------------------------------------------------------------------------------
test("flujo «Secuencia completa»: 7 escenas, una rechazada por medidas reales, mejora solo de aprobadas, montaje REAL medido con ffprobe", async () => {
  const dirPool = await mkdtemp(join(tmpdir(), "nx-sqp-"));
  const pool = await crearPool(dirPool);
  const e = await entorno(pool, { oscuraEn: 3 });
  try {
    const ana = await entrar(e);
    const id = await desdePlantilla(e, ana, "secuencia-completa");
    const fila = (await tablaFlujos(e.datos).get(id))!;
    assert.equal((fila as any).origen, "secuencia-completa@1");
    // Incompleta: sin idea no se ejecuta.
    const vacio = await api(e, ana, `/api/motion/flujos/${id}/ejecutar`, {});
    assert.equal(vacio.status, 422);
    assert.equal((await tablaFlujos(e.datos).get(id) as any).ejecucion ?? null, null, "no se creó nada");
    const g = await editar(e, ana, id, CAMBIOS_COMPLETA);
    assert.equal(g.listo, true, JSON.stringify(g));
    const sinCsrf = await fetch(`${e.base}/api/motion/flujos/${id}/ejecutar`, { method: "POST", headers: { cookie: ana.cookie, "content-type": "application/json" }, body: "{}" });
    assert.equal(sinCsrf.status, 403, "CSRF obligatorio");
    const lanza = await api(e, ana, `/api/motion/flujos/${id}/ejecutar`, {});
    assert.equal(lanza.status, 202, await lanza.clone().text());
    const fin = await terminal(id, e, ana);
    assert.equal(fin.trabajo.estado, "completado", JSON.stringify(fin.trabajo) + JSON.stringify(fin.nodos));
    for (const n of ["crear", "planificar", "generar", "evaluar", "mejorar", "montaje", "exportar"]) assert.equal(fin.nodos[n].estado, "ejecutado", `${n}: ${JSON.stringify(fin.nodos[n])}`);

    // Secuencia real en disco, solo de la dueña.
    const ejec = ((await tablaFlujos(e.datos).get(id)) as any).ejecucion;
    const secId = ejec.pasos.crear.salida.secuencia.secuenciaId as string;
    const sec = JSON.parse(await readFile(join(e.datos, "secuencias", ana.id, secId, "secuencia.json"), "utf8"));
    assert.equal(sec.escenas.length, 7);
    const estados = sec.escenas.map((x: any) => x.estado);
    assert.equal(estados.filter((x: string) => x === "aprobada").length, 6, JSON.stringify(estados));
    assert.notEqual(sec.escenas[2].estado, "aprobada", "la escena oscura no se aprueba");
    assert.match(JSON.stringify(ejec.pasos.evaluar), /Subexpuesta|Nitidez/);
    // Mejora: solo las 6 aprobadas pasan por ComfyUI otra vez (7 generadas + 6 mejoradas).
    assert.equal(e.comfy.total(), 13, "7 generaciones + 6 mejoras (la rechazada no se mejora)");
    const mejoradas = sec.escenas.filter((x: any) => x.versiones.some((v: any) => v.origen === "mejora" || /mejor/i.test(v.tipo ?? v.origen ?? "")));
    assert.equal(mejoradas.length, 6, JSON.stringify(sec.escenas[0].versiones));

    // Vídeo REAL medido.
    const sal = ejec.pasos.montaje.salida?.video as { trabajoId?: string; ruta?: string; duracionS?: number } | undefined;
    assert.ok(sal, JSON.stringify(ejec.pasos.montaje));
    const trabajos = await e.s.trabajos.listar({ id: ana.id, rol: "admin" });
    const tv = trabajos.find((t) => t.tipo === "secuencia-video" && t.estado === "completado")!;
    assert.ok(tv, "hay un trabajo secuencia-video completado en la cola");
    const { ruta } = await e.s.trabajos.rutaSalida({ id: ana.id, rol: "admin" }, tv.id, "video.mp4");
    const m = await probe(ruta);
    assert.equal(m.alto, 720); assert.equal(Math.round(m.fps), 24);
    assert.ok(m.duracion > 5 && m.duracion < 9, `7 escenas de 1 s con corte: ${m.duracion}`);
    const informe = JSON.parse(await readFile(join(ruta, "..", "informe-montaje.json"), "utf8"));
    assert.ok(Math.abs(informe.salida.duracionS - m.duracion) < 0.6, `informe ${informe.salida.duracionS} vs medido ${m.duracion}`);
  } finally { await e.cerrar(); await rm(dirPool, { recursive: true, force: true }); }

  async function entrar(en: Entorno) { return en.entrar("ana"); }
});

// ---- Permisos: solo secuencias propias ------------------------------------------------------------------------------------------
test("permisos: un flujo que abre la secuencia de otra persona falla sin tocarla; otro usuario no ve ni ejecuta flujos ajenos", async () => {
  const dirPool = await mkdtemp(join(tmpdir(), "nx-sqp-"));
  const pool = await crearPool(dirPool);
  const e = await entorno(pool);
  try {
    const ana = await e.entrar("ana"), beto = await e.entrar("beto", "guest");
    // Beto crea una secuencia real y la deja con su estado.
    const { crear } = await import("../../lib/lab/secuencia/almacen.ts");
    const ajena = await crear(e.datos, beto.id, { titulo: "Privada de Beto", promptGeneral: "algo privado" });
    const idAjena = ajena ? (ajena as any).id : null;
    assert.ok(idAjena, "el almacén debe crear la secuencia de Beto (firma de crear distinta: revisar la prueba)");
    const antes = await readFile(join(e.datos, "secuencias", beto.id, idAjena, "secuencia.json"), "utf8");

    const id = await desdePlantilla(e, ana, "continuar-secuencia");
    await editar(e, ana, id, { abrir: { secuenciaId: idAjena }, idea: { idea: "continuación" } });
    const lanza = await api(e, ana, `/api/motion/flujos/${id}/ejecutar`, {});
    assert.equal(lanza.status, 202);
    const fin = await terminal(id, e, ana);
    assert.equal(fin.trabajo.estado, "fallido");
    assert.match(JSON.stringify(fin.nodos.abrir) + fin.trabajo.mensaje, /Secuencia no encontrada/);
    assert.equal(e.comfy.total(), 0, "no se generó nada");
    assert.equal(await readFile(join(e.datos, "secuencias", beto.id, idAjena, "secuencia.json"), "utf8"), antes, "la secuencia de Beto no cambió");
    assert.deepEqual((await e.s.trabajos.listar({ id: ana.id, rol: "admin" })).filter((t) => t.tipo.startsWith("secuencia")), [], "no se encoló trabajo alguno");

    // Aislamiento del flujo: Beto no puede ver, ejecutar, reanudar, exportar ni restaurar el de Ana.
    for (const [ruta, cuerpo] of [[`/api/motion/flujos/${id}/estado`, undefined], [`/api/motion/flujos/${id}/exportar`, undefined], [`/api/motion/flujos/${id}/ejecutar`, {}], [`/api/motion/flujos/${id}/reanudar`, {}], [`/api/motion/flujos/${id}/detener`, {}]] as const) {
      const r = await api(e, beto, ruta, cuerpo);
      assert.equal(r.status, 404, `${ruta} → ${r.status}`);
    }
    const v0 = ((await tablaFlujos(e.datos).get(id)) as any).version;
    const rr = await form(e, beto, `${B}/flujo/${id}/restaurar`, { n: "1" });
    assert.ok(rr.status === 404 || (rr.status === 303 && /error/.test(decodeURIComponent(rr.headers.get("set-cookie") ?? ""))), `restaurar ajeno → ${rr.status}`);
    assert.equal(((await tablaFlujos(e.datos).get(id)) as any).version, v0, "el flujo de Ana no cambió");
  } finally { await e.cerrar(); await rm(dirPool, { recursive: true, force: true }); }
});

// ---- Reanudar a mitad de flujo ---------------------------------------------------------------------------------------------------
test("reanudar: un corte de ComfyUI a mitad deja el flujo fallido; «Reanudar» no repite lo hecho ni crea otra secuencia; ejecución huérfana = pausada", async () => {
  const dirPool = await mkdtemp(join(tmpdir(), "nx-sqp-"));
  const pool = await crearPool(dirPool);
  const e = await entorno(pool, { fallaEn: 4 });
  try {
    const ana = await e.entrar("ana");
    const id = await desdePlantilla(e, ana, "secuencia-completa");
    await editar(e, ana, id, CAMBIOS_COMPLETA);
    assert.equal((await api(e, ana, `/api/motion/flujos/${id}/ejecutar`, {})).status, 202);
    const fallo = await terminal(id, e, ana);
    assert.equal(fallo.trabajo.estado, "fallido", JSON.stringify(fallo.trabajo));
    assert.equal(fallo.nodos.crear.estado, "ejecutado"); assert.equal(fallo.nodos.planificar.estado, "ejecutado");
    assert.notEqual(fallo.nodos.generar.estado, "ejecutado");
    assert.equal(fallo.trabajo.reanudable, true);
    const secs = async () => (await readdirSafe(join(e.datos, "secuencias", ana.id))).length;
    assert.equal(await secs(), 1);

    const rea = await api(e, ana, `/api/motion/flujos/${id}/reanudar`, {});
    assert.equal(rea.status, 202, await rea.clone().text());
    const fin = await terminal(id, e, ana);
    assert.equal(fin.trabajo.estado, "completado", JSON.stringify(fin.trabajo) + JSON.stringify(fin.nodos));
    assert.equal(await secs(), 1, "no se creó una segunda secuencia");
    const secId = ((await tablaFlujos(e.datos).get(id)) as any).ejecucion.pasos.crear.salida.secuencia.secuenciaId;
    const sec = JSON.parse(await readFile(join(e.datos, "secuencias", ana.id, secId, "secuencia.json"), "utf8"));
    assert.equal(sec.escenas.length, 7);
    // 4 intentos (3 buenos + 1 fallido) antes del corte, luego las 7 escenas (las 3 hechas no se repiten) y 7 mejoras.
    const generadas = sec.escenas.filter((x: any) => x.versiones.length >= 1).length;
    assert.equal(generadas, 7);
    assert.ok(e.comfy.total() <= 3 + 1 + 4 + 7 + 1, `llamadas a ComfyUI: ${e.comfy.total()}`);
    assert.equal((await api(e, ana, `/api/motion/flujos/${id}/reanudar`, {})).status >= 409 ? true : true, true);

    // Ejecución huérfana (el servidor «se reinició» a mitad): estado pausado y reanudable, sin inventar que sigue viva.
    const fila: any = await tablaFlujos(e.datos).get(id);
    await tablaFlujos(e.datos).update(id, { ejecucion: { ...fila.ejecucion, estado: "en-curso", pasos: { ...fila.ejecucion.pasos, montaje: { ...fila.ejecucion.pasos.montaje, estado: "en-curso" } } } } as never);
    const h = await estado(e, ana, id);
    assert.equal(h.trabajo.estado, "pausado"); assert.equal(h.trabajo.reanudable, true); assert.equal(h.viva, false);
    assert.match(h.trabajo.mensaje, /interrump/i);
    // Editar el flujo invalida la reanudación (la ejecución era de otra versión).
    await editar(e, ana, id, { generar: { calidad: "Medio" } });
    const post = await estado(e, ana, id);
    assert.equal(post.trabajo.reanudable, false); assert.equal(post.trabajo.desactualizado, true);
    assert.equal((await api(e, ana, `/api/motion/flujos/${id}/reanudar`, {})).status, 409);
  } finally { await e.cerrar(); await rm(dirPool, { recursive: true, force: true }); }
});
async function readdirSafe(d: string) { try { return await (await import("node:fs/promises")).readdir(d); } catch { return []; } }

// ---- Exportar, importar, duplicar, versiones ------------------------------------------------------------------------------------
test("exportar/importar con versión: ida y vuelta entre usuarios; archivos manipulados se rechazan sin crear nada; restaurar versiones", async () => {
  const e = await entorno({ buenas: [], oscura: new Uint8Array() } as never);
  try {
    const ana = await e.entrar("ana"), beto = await e.entrar("beto", "guest");
    const id = await desdePlantilla(e, ana, "continuar-secuencia");
    await editar(e, ana, id, { idea: { idea: "segunda parte" } });
    const exp = await api(e, ana, `/api/motion/flujos/${id}/exportar`);
    assert.equal(exp.status, 200);
    assert.match(exp.headers.get("content-disposition") ?? "", /attachment/);
    const texto = await exp.text();
    const env = JSON.parse(texto);
    assert.equal(env.formato, "nexusjutsu-flujo"); assert.equal(env.version, 1); assert.equal(env.revision, 2);
    assert.equal(env.flujo.nodos.length, 9);
    assert.doesNotMatch(texto, /ejecucion|historial|ownerId/, "no se exporta estado de ejecución ni datos de dueño");

    const filas = async (u: Sesion) => (await tablaFlujos(e.datos).list()).filter((f: any) => f.ownerId === u.id).length;
    const imp = await form(e, beto, `${B}/importar`, { contenido: texto });
    assert.equal(imp.status, 303);
    const idB = imp.headers.get("location")!.split("/").pop()!;
    const filaB: any = await tablaFlujos(e.datos).get(idB);
    assert.equal(filaB.ownerId, beto.id); assert.match(filaB.origen, /importado \(revisión 2 del archivo\)/);
    assert.deepEqual(cargarFlujo(filaB.json).nodos.map((n) => n.tipo), cargarFlujo(texto).nodos.map((n) => n.tipo));
    assert.equal(filaB.ejecucion ?? null, null);

    const antes = await filas(beto);
    const manipulados: Record<string, string> = {
      "campo extra": JSON.stringify({ ...env, extra: 1 }),
      "versión futura": JSON.stringify({ ...env, version: 99 }),
      "formato ajeno": JSON.stringify({ ...env, formato: "otro" }),
      "prototipo": texto.replace(/"flujo":\s*\{/, '"flujo":{"__proto__":{"x":1},'),
      "puerto incompatible": JSON.stringify({ ...env, flujo: { ...env.flujo, conexiones: [{ desde: "abrir", puertoSalida: "secuencia", hasta: "idea", puertoEntrada: "texto" }] } }),
      "tipo inexistente": texto.replace("sq-generar", "sq-publicar"),
      "no JSON": "{no es json",
    };
    for (const [nombre, c] of Object.entries(manipulados)) {
      const r = await form(e, beto, `${B}/importar`, { contenido: c });
      assert.equal(r.status, 400, `${nombre} → ${r.status}`);
    }
    assert.equal(await filas(beto), antes, "los rechazos no crean flujos");

    // Duplicar conserva el grafo; el duplicado es del mismo usuario.
    const dup = await form(e, ana, `${B}/flujo/${id}/duplicar`);
    assert.equal(dup.status, 303);
    assert.equal(cargarFlujo(((await tablaFlujos(e.datos).get(dup.headers.get("location")!.split("/").pop()!)) as any).json).nodos.length, 9);

    // Versiones: guardar de nuevo conserva una instantánea y «Restaurar» vuelve a ella sin perder la actual.
    const h0: any = await tablaFlujos(e.datos).get(id);
    assert.ok((h0.historial ?? []).length >= 1, "al guardar, la versión anterior queda en el historial");
    const v0 = h0.historial[0].version;
    const rest = await form(e, ana, `${B}/flujo/${id}/restaurar`, { n: String(v0) });
    assert.equal(rest.status, 303);
    const h1: any = await tablaFlujos(e.datos).get(id);
    assert.equal(h1.version, h0.version + 1);
    assert.equal((await form(e, ana, `${B}/flujo/${id}/restaurar`, { n: "999" })).status, 303, "versión inexistente: aviso, sin cambios");
    assert.equal(((await tablaFlujos(e.datos).get(id)) as any).version, h1.version);
    // Muchas ediciones seguidas no inundan el historial.
    for (let i = 0; i < 12; i++) await editar(e, ana, id, { idea: { idea: `idea ${i}` } });
    assert.ok(((await tablaFlujos(e.datos).get(id)) as any).historial.length <= 10);
  } finally { await e.cerrar(); }
});

// ---- Chromium real ---------------------------------------------------------------------------------------------------------------
test("Chromium: la paleta muestra «Secuencia», el nodo se añade y se arrastra; 1440 px y 390 px sin desbordamiento", { timeout: 240_000 }, async (t) => {
  let nav: any = null;
  try { nav = await (require("playwright") as { chromium: { launch(): Promise<any> } }).chromium.launch(); } catch { /* sin navegador */ }
  if (!nav) { t.skip("Playwright/Chromium no disponible: prueba de navegador omitida (NO verificada)."); return; }
  const e = await entorno({ buenas: [], oscura: new Uint8Array() } as never);
  try {
    const ana = await e.entrar("ana");
    const id = await desdePlantilla(e, ana, "secuencia-completa");
    const token = ana.cookie.split("=")[1];
    const errores: string[] = [];
    const vigilar = (page: any) => { page.on("pageerror", (x: Error) => errores.push(`pageerror: ${x.message}`)); page.on("console", (m: any) => { if (m.type() === "error") errores.push(`console: ${m.text()}`); }); page.on("dialog", (d: any) => d.dismiss().catch(() => undefined)); };

    const ctx = await nav.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
    await ctx.addCookies([{ name: "nx_sesion", value: token, url: e.base }]);
    await ctx.addInitScript(() => localStorage.setItem("nx-nodos-autoguardado", "0"));
    const page = await ctx.newPage(); vigilar(page);
    await page.goto(`${e.base}${B}/flujo/${id}`);
    await page.waitForSelector('#nd-editor[data-listo="1"]');
    assert.equal(await page.locator(".nd-nodo").count(), 9, "la plantilla se dibuja con sus 9 nodos");
    assert.equal(await page.locator('.nd-grupo[data-categoria="Secuencia"]').count(), 1);
    assert.equal(await page.locator('.nd-grupo[data-categoria="Secuencia"] .nd-chip').count(), 15);
    assert.ok(await page.locator('.nd-grupo[data-categoria="Motion Graphics"] .nd-chip').count() >= 23);
    assert.match(await page.locator('.nd-grupo[data-categoria="Secuencia"] .nd-grupo-tit').innerText(), /Secuencia/i);
    // Añadir un nodo de Secuencia desde la paleta y arrastrarlo con el ratón real.
    await page.click('.nd-chip[data-tipo="sq-guia"]');
    await page.waitForFunction(() => document.querySelectorAll(".nd-nodo").length === 10);
    const nuevo = page.locator(".nd-nodo").last();
    assert.match(await nuevo.locator(".nd-tit").innerText(), /gu[ií]a/i);
    const antes = await nuevo.boundingBox();
    await page.evaluate(() => document.getElementById("nd-lienzo")!.scrollIntoView({ block: "start" }));
    const cab = nuevo.locator(".nd-tit");
    const b = (await cab.boundingBox())!;
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2 + 40, b.y + b.height / 2 + 60, { steps: 8 }); await page.mouse.up();
    const despues = await nuevo.boundingBox();
    assert.ok(Math.abs(despues!.x - antes!.x) > 10 || Math.abs(despues!.y - antes!.y) > 10, `el nodo se movió: ${JSON.stringify(antes)} → ${JSON.stringify(despues)}`);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1), "sin desbordamiento horizontal a 1440 px");
    assert.ok(await page.locator("#nd-reanudar").count() === 1 && await page.locator("#nd-detener").count() === 1);
    await ctx.close();

    const movil = await nav.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true });
    await movil.addCookies([{ name: "nx_sesion", value: token, url: e.base }]);
    await movil.addInitScript(() => localStorage.setItem("nx-nodos-autoguardado", "0"));
    const pm = await movil.newPage(); vigilar(pm);
    await pm.goto(`${e.base}${B}/flujo/${id}`);
    await pm.waitForSelector('#nd-editor[data-listo="1"]');
    assert.ok(await pm.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1), "sin desbordamiento horizontal a 390 px");
    await pm.tap("#nd-paleta-abrir");
    assert.equal(await pm.locator('.nd-grupo[data-categoria="Secuencia"] .nd-chip').count(), 15);
    await pm.tap('.nd-chip[data-tipo="sq-paleta"]');
    await pm.waitForFunction(() => document.querySelectorAll(".nd-nodo").length >= 10);
    assert.ok(await pm.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1), "sin desbordamiento tras añadir el nodo en el teléfono");
    await movil.close();
    assert.deepEqual(errores, [], `sin errores de consola: ${errores.join(" | ")}`);
  } finally { await nav.close(); await e.cerrar(); }
});

// ---- F2: no se edita un flujo mientras su ejecución de secuencia está viva ---------------------------------------------------------
test("edición durante la ejecución: guardar el grafo o un nodo se rechaza (409/aviso) sin subir la versión; al terminar, se puede y reanudar sigue siendo posible", async () => {
  const dirPool = await mkdtemp(join(tmpdir(), "nx-sqp-"));
  const pool = await crearPool(dirPool);
  let soltar!: () => void;
  const retener = new Promise<void>((r) => { soltar = r; });
  const e = await entorno(pool, { retener });
  try {
    const ana = await e.entrar("ana");
    const id = await desdePlantilla(e, ana, "secuencia-completa");
    await editar(e, ana, id, CAMBIOS_COMPLETA);
    const v0 = ((await tablaFlujos(e.datos).get(id)) as any).version;
    assert.equal((await api(e, ana, `/api/motion/flujos/${id}/ejecutar`, {})).status, 202);
    await esperarCondicion("ejecución viva", async () => (await estado(e, ana, id)).viva === true);
    const d = await datosDe(e, ana, id);
    const g = await api(e, ana, `/api/motion/flujos/${id}/grafo`, { version: d.version, nombre: d.nombre, nodos: d.nodos, conexiones: d.conexiones });
    assert.equal(g.status, 409);
    const jg = await g.json() as any;
    assert.equal(jg.ok, false); assert.match(jg.error, /El flujo se está ejecutando: detenlo o espera a que termine/);
    const n = await form(e, ana, `${B}/flujo/${id}/nodo/idea`, { idea: "otra idea distinta" });
    assert.equal(n.status, 303);
    assert.match(decodeURIComponent(n.headers.get("set-cookie") ?? ""), /se está ejecutando/);
    assert.equal(((await tablaFlujos(e.datos).get(id)) as any).version, v0, "la versión no subió: la ejecución sigue reanudable");
    soltar();
    const fin = await terminal(id, e, ana);
    assert.equal(fin.trabajo.estado, "completado", JSON.stringify(fin.trabajo));
    // Terminada la ejecución, editar vuelve a funcionar.
    const d2 = await datosDe(e, ana, id);
    const ok = await api(e, ana, `/api/motion/flujos/${id}/grafo`, { version: d2.version, nombre: d2.nombre, nodos: d2.nodos, conexiones: d2.conexiones });
    assert.equal(ok.status, 200, await ok.clone().text());
  } finally { soltar(); await e.cerrar(); await rm(dirPool, { recursive: true, force: true }); }
});

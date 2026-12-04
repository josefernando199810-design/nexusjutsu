// Pruebas HTTP REALES (servidor, disco, ffmpeg) del AVISO de anatomía: cuando no hay mapeo anatómico compatible se conserva el modo de
// máscaras y flujo, pero la pantalla, etapas.json y el resultado del trabajo informan de sus limitaciones (texto en español).
// SIMULADO: no hay ComfyUI ni detectores; no se ejecuta ningún modelo, solo se comprueba lo que se muestra, guarda y escribe.
import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ejecutarEtapasGenjutsu, planEtapasGenjutsu } from "../../lib/lab/app/ejecutores/genjutsu-etapas.ts";
import type { TrabajoFila } from "../../lib/lab/app/nucleo/trabajos.ts";
import type { Server } from "node:http";
import { crearEjecutores } from "../../lib/lab/app/ejecutores/index.ts";
import { crearAplicacion } from "../../lib/lab/app/servidor.ts";
import { crearServicios, type Servicios } from "../../lib/lab/app/servicios.ts";

const sinRed = (async () => { throw new Error("sin red"); }) as typeof fetch;
const sh = (cmd: string, args: string[]) => new Promise<Buffer>((ok, mal) => execFile(cmd, args, { encoding: "buffer", maxBuffer: 64 * 1024 * 1024 }, (e, o, er) => (e ? mal(new Error(String(er))) : ok(o as Buffer))));

async function arrancar(datos: string) {
  const s: Servicios = await crearServicios({ datos, ejecutores: crearEjecutores, motor: { fetch: sinRed, cacheMs: 0 } });
  await s.arrancar();
  const srv: Server = await crearAplicacion(s, { registro: () => {} }).escuchar(0);
  const base = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
  const ir = (ruta: string, init: RequestInit = {}) => fetch(base + ruta, { redirect: "manual", ...init });
  async function sesion(cookie: string) {
    const html = await (await ir("/", { headers: { cookie } })).text();
    const csrf = /name="nx-csrf" content="([^"]+)"/.exec(html)![1];
    const post = (ruta: string, campos: Record<string, string>, conCsrf = true) => {
      const f = new URLSearchParams(conCsrf ? { _csrf: csrf } : {});
      for (const [k, v] of Object.entries(campos)) f.append(k, v);
      return ir(ruta, { method: "POST", headers: { cookie, "content-type": "application/x-www-form-urlencoded" }, body: f.toString() });
    };
    const get = (ruta: string) => ir(ruta, { headers: { cookie } });
    const subir = async (bytes: Uint8Array, nombre: string) => {
      const r = await ir("/api/subidas", { method: "POST", headers: { cookie, "x-csrf": csrf, "x-nombre": encodeURIComponent(nombre), "content-type": "application/octet-stream" }, body: Buffer.from(bytes) });
      assert.equal(r.status, 201, await r.clone().text());
      return (await r.json()) as { id: string };
    };
    return { post, get, subir };
  }
  const r = await ir("/bienvenida", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "nombre=admin&contrasena=contrasena-larga" });
  const admin = await sesion(r.headers.get("set-cookie")!.split(";")[0]);
  await s.sesiones.crearUsuario({ nombre: "ana", rol: "guest", contrasena: "contrasena-larga" });
  const { token } = await s.sesiones.entrar("ana", "contrasena-larga");
  const ana = await sesion(`nx_sesion=${encodeURIComponent(token)}`);
  return { s, admin, ana, base, cerrar: async () => { srv.close(); await s.trabajos.detener(); } };
}
const idDe = (r: Response) => /f=([\w-]+)/.exec(r.headers.get("location") ?? "")![1];
/** Anatomías cuyo aviso está VISIBLE (sin atributo hidden) en la pantalla. */
const visibles = (html: string) => [...html.matchAll(/<div class="nx-aviso-anat" role="note" data-anat="(\w+)">/g)].map((m) => m[1]);

test("REAL: el aviso del modo flujo se muestra en la pantalla al elegir/guardar la anatomía y dice qué no se controla", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nx-anav-"));
  const datos = join(dir, "datos");
  const e = await arrancar(datos);
  try {
    const { ana } = e;
    const clip = join(dir, "o.mp4");
    await sh("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc=s=320x240:r=10:d=4", "-c:v", "libx264", "-pix_fmt", "yuv420p", clip]);
    const png = join(dir, "r.png");
    await sh("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "color=c=red:s=64x64:d=1", "-frames:v", "1", png]);
    const v = (await ana.subir(new Uint8Array(await readFile(clip)), "o.mp4")).id;
    const ref = (await ana.subir(new Uint8Array(await readFile(png)), "pajaro.png")).id;
    const f = idDe(await ana.post("/genjutsu-control/nuevo", { modo: "intercambio-movimiento", v, nombre: "Aves" }));
    await ana.post(`/genjutsu-control/${f}/identidad`, { t: "1", x: "5", y: "10", w: "40", h: "70" });
    await ana.post(`/genjutsu-control/${f}/confirmar`, {});
    const ruta = `/genjutsu-control/intercambio-movimiento?f=${f}`;
    const panel = { ref_id1: ref, int_id1: "0.6", p_ritmo: "1", test_ini: "0", test_dur: "2" };
    const pagina = async () => (await ana.get(ruta)).text();

    // Humanoide y cuadrúpedo (con esqueleto): ningún aviso visible. Los avisos de las otras anatomías existen, ocultos, para el selector.
    let pag = await pagina();
    assert.deepEqual(visibles(pag), []);
    assert.equal((pag.match(/class="nx-aviso-anat"/g) ?? []).length, 3, "uno por anatomía sin esqueleto, ocultos hasta elegirla");
    await ana.post(`/genjutsu-control/${f}/panel`, { ...panel, anat_id1: "cuadrupedo" });
    assert.deepEqual(visibles(await pagina()), []);

    // Ave sin correspondencia de huesos: modo flujo conservado + aviso claro en español.
    await ana.post(`/genjutsu-control/${f}/panel`, { ...panel, anat_id1: "ave" });
    pag = await pagina();
    assert.deepEqual(visibles(pag), ["ave"]);
    for (const texto of [/Modo máscaras y movimiento \(flujo\): limitaciones/, /No hay un mapeo anatómico compatible para un ave/, /Qué NO se controla/, /Las articulaciones/, /Las alas: abrirlas, plegarlas o batirlas/, /La pose fina/, /Calidad esperada:/, /Menor fidelidad de movimiento/, /Nunca se aplica un esqueleto humano a un animal/, /Control que no se usa:<\/strong> pose/, /Otros ajustes de menor calidad:<\/strong> ninguno/]) assert.match(pag, texto);

    // Con una correspondencia válida (brazos -> alas) el modo flujo ya no aplica: el aviso deja de estar visible.
    const alas = { map_id1_ala_hombro_izq: "hombro_izq", map_id1_ala_codo_izq: "codo_izq", map_id1_ala_muneca_izq: "muneca_izq", sp_id1: "fijo" };
    await ana.post(`/genjutsu-control/${f}/panel`, { ...panel, anat_id1: "ave", ...alas });
    assert.deepEqual(visibles(await pagina()), [], "con mapeo explícito no se usa el modo flujo");

    // Serpentiforme sin tabla y «otro»: su propio aviso (qué no se controla cambia según la anatomía).
    await ana.post(`/genjutsu-control/${f}/panel`, { ...panel, anat_id1: "serpentiforme" });
    pag = await pagina();
    assert.deepEqual(visibles(pag), ["serpentiforme"]);
    assert.match(pag, /La curvatura exacta del cuerpo/);
    await ana.post(`/genjutsu-control/${f}/panel`, { ...panel, anat_id1: "otro" });
    pag = await pagina();
    assert.deepEqual(visibles(pag), ["otro"]);
    assert.match(pag, /Partes concretas \(extremidades, apéndices, alas…\)/);
    assert.match(pag, /no hay editor de correspondencias|Para este tipo de personaje no hay editor/);

    // El script muestra el aviso de la anatomía elegida sin recargar (sin JS en línea: CSP).
    const js = await (await fetch(e.base + "/estatico/genjutsu.js")).text();
    assert.match(js, /nx-aviso-anat/);
    // Otro usuario no ve el aviso de un flujo ajeno.
    assert.equal((await e.admin.get(ruta)).status, 404);
  } finally { await e.cerrar(); }
});

test("REAL: el plan (etapas.json) y el resultado (aviso-anatomia.json) informan del modo flujo; humano/cuadrúpedo no llevan aviso", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nx-anav-"));
  const peticion = (anatomias: Record<string, string>) => ({ tool: "intercambio-movimiento", videoId: "vid1", duration: 6, assignments: Object.keys(anatomias).map((k) => ({ identityId: k, referenceId: `ref-${k}` })), anatomias });
  const trabajo = (p: unknown): TrabajoFila => ({ id: "job1", ownerId: "u1", tipo: "genjutsu", titulo: "t", parametros: { entrada: "vid1", peticion: p }, estado: "ejecutando", progreso: 0, etapa: null, mensaje: null, salidas: [], intentos: 1, queuedAt: "", iniciadoEn: null, terminadoEn: null, elementoId: null });
  const medios = { duracion: 6, fps: 24, audio: true };
  const leer = async (d: string, n: string) => JSON.parse(await readFile(join(d, n), "utf8")) as Record<string, any>;
  const d1 = join(dir, "a"), d2 = join(dir, "b");
  await mkdir(d1, { recursive: true }); await mkdir(d2, { recursive: true });
  try {
    await planEtapasGenjutsu(d1, trabajo(peticion({ id1: "humanoide", id2: "cuadrupedo" })), "intercambio_movimiento", medios);
    const sin = await leer(d1, "etapas.json");
    assert.equal(sin.avisosAnatomia, undefined);
    assert.ok(!(await readdir(d1)).includes("aviso-anatomia.json"));
    assert.ok(sin.plan.every((e: any) => e.avisos === undefined));

    await planEtapasGenjutsu(d2, trabajo(peticion({ id1: "humanoide", id2: "ave", id3: "serpentiforme", id4: "otro" })), "intercambio_movimiento", medios);
    const j = await leer(d2, "etapas.json");
    assert.equal(j.estado, "planificado");
    assert.deepEqual(j.transferencias.map((x: any) => `${x.origenId}:${x.modo}`), ["id1:exacta", "id2:flujo", "id3:flujo", "id4:flujo"]);
    assert.deepEqual(j.avisosAnatomia.map((a: any) => a.origenId), ["id2", "id3", "id4"], "solo los destinos sin esqueleto");
    for (const a of j.avisosAnatomia) {
      assert.equal(a.modo, "flujo");
      assert.ok(a.noSeControla.length >= 3 && a.seControla.length >= 2);
      assert.match(a.calidadEsperada, /Menor fidelidad/);
      assert.deepEqual(a.controlesNoUsados, ["pose"]); assert.deepEqual(a.otrosAjustesDeCalidad, []);
      assert.match(a.texto, /Qué NO se controla:/);
    }
    // Las etapas afectadas lo llevan en su ficha (informativo: no cambia los hashes de parámetros).
    const afectadas = j.plan.filter((e: any) => e.avisos).map((e: any) => e.stageId);
    assert.deepEqual(afectadas, ["extraccion_pose", "mascaras", "movimiento"]);
    assert.match(j.plan.find((e: any) => e.stageId === "movimiento").avisos[0], /No se controlan articulaciones, alas ni pose fina/);
    // Sin esqueleto humano para animales: ninguna transferencia de ave/serpentiforme/otro es exacta ni adaptada.
    assert.ok(j.transferencias.filter((x: any) => x.origenId !== "id1").every((x: any) => x.modo === "flujo"));
    // Resultado del trabajo: archivo de aviso legible.
    const av = await leer(d2, "aviso-anatomia.json");
    assert.equal(av.estado, "modo flujo en uso");
    assert.match(av.aviso, /máscaras y movimiento \(flujo\)/);
    assert.equal(av.destinos.length, 3);
    // El ejecutor de etapas lista el aviso entre las salidas del trabajo (aunque las etapas se bloqueen o fallen, p. ej. sin ffmpeg/GPU).
    const ej = await ejecutarEtapasGenjutsu(d2, trabajo(peticion({ id1: "humanoide", id2: "ave", id3: "serpentiforme", id4: "otro" })), "intercambio_movimiento", medios, { video: join(dir, "no-existe.mp4") });
    assert.ok(ej.salidas.some((x) => x.nombre === "aviso-anatomia.json" && x.mime === "application/json"));
    assert.equal(Object.keys(j.claves).length, j.plan.length);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

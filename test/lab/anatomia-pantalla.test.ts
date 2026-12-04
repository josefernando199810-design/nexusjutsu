// Pruebas HTTP REALES (servidor, disco, ffmpeg) del selector de anatomía y del editor de correspondencias de GENJUTSU.
// SIMULADO: no hay ComfyUI ni detectores; solo se comprueba lo que la pantalla guarda, valida y envía en la petición.
import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
  return { s, admin, ana, cerrar: async () => { srv.close(); await s.trabajos.detener(); } };
}
const idDe = (r: Response) => /f=([\w-]+)/.exec(r.headers.get("location") ?? "")![1];
const flujos = async (datos: string) => JSON.parse(await readFile(join(datos, "tablas", "genjutsu-flujos.json"), "utf8")) as Array<Record<string, any>>;

test("REAL: anatomía por identidad + editor de correspondencias validado en el servidor, dueño y CSRF", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nx-anat-"));
  const datos = join(dir, "datos");
  const e = await arrancar(datos);
  try {
    const { ana, admin } = e;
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

    // Humanoide por defecto: sin editor de correspondencias.
    let pag = await (await ana.get(ruta)).text();
    assert.ok(!pag.includes("Correspondencia de huesos"));
    // Ave: se guarda sin tabla (método sin esqueleto) y aparece el editor con las 22 filas.
    await ana.post(`/genjutsu-control/${f}/panel`, { ...panel, anat_id1: "ave" });
    assert.equal((await flujos(datos))[0].anatomias.id1, "ave");
    pag = await (await ana.get(ruta)).text();
    assert.match(pag, /Correspondencia de huesos \(persona → ave\)/);
    assert.match(pag, /pendiente de modelo/);
    assert.equal((pag.match(/<select name="map_id1_/g) ?? []).length, 22);
    assert.match(pag, /<option value="ave" selected>/);
    // Mapeo explícito válido (brazos -> alas): se guarda y viaja en la petición del trabajo.
    const alas = { map_id1_ala_hombro_izq: "hombro_izq", map_id1_ala_codo_izq: "codo_izq", map_id1_ala_muneca_izq: "muneca_izq", sp_id1: "fijo" };
    assert.equal((await ana.post(`/genjutsu-control/${f}/panel`, { ...panel, anat_id1: "ave", ...alas })).status, 303);
    let fila = (await flujos(datos))[0];
    assert.equal(fila.mapeos.id1.pares.length, 3); assert.equal(fila.mapeos.id1.sinPareja, "fijo");
    pag = await (await ana.get(ruta)).text();
    assert.match(pag, /<option value="codo_izq" selected>/);
    // Mapeos inválidos: el servidor los rechaza y NO cambia lo guardado.
    const antes = JSON.stringify((await flujos(datos))[0].mapeos);
    for (const malo of ([
      { map_id1_pico: "nariz" },                                  // punto suelto, sin hueso completo
      { ...alas, map_id1_ala_codo_der: "codo_izq" },               // un punto de la persona usado dos veces
      { ...alas, map_id1_pico: "ala_codo_izq" },                   // origen que no es de la persona
      { ...alas, sp_id1: "inventar" },
    ] as Array<Record<string, string>>)) {
      // Los errores vuelven a la pantalla (303 con aviso), igual que el resto de la pantalla; lo guardado no cambia.
      assert.equal((await ana.post(`/genjutsu-control/${f}/panel`, { ...panel, anat_id1: "ave", ...malo })).status, 303);
      assert.equal(JSON.stringify((await flujos(datos))[0].mapeos), antes);
    }
    // Serpentiforme: N variable validado.
    await ana.post(`/genjutsu-control/${f}/panel`, { ...panel, anat_id1: "serpentiforme", n_id1: "2" });
    assert.equal((await flujos(datos))[0].anatomias.id1, "ave", "N fuera de rango: no se guarda");
    assert.equal((await ana.post(`/genjutsu-control/${f}/panel`, { ...panel, anat_id1: "serpentiforme", n_id1: "9", map_id1_col_0: "nariz", map_id1_col_1: "hombro_izq" })).status, 303);
    fila = (await flujos(datos))[0];
    assert.equal(fila.anatomias.id1, "serpentiforme"); assert.equal(fila.mapeos.id1.n, 9);
    pag = await (await ana.get(ruta)).text();
    assert.equal((pag.match(/<select name="map_id1_/g) ?? []).length, 9);
    // «Otro»: sin tabla, método máscaras + flujo; el mapeo anterior se descarta.
    await ana.post(`/genjutsu-control/${f}/panel`, { ...panel, anat_id1: "otro" });
    fila = (await flujos(datos))[0];
    assert.equal(fila.anatomias.id1, "otro"); assert.deepEqual(fila.mapeos, {});
    pag = await (await ana.get(ruta)).text();
    assert.match(pag, /no usa esqueleto/); assert.ok(!pag.includes("Correspondencia de huesos"));
    // Vuelve a ave con mapeo y comprueba la petición del trabajo (clip de prueba).
    await ana.post(`/genjutsu-control/${f}/panel`, { ...panel, anat_id1: "ave", ...alas });
    await ana.post(`/genjutsu-control/${f}/consentimiento`, { identidad: "id1", referencia: ref, acepto: "1" });
    await ana.post(`/genjutsu-control/${f}/probar`, {});
    const trabajos = await e.s.almacenes.trabajos.list();
    assert.equal(trabajos.length, 1);
    const pet = (trabajos[0].parametros as any).peticion;
    assert.deepEqual(pet.anatomias, { id1: "ave" });
    assert.equal(pet.mapeos.id1.destino.id, "ave22"); assert.equal(pet.mapeos.id1.origen.id, "coco17"); assert.equal(pet.mapeos.id1.pares.length, 3);

    // Dueño: otro usuario (y la administración) no ve ni cambia anatomías ni mapeos ajenos.
    const antes2 = JSON.stringify((await flujos(datos))[0]);
    for (const quien of [admin]) {
      assert.equal((await quien.get(ruta)).status, 404);
      const r = await quien.post(`/genjutsu-control/${f}/panel`, { ...panel, anat_id1: "humanoide" });
      assert.equal(r.status, 303);
    }
    assert.equal(JSON.stringify((await flujos(datos))[0]), antes2, "un tercero no cambia nada");
    // CSRF: sin token no se acepta ningún cambio.
    const sin = await ana.post(`/genjutsu-control/${f}/panel`, { ...panel, anat_id1: "humanoide" }, false);
    assert.equal(sin.status, 303, "sin token CSRF se vuelve a la pantalla con un aviso");
    assert.equal(JSON.stringify((await flujos(datos))[0]), antes2);
  } finally { await e.cerrar(); }
});

// Pantalla «Carpetas vigiladas»: servidor HTTP real en 127.0.0.1:0, almacén JSON y carpetas reales en disco temporal.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Server } from "node:http";
import { crearAplicacion } from "../../lib/lab/app/servidor.ts";
import { crearServicios, type Servicios } from "../../lib/lab/app/servicios.ts";
import { esperarCondicion } from "./ayudantes/esperar.ts";

type Sesion = { cookie: string; csrf: string };
const TIPO = "prueba-carpeta";
async function entorno() {
  const raiz = await realpath(await mkdtemp(join(tmpdir(), "nx-carpetas-web-")));
  const s: Servicios = await crearServicios({
    datos: join(raiz, "datos"), recursos: false, arbitro: false, vigilarUbicaciones: false,
    ejecutores: () => ({ [TIPO]: { disponible: async () => null, validar: (p) => p, ejecutar: async () => [] } }),
    carpetasVigiladas: { sondeoMs: 20, antiReboteMs: 60, comprobacionesEstable: 2 },
  });
  await s.arrancar();
  const server: Server = await crearAplicacion(s, { registro: () => {} }).escuchar(0);
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  return { raiz, s, base, async cerrar() { server.close(); await s.trabajos.detener(); await rm(raiz, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); } };
}
async function entrar(s: Servicios, nombre: string, rol: "admin" | "guest"): Promise<Sesion> {
  await s.sesiones.crearUsuario({ nombre, rol, contrasena: "contrasena-larga-1" });
  const { token } = await s.sesiones.entrar(nombre, "contrasena-larga-1");
  return { cookie: `nx_sesion=${token}`, csrf: (await s.sesiones.deToken(token))!.csrf };
}
const pedir = (base: string, u: Sesion | null, ruta: string, cuerpo?: Record<string, string | string[]>, opciones: { sinCsrf?: boolean } = {}) => {
  const f = new URLSearchParams();
  if (cuerpo) { if (u && !opciones.sinCsrf) f.set("_csrf", u.csrf); for (const [k, v] of Object.entries(cuerpo)) for (const x of Array.isArray(v) ? v : [v]) f.append(k, x); }
  return fetch(base + ruta, { method: cuerpo ? "POST" : "GET", redirect: "manual", headers: { ...(u ? { cookie: u.cookie } : {}), ...(cuerpo ? { "content-type": "application/x-www-form-urlencoded" } : {}) }, body: cuerpo ? f : undefined });
};
const B = "/carpetas-vigiladas";
const campos = (carpeta: string, extra: Record<string, string | string[]> = {}) => ({ nombre: "Mi regla", carpeta, extension: [".txt"], destino: "trabajo", tipoTrabajo: TIPO, parametros: "", maxMb: "5", maxPorMinuto: "10", activa: "1", ...extra });

test("pantalla: crear, ver estado y eventos, pausar, reanudar y eliminar sin tocar archivos", async () => {
  const e = await entorno();
  try {
    const ana = await entrar(e.s, "ana", "admin");
    const dir = join(e.raiz, "entrada"); await mkdir(dir);
    await writeFile(join(dir, "nota.txt"), "hola");
    const indice = await (await pedir(e.base, ana, B)).text();
    assert.match(indice, /Aún no tienes reglas/);
    assert.match(indice, /name="_csrf"/);
    assert.match(indice, /Windows: la vigilancia de discos de red/);
    const creada = await pedir(e.base, ana, `${B}/nueva`, campos(dir));
    assert.equal(creada.status, 303);
    const url = creada.headers.get("location")!;
    assert.match(url, /\/carpetas-vigiladas\/r-/);
    const id = url.split("/").pop()!;
    await esperarCondicion("evento «Encolado» en la pantalla", async () => /Encolado/.test(await (await pedir(e.base, ana, url)).text()));
    const detalle = await (await pedir(e.base, ana, url)).text();
    assert.match(detalle, /Vigilando/);
    assert.match(detalle, /nota\.txt/);
    assert.match(await (await pedir(e.base, ana, B)).text(), /Mi regla/);
    assert.equal((await pedir(e.base, ana, `${url}/pausar`, {})).status, 303);
    await esperarCondicion("pausada", async () => /Pausada/.test(await (await pedir(e.base, ana, url)).text()));
    assert.equal((await e.s.carpetas.obtener({ id: "ana" }, id)).activa, false);
    await pedir(e.base, ana, `${url}/reanudar`, {});
    assert.equal((await e.s.carpetas.obtener({ id: "ana" }, id)).activa, true);
    const editada = await pedir(e.base, ana, `${url}/editar`, campos(dir, { nombre: "Renombrada", maxPorMinuto: "3" }));
    assert.equal(editada.status, 303);
    assert.equal((await e.s.carpetas.obtener({ id: "ana" }, id)).maxPorMinuto, 3);
    assert.equal((await pedir(e.base, ana, `${url}/eliminar`, {})).status, 303);
    assert.equal((await e.s.carpetas.reglas.list()).length, 0);
    assert.equal(await readFile(join(dir, "nota.txt"), "utf8"), "hola", "eliminar la regla no borra el archivo");
    assert.equal((await pedir(e.base, ana, url)).status, 404);
    // Datos incorrectos: se avisa y no se crea nada.
    const mala = await pedir(e.base, ana, `${B}/nueva`, campos(dir, { parametros: "{roto" }));
    assert.equal(mala.status, 303);
    assert.equal((await e.s.carpetas.reglas.list()).length, 0);
    assert.equal((await pedir(e.base, null, B)).status, 303, "sin sesión no entra");
  } finally { await e.cerrar(); }
});

test("pantalla: otro usuario recibe 404 y no cambia nada; CSRF obligatorio; invitado fuera de lo permitido", async () => {
  const e = await entorno();
  try {
    const ana = await entrar(e.s, "ana", "admin");
    const beto = await entrar(e.s, "beto", "guest");
    const dir = join(e.raiz, "entrada"); await mkdir(dir);
    const url = (await pedir(e.base, ana, `${B}/nueva`, campos(dir))).headers.get("location")!;
    const id = url.split("/").pop()!;
    assert.equal((await pedir(e.base, beto, url)).status, 404);
    assert.equal((await pedir(e.base, ana, `${B}/${id}`)).status, 200);
    assert.doesNotMatch(await (await pedir(e.base, beto, B)).text(), /Mi regla/);
    for (const accion of ["pausar", "eliminar"]) await pedir(e.base, beto, `${url}/${accion}`, {});
    await pedir(e.base, beto, `${url}/editar`, campos(dir, { nombre: "Robada" }));
    const intacta = await e.s.carpetas.obtener({ id: "ana" }, id);
    assert.equal(intacta.activa, true);
    assert.equal(intacta.nombre, "Mi regla");
    // Sin token CSRF no se hace nada.
    const sin = await pedir(e.base, ana, `${url}/eliminar`, {}, { sinCsrf: true });
    assert.equal(sin.status, 303);
    assert.equal((await e.s.carpetas.reglas.list()).length, 1);
    // Invitado: fuera de lo permitido no se crea; en su área sí.
    await pedir(e.base, beto, `${B}/nueva`, campos(dir));
    assert.equal((await e.s.carpetas.listar({ id: "beto" })).length, 0);
    const area = await e.s.carpetas.asegurarArea({ id: "beto" });
    await pedir(e.base, beto, `${B}/nueva`, campos(area));
    assert.equal((await e.s.carpetas.listar({ id: "beto" })).length, 1);
    // Las carpetas permitidas las define solo la administración.
    assert.equal((await pedir(e.base, beto, `${B}/raices`, { rutas: dir })).status, 303, "un POST no permitido responde con aviso (patrón de la app) y no cambia nada");
    assert.deepEqual(await e.s.carpetas.raicesInvitados(), []);
    assert.equal((await pedir(e.base, ana, `${B}/raices`, { rutas: dir })).status, 303);
    assert.deepEqual(await e.s.carpetas.raicesInvitados(), [dir]);
    assert.match(await (await pedir(e.base, ana, B)).text(), /Guardar carpetas permitidas/);
    assert.doesNotMatch(await (await pedir(e.base, beto, B)).text(), /Guardar carpetas permitidas/);
    await pedir(e.base, beto, `${B}/nueva`, campos(dir, { nombre: "Ahora sí" }));
    assert.equal((await e.s.carpetas.listar({ id: "beto" })).length, 2);
  } finally { await e.cerrar(); }
});

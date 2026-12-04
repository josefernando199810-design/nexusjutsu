// Baja de usuario y Motion Graphics: no quedan flujos ni biblioteca de motion del usuario eliminado; los de otros siguen.
// REAL: servidor HTTP en 127.0.0.1:0 y archivos en disco temporal. Sin ffmpeg ni GPU.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crearAplicacion } from "../../lib/lab/app/servidor.ts";
import { crearServicios, type Servicios } from "../../lib/lab/app/servicios.ts";
import { tablaFlujos } from "../../lib/lab/app/ejecutores/motion-flujo.ts";
import { limpiarMotionDeUsuario } from "../../lib/lab/app/ejecutores/motion-limpieza.ts";

type Sesion = { cookie: string; csrf: string; id: string };
async function entorno() {
  const dir = await mkdtemp(join(tmpdir(), "nx-baja-motion-"));
  const s: Servicios = await crearServicios({ datos: dir, ejecutores: () => ({}) });
  await s.arrancar();
  const server = await crearAplicacion(s, { registro: () => {} }).escuchar(0);
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  return { dir, s, base, async cerrar() { server.close(); await s.trabajos.detener(); await rm(dir, { recursive: true, force: true }); } };
}
async function entrar(s: Servicios, nombre: string, rol: "admin" | "guest"): Promise<Sesion> {
  const u = await s.sesiones.crearUsuario({ nombre, rol, contrasena: "contrasena-larga-1" });
  const { token } = await s.sesiones.entrar(nombre, "contrasena-larga-1");
  return { cookie: `nx_sesion=${token}`, csrf: (await s.sesiones.deToken(token))!.csrf, id: u.id };
}
const post = (base: string, u: Sesion, ruta: string, cuerpo: Record<string, string>) =>
  fetch(base + ruta, { method: "POST", redirect: "manual", headers: { cookie: u.cookie, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ _csrf: u.csrf, ...cuerpo }) });
const B = "/motion-graphics/automatizacion";
const guardar = async (base: string, u: Sesion, nombre: string) => /\/flujo\/([\w-]+)/.exec((await post(base, u, `${B}/guardar`, { descripcion: "Un cuento de noche sobre un zorro", herramienta: "historias", nombre })).headers.get("location") ?? "")![1];
const existe = (r: string) => stat(r).then(() => true, () => false);

for (const privados of ["borrar", "reasignar"] as const) {
  test(`baja con privados=${privados}: se van los flujos y la biblioteca de motion del usuario; los de otros siguen`, async () => {
    const e = await entorno();
    try {
      const admin = await entrar(e.s, "ana", "admin");
      const beto = await entrar(e.s, "beto", "guest");
      const carla = await entrar(e.s, "carla", "guest");
      const idsBeto = [await guardar(e.base, beto, "Flujo de beto 1"), await guardar(e.base, beto, "Flujo de beto 2")];
      const idCarla = await guardar(e.base, carla, "Flujo de carla");
      const idAdmin = await guardar(e.base, admin, "Flujo de ana");
      for (const u of [beto, carla]) { const d = join(e.dir, "motion-biblioteca", u.id); await mkdir(d, { recursive: true }); await writeFile(join(d, "marcas.json"), "{}"); }
      assert.equal((await tablaFlujos(e.dir).list()).length, 4);

      const r = await post(e.base, admin, `/usuarios/${beto.id}/eliminar`, { privados });
      assert.equal(r.status, 303);
      assert.equal(await e.s.sesiones.obtener(beto.id), null, "la cuenta se eliminó");

      const resto = await tablaFlujos(e.dir).list();
      assert.deepEqual(resto.map((f) => f.id).sort(), [idCarla, idAdmin].sort(), "solo quedan los flujos de los demás");
      assert.ok(!resto.some((f) => f.ownerId === beto.id));
      for (const id of idsBeto) assert.equal(await tablaFlujos(e.dir).get(id), null);
      assert.equal(await existe(join(e.dir, "motion-biblioteca", beto.id)), false, "sin biblioteca de beto");
      assert.equal(await existe(join(e.dir, "motion-biblioteca", carla.id, "marcas.json")), true, "la biblioteca de carla sigue");
      // Ni un resto del identificador en los archivos de datos (tablas y carpetas de motion).
      for (const f of await readdir(join(e.dir, "tablas"))) if (f.endsWith(".json") && f.startsWith("flujos")) assert.ok(!(await readFile(join(e.dir, "tablas", f), "utf8")).includes(beto.id), `resto en ${f}`);
      // El flujo de otro sigue siendo accesible para su dueña.
      const g = await fetch(`${e.base}${B}/flujo/${idCarla}`, { headers: { cookie: carla.cookie } });
      assert.equal(g.status, 200);
      assert.match(await g.text(), /Flujo de carla/);
    } finally { await e.cerrar(); }
  });
}

test("limpiarMotionDeUsuario: idempotente, sin datos no falla y rechaza identificadores peligrosos", async () => {
  const e = await entorno();
  try {
    assert.deepEqual(await limpiarMotionDeUsuario(e.dir, "u-inexistente"), { flujos: 0 });
    assert.deepEqual(await limpiarMotionDeUsuario(e.dir, "u-inexistente"), { flujos: 0 });
    await assert.rejects(limpiarMotionDeUsuario(e.dir, "../tablas"), /no válido/);
    await assert.rejects(limpiarMotionDeUsuario(e.dir, ""), /no válido/);
  } finally { await e.cerrar(); }
});

test("baja directa con Servicios.eliminarUsuario (sin pasar por la pantalla) también limpia motion", async () => {
  const e = await entorno();
  try {
    const admin = await entrar(e.s, "ana", "admin");
    const beto = await entrar(e.s, "beto", "guest");
    await guardar(e.base, beto, "Flujo de beto");
    const d = join(e.dir, "motion-biblioteca", beto.id); await mkdir(d, { recursive: true }); await writeFile(join(d, "marcas.json"), "{}");
    const adminUsuario = (await e.s.sesiones.obtener(admin.id))!;
    const inf = await e.s.eliminarUsuario(adminUsuario as never, beto.id, "borrar");
    assert.equal(inf.flujosMotion, 1);
    assert.equal((await tablaFlujos(e.dir).list()).length, 0);
    assert.equal(await existe(d), false);
  } finally { await e.cerrar(); }
});

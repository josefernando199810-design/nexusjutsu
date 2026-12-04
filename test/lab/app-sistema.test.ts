// Pruebas de las pantallas Inicio, Configuración, Usuarios y Recursos (servicios reales sobre carpeta temporal y servidor HTTP real
// en 127.0.0.1; el motor usa dobles que fallan -> SIMULADO: no hay ComfyUI/GPU/ffmpeg).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Server } from "node:http";
import { crearAplicacion } from "../../lib/lab/app/servidor.ts";
import { crearServicios } from "../../lib/lab/app/servicios.ts";

async function entorno() {
  const dir = await mkdtemp(join(tmpdir(), "nx-sis-"));
  const abrir = async () => {
    const s = await crearServicios({
      datos: dir,
      motor: { fetch: (async () => { throw new Error("sin red"); }) as never, exec: (async () => { throw new Error("sin binarios"); }) as never },
    });
    await s.arrancar();
    const srv: Server = await crearAplicacion(s, { registro: () => {} }).escuchar(0);
    const base = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
    return { s, srv, base, cerrar: async () => { srv.close(); await s.trabajos.detener(); } };
  };
  return { dir, abrir, limpiar: () => rm(dir, { recursive: true, force: true }) };
}
type Ent = Awaited<ReturnType<Awaited<ReturnType<typeof entorno>>["abrir"]>>;

async function sesion(e: Ent, nombre: string, contrasena: string) {
  const r = await fetch(`${e.base}/entrar`, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ nombre, contrasena }) });
  const ck = r.headers.getSetCookie().map((x) => x.split(";")[0]).find((x) => x.startsWith("nx_sesion="))!;
  const get = async (ruta: string) => fetch(`${e.base}${ruta}`, { redirect: "manual", headers: { cookie: ck } });
  const html = async (ruta: string) => (await get(ruta)).text();
  const csrf = async () => /name="nx-csrf" content="([^"]+)"/.exec(await html("/"))![1];
  const post = async (ruta: string, campos: Record<string, string>, conCsrf = true) =>
    fetch(`${e.base}${ruta}`, { method: "POST", redirect: "manual", headers: { cookie: ck, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ ...(conCsrf ? { _csrf: await csrf() } : {}), ...campos }) });
  return { get, html, post, ck };
}

test("SIMULADO: pantallas, permisos, usuarios, ajustes y persistencia", async () => {
  const t = await entorno();
  let e = await t.abrir();
  try {
    await e.s.sesiones.crearPrimerAdmin("admin", "contrasena-larga-1");
    await e.s.sesiones.crearUsuario({ nombre: "invitada", rol: "guest", contrasena: "contrasena-larga-2" });
    const a = await sesion(e, "admin", "contrasena-larga-1");
    const g = await sesion(e, "invitada", "contrasena-larga-2");

    // Inicio honesto: sin ComfyUI/GPU se dice pendiente.
    const ini = await a.html("/");
    assert.match(ini, /Estado del motor/);
    assert.match(ini, /No disponible/);
    assert.match(ini, /Pendiente de validación/);
    assert.match(ini, /href="\/cola"/);

    // Recursos y configuración
    const rec = await a.html("/recursos");
    assert.match(rec, /RAM del equipo/);
    assert.match(rec, /significa que ese tipo de trabajo necesita ComfyUI/);
    assert.match(await g.html("/configuracion"), /Solo la administración puede cambiar/);
    assert.equal((await g.post("/configuracion", { comfyUrl: "http://127.0.0.1:1", llmUrl: "http://127.0.0.1:2", perfil: "economico" })).status, 303);
    assert.equal((await e.s.ajustes()).perfil, "automatico", "el invitado no cambia ajustes");

    // CSRF ausente → rechazado
    const sinCsrf = await a.post("/configuracion", { comfyUrl: "http://127.0.0.1:9", llmUrl: "http://127.0.0.1:2", perfil: "economico" }, false);
    assert.equal(sinCsrf.status, 303);
    assert.equal((await e.s.ajustes()).comfyUrl, "http://127.0.0.1:8188");

    // URL no local → error; válida → guarda
    await a.post("/configuracion", { comfyUrl: "http://evil.example:80", llmUrl: "http://127.0.0.1:8080", perfil: "equilibrado" });
    assert.equal((await e.s.ajustes()).perfil, "automatico");
    await a.post("/configuracion", { comfyUrl: "http://127.0.0.1:9999", llmUrl: "http://127.0.0.1:8080", llmModelo: "m1", perfil: "equilibrado", carpetaModelos: "relativa" });
    assert.equal((await e.s.ajustes()).perfil, "automatico", "carpeta relativa rechazada");
    await a.post("/configuracion", { comfyUrl: "http://127.0.0.1:9999", llmUrl: "http://127.0.0.1:8080", llmModelo: "m1", perfil: "equilibrado", carpetaModelos: "" });
    assert.equal((await e.s.ajustes()).perfil, "equilibrado");
    assert.equal((await a.post("/configuracion/comprobar", {})).status, 303);
    assert.equal((await g.post("/configuracion/comprobar", {})).status, 303);

    // Usuarios: invitado → 404 en GET y POST
    assert.equal((await g.get("/usuarios")).status, 404);
    assert.equal((await g.post("/usuarios/crear", { nombre: "intruso", rol: "admin", contrasena: "contrasena-larga-3" })).status, 404);
    assert.equal(await e.s.sesiones.obtener("intruso"), null);
    assert.equal((await g.post("/usuarios/admin/eliminar", { privados: "borrar" })).status, 404);
    assert.ok(await e.s.sesiones.obtener("admin"));

    // Crear con datos hostiles / válidos
    await a.post("/usuarios/crear", { nombre: "<script>", rol: "guest", contrasena: "contrasena-larga-3" });
    assert.equal((await e.s.sesiones.listar()).length, 2);
    await a.post("/usuarios/crear", { nombre: "luis", rol: "guest", contrasena: "contrasena-larga-3" });
    assert.ok(await e.s.sesiones.obtener("luis"));
    assert.match(await a.html("/usuarios"), /Auditoría general/);

    // Desactivar / activar
    await a.post("/usuarios/luis/activo", { activo: "0" });
    assert.equal((await e.s.sesiones.obtener("luis"))!.activo, false);
    await a.post("/usuarios/luis/activo", { activo: "1" });
    assert.equal((await e.s.sesiones.obtener("luis"))!.activo, true);
    await a.post("/usuarios/admin/activo", { activo: "0" });
    assert.equal((await e.s.sesiones.obtener("admin"))!.activo, true);

    // Eliminar: privados obligatorio; reasignar
    const el = await e.s.compartir.crear({ id: "luis", role: "guest" }, { tipo: "generacion", nombre: "obra de luis" });
    await a.post("/usuarios/luis/eliminar", {});
    assert.ok(await e.s.sesiones.obtener("luis"), "sin opción no se elimina");
    await a.post("/usuarios/luis/eliminar", { privados: "reasignar" });
    assert.equal(await e.s.sesiones.obtener("luis"), null);
    const mios = await e.s.compartir.buscar({ id: "admin", role: "admin" }, { filtro: "mios" });
    assert.ok(mios.some((x) => x.id === el.id), "lo privado se reasignó al admin");
    await a.post("/usuarios/admin/eliminar", { privados: "borrar" });
    assert.ok(await e.s.sesiones.obtener("admin"), "no se elimina a sí mismo");

    // Migración con informe
    const mig = await a.post("/usuarios/migrar", {});
    assert.equal(mig.status, 200);
    assert.match(await mig.text(), /Informe de migración/);

    // Restablecer contraseña de la invitada → su sesión se cierra
    await a.post("/usuarios/invitada/contrasena", { nueva: "otra-contrasena-99" });
    assert.equal((await g.get("/")).status, 303);
    await e.s.sesiones.entrar("invitada", "otra-contrasena-99");

    // Transferencias: aceptar real
    const ofr = await e.s.compartir.crear({ id: "admin", role: "admin" }, { tipo: "generacion", nombre: "regalo" });
    await e.s.compartir.proponerTransferencia({ id: "admin", role: "admin" }, ofr.id, "invitada");
    const g2 = await sesion(e, "invitada", "otra-contrasena-99");
    assert.match(await g2.html("/"), /regalo/);
    await g2.post(`/transferencias/${ofr.id}/aceptar`, {});
    assert.equal((await e.s.compartir.transferenciasPendientes({ id: "invitada", role: "guest" })).length, 0);
    assert.equal((await g2.post("/transferencias/inexistente/aceptar", {})).status, 303);

    // Cambio de la propia contraseña: exige la actual
    await g2.post("/configuracion/contrasena", { actual: "mala", nueva: "nueva-contrasena-1", repetir: "nueva-contrasena-1" });
    await assert.rejects(() => e.s.sesiones.entrar("invitada", "nueva-contrasena-1"));
    await g2.post("/configuracion/contrasena", { actual: "otra-contrasena-99", nueva: "nueva-contrasena-1", repetir: "nueva-contrasena-1" });
    await e.s.sesiones.entrar("invitada", "nueva-contrasena-1");

    // Persistencia tras reinicio
    await e.cerrar();
    e = await t.abrir();
    assert.equal((await e.s.ajustes()).perfil, "equilibrado");
    assert.deepEqual((await e.s.sesiones.listar()).map((u) => u.nombre), ["admin", "invitada"]);
    await e.s.sesiones.entrar("invitada", "nueva-contrasena-1");
  } finally {
    await e.cerrar();
    await t.limpiar();
  }
});

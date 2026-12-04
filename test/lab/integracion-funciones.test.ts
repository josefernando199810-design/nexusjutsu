// Integración de funciones conectadas en servicios.ts: buscador de recursos → gestor de descargas, menú (Buscar recursos / Carpetas
// vigiladas) y carpetas vigiladas → flujo (parámetro `entrada`). Servidor HTTP real en 127.0.0.1; proveedores y descargas SIMULADOS
// (fetch inyectado); ninguna llamada a internet.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { crearServicios, type Servicios } from "../../lib/lab/app/servicios.ts";
import { crearAplicacion } from "../../lib/lab/app/servidor.ts";
import { configurarDescargas, gestorDescargas } from "../../lib/lab/app/paginas/modelos.ts";
import { crearAlmacenArchivo } from "../../lib/lab/app/nucleo/almacen.ts";
import { TIPO_FLUJO, normalizarParametrosFlujo } from "../../lib/lab/app/ejecutores/motion-flujo.ts";
import type { Ejecutor } from "../../lib/lab/app/nucleo/trabajos.ts";
import { esperarCondicion } from "./ayudantes/esperar.ts";

const SHA = "d".repeat(64);
const HF = [{ id: "ejemplo/estilo-lora", tags: ["lora", "license:apache-2.0"], cardData: { base_model: "SDXL 1.0" }, siblings: [{ rfilename: "estilo.safetensors", lfs: { sha256: SHA, size: 2048 } }] }];
type U = { cookie: string; csrf: string };

async function arrancar() {
  const raiz = await realpath(await mkdtemp(join(tmpdir(), "nx-integ-")));
  const llamadasProveedor: string[] = [];
  const fetchProveedor = (async (url: string) => { llamadasProveedor.push(String(url)); return new Response(JSON.stringify(HF), { status: 200 }); }) as unknown as typeof fetch;
  const ejecutor: Ejecutor = { disponible: async () => null, validar: (p) => p, ejecutar: async () => [] };
  const s = await crearServicios({
    datos: join(raiz, "datos"), motor: { cacheMs: 0 }, recursos: false, arbitro: false, vigilarUbicaciones: false,
    ejecutores: () => ({ [TIPO_FLUJO]: ejecutor }), buscador: { fetch: fetchProveedor },
    carpetasVigiladas: { sondeoMs: 20, antiReboteMs: 60, comprobacionesEstable: 2 },
  });
  const destinoModelos = await realpath(await mkdtemp(join(tmpdir(), "nx-integ-ubi-")));
  const reg = await s.ubicaciones.registrar({ ruta: destinoModelos, tipo: "interna", etiqueta: "descargas", escribirMarcador: false });
  assert.ok(reg.ok);
  await s.modelosMultidisco.vigilante.tick();
  const getsGestor: string[] = [];
  configurarDescargas(s, { fetch: (async (u: string, i?: { method?: string }) => { getsGestor.push(`${i?.method ?? "GET"} ${u}`); 
    // El gestor solo consulta (HEAD) para mostrar el tamaño en la confirmación; cualquier GET se registra y falla.
    return (i?.method === "HEAD") ? new Response(null, { status: 200, headers: { "content-length": "2048", "accept-ranges": "bytes" } }) : new Response(null, { status: 500 }); }) as unknown as typeof fetch });
  await s.arrancar();
  const srv = await crearAplicacion(s, { registro: () => {} }).escuchar(0);
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  return { s, raiz, base, llamadasProveedor, getsGestor, async cerrar() { await gestorDescargas(s).detener(); await s.detener(); await new Promise<void>((r) => srv.close(() => r())); await rm(raiz, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); } };
}
async function sesion(s: Servicios, nombre: string, rol: "admin" | "guest"): Promise<U> {
  await s.sesiones.crearUsuario({ nombre, rol, contrasena: "contrasena-larga-1" });
  const { token } = await s.sesiones.entrar(nombre, "contrasena-larga-1");
  return { cookie: `nx_sesion=${encodeURIComponent(token)}`, csrf: (await s.sesiones.deToken(token))!.csrf };
}
const get = (base: string, u: U, ruta: string) => fetch(base + ruta, { headers: { cookie: u.cookie }, redirect: "manual" });
const post = (base: string, u: U, ruta: string, datos: Record<string, string> = {}) => {
  const f = new URLSearchParams({ _csrf: u.csrf });
  for (const [k, v] of Object.entries(datos)) f.append(k, v);
  return fetch(base + ruta, { method: "POST", headers: { cookie: u.cookie, "content-type": "application/x-www-form-urlencoded" }, body: f, redirect: "manual" });
};

test("buscador conectado: admin ve la pantalla (sin 503); solicitar y confirmar deja la descarga esperando consentimiento sin descargar", async () => {
  const t = await arrancar();
  try {
    const admin = await sesion(t.s, "admin", "admin");
    const pg = await get(t.base, admin, "/buscar-recursos");
    assert.equal(pg.status, 200);
    await post(t.base, admin, "/buscar-recursos/proveedor", { id: "huggingface", aviso: "1", activo: "1" });
    const res = await post(t.base, admin, "/buscar-recursos/buscar", { q: "estilo", proveedor: "huggingface" });
    assert.equal(res.status, 200);
    assert.match(await res.text(), /estilo-lora/);
    assert.equal(t.llamadasProveedor.length, 1);
    const sol = await post(t.base, admin, "/buscar-recursos/solicitar", { ref: "huggingface:ejemplo/estilo-lora", archivo: "0" });
    assert.equal(sol.status, 303);
    const destino = sol.headers.get("location")!;
    assert.equal((await gestorDescargas(t.s).listar()).length, 0, "solicitar solo prepara la confirmación");
    const ok = await post(t.base, admin, destino, { confirmar: "1" });
    assert.equal(ok.status, 303);
    const lista = await gestorDescargas(t.s).listar();
    assert.equal(lista.length, 1);
    assert.equal(lista[0].estado, "esperando-consentimiento");
    assert.equal(lista[0].nombre, "estilo.safetensors");
    assert.equal(lista[0].tipo, "lora");
    assert.deepEqual(t.getsGestor.filter((x) => x.startsWith("GET")), [], "no se hace ningún GET de descarga sin consentimiento");
    const api = await (await get(t.base, admin, "/api/modelos/descargas")).json() as { descargas: { estado: string }[] };
    assert.equal(api.descargas[0].estado, "esperando-consentimiento");
  } finally { await t.cerrar(); }
});

test("invitado: sin «Buscar recursos» en el menú y 404 en la pantalla; el admin lo ve; ambos ven «Carpetas vigiladas»", async () => {
  const t = await arrancar();
  try {
    const admin = await sesion(t.s, "admin", "admin");
    const inv = await sesion(t.s, "invitada", "guest");
    const hAdmin = await (await get(t.base, admin, "/cola")).text();
    const hInv = await (await get(t.base, inv, "/cola")).text();
    assert.match(hAdmin, /Buscar recursos/); assert.match(hAdmin, /Carpetas vigiladas/);
    assert.ok(!/Buscar recursos/.test(hInv)); assert.match(hInv, /Carpetas vigiladas/);
    assert.equal((await get(t.base, inv, "/buscar-recursos")).status, 404);
    assert.equal((await post(t.base, inv, "/buscar-recursos/buscar", { q: "x" })).status, 404);
  } finally { await t.cerrar(); }
});

test("carpeta vigilada con regla de flujo: el trabajo motion-flujo conserva `entrada` validada; rutas absolutas o `..` se rechazan", async () => {
  const t = await arrancar();
  try {
    const admin = await t.s.sesiones.crearUsuario({ nombre: "ana", rol: "admin", contrasena: "contrasena-larga-1" });
    await crearAlmacenArchivo(join(t.s.datos, "tablas"), "flujos-motion").insert({ id: "f-ana", ownerId: admin.id, nombre: "Flujo", json: "{}", actualizadoEn: "" });
    const dir = join(t.raiz, "entrada"); await mkdir(dir, { recursive: true });
    const f = new URLSearchParams({ nombre: "Regla", destino: "flujo", flujoId: "f-ana", carpeta: await realpath(dir), maxMb: "5", maxPorMinuto: "10", activa: "1" });
    f.append("extension", ".txt");
    await t.s.carpetas.crear(admin, f);
    await writeFile(join(dir, "guion.txt"), "hola");
    const job = await esperarCondicion("trabajo del flujo", async () => (await t.s.almacenes.trabajos.list()).find((x) => x.tipo === TIPO_FLUJO));
    const p = normalizarParametrosFlujo(job.parametros);
    assert.equal(p.flujoId, "f-ana");
    assert.equal(p.entrada?.origen, "carpeta-vigilada"); assert.equal(p.entrada?.nombre, "guion.txt"); assert.equal(p.entrada?.bytes, 4);
    assert.match(p.entrada?.archivoId ?? p.entrada?.subidaId ?? "", /^[\w-]+$/);
    // Sin entrada: comportamiento anterior.
    assert.deepEqual(normalizarParametrosFlujo({ flujoId: "abc" }), { flujoId: "abc" });
    const valida = p.entrada!;
    for (const malo of ["/etc/passwd", "../x", "a/../b", "C:\\x"]) assert.throws(() => normalizarParametrosFlujo({ flujoId: "abc", entrada: { ...valida, archivoId: malo } }), /entrada del flujo/, malo);
    assert.throws(() => normalizarParametrosFlujo({ flujoId: "abc", entrada: "x" }), /entrada del flujo/);
    assert.throws(() => normalizarParametrosFlujo({ flujoId: "abc", entrada: { ...valida, sha256: "zz" } }), /entrada del flujo/);
  } finally { await t.cerrar(); }
});

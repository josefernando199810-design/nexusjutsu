// Defectos D1 (verificar con tamaño cambiado conservaba un SHA-256 antiguo) y D2 (carpetas conocidas existentes sin registrar).
// REAL en disco (Linux, carpetas temporales). Sin verificar: Windows real (D:\\descargas_nexusjutsu) y unidades reales.
import test from "node:test";
import assert from "node:assert/strict";
import { appendFile, mkdir, mkdtemp, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crearServicios, type Servicios } from "../../lib/lab/app/servicios.ts";
import { crearAplicacion } from "../../lib/lab/app/servidor.ts";
import { fijarCarpetasConocidas, tablaRecursos } from "../../lib/lab/app/paginas/modelos.ts";
import { escribirSafetensors, type TensorDef } from "./modelos-ayuda.ts";

const esPosix = process.platform !== "win32";
const t = (nombre: string, shape: number[] = [16, 640]): TensorDef => ({ nombre, dtype: "F16", shape });
const LORA: TensorDef[] = [t("lora_unet_input_blocks_4_1_transformer_blocks_1_attn1_to_k.lora_down.weight"), t("lora_unet_input_blocks_4_1_transformer_blocks_1_attn1_to_k.lora_up.weight", [640, 16])];
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Arranque = Awaited<ReturnType<typeof arrancar>>;
async function arrancar(datos: string, extra: Parameters<typeof crearServicios>[0] extends infer O ? Partial<O> : never = {}) {
  const s = await crearServicios({ datos, motor: { cacheMs: 0 }, vigilarUbicaciones: false, ...extra });
  const app = crearAplicacion(s, { registro: () => {} });
  const srv = await app.escuchar(0);
  const base = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
  return { s, srv, base, cerrar: () => new Promise<void>((r) => srv.close(() => r())) };
}
type U = { cookie: string; csrf: string; id: string };
async function sesion(s: Servicios, nombre: string, rol: "admin" | "guest"): Promise<U> {
  await s.sesiones.crearUsuario({ nombre, rol, contrasena: "contrasena-larga-1" });
  const { token } = await s.sesiones.entrar(nombre, "contrasena-larga-1");
  const x = (await s.sesiones.deToken(token))!;
  return { cookie: `nx_sesion=${encodeURIComponent(token)}`, csrf: x.csrf, id: (x as unknown as { usuario?: { id: string } }).usuario?.id ?? nombre };
}
const get = (base: string, u: U, ruta: string) => fetch(base + ruta, { headers: { cookie: u.cookie }, redirect: "manual" });
const post = (base: string, u: U, ruta: string, datos: Record<string, string> = {}) => {
  const f = new URLSearchParams({ _csrf: u.csrf, ...datos });
  return fetch(base + ruta, { method: "POST", headers: { cookie: u.cookie, "content-type": "application/x-www-form-urlencoded" }, body: f, redirect: "manual" });
};
/** Texto del aviso (cookie flash) de una redirección. */
const flash = (r: Response): string => { const c = r.headers.get("set-cookie") ?? ""; const m = /nx_flash=([^;]*)/.exec(c); try { return m ? (JSON.parse(decodeURIComponent(m[1])) as { texto: string }).texto : ""; } catch { return ""; } };
async function esperarHash(base: string, u: U) {
  const fin = Date.now() + 8000;
  for (;;) {
    const e = (await (await get(base, u, "/api/modelos/estado")).json()) as { activo: boolean; pendientes: number };
    if (!e.activo && e.pendientes === 0) return;
    if (Date.now() > fin) throw new Error("el hash no terminó");
    await espera(30);
  }
}
async function hasta<T>(f: () => Promise<T | null | undefined | false>, ms = 8000): Promise<T> {
  const fin = Date.now() + ms;
  for (;;) { const v = await f(); if (v) return v; if (Date.now() > fin) throw new Error("tiempo agotado esperando"); await espera(20); }
}


const registro = (a: Arranque, admin: U, o: { ruta: string; etiqueta: string; tipo: string }) =>
  post(a.base, admin, "/modelos/ubicaciones/anadir", { ruta: o.ruta, etiqueta: o.etiqueta, tipo: o.tipo });

test("D1: «verificar» con el tamaño cambiado descarta el SHA-256 antiguo y lo recalcula (no queda «disponible» con un hash viejo)", async () => {
  if (!esPosix) return;
  const datos = await mkdtemp(join(tmpdir(), "nx-d1-datos-"));
  const base = await realpath(await mkdtemp(join(tmpdir(), "nx-d1-disco-")));
  const interno = join(base, "interno"); await mkdir(join(interno, "loras"), { recursive: true });
  const ruta = join(interno, "loras", "estilo.safetensors");
  await escribirSafetensors(ruta, LORA, { ss_base_model_version: "sdxl_base_v1-0" });
  const a = await arrancar(datos);
  try {
    const admin = await sesion(a.s, "admin", "admin");
    await registro(a, admin, { ruta: interno, etiqueta: "Interno", tipo: "interna" });
    await post(a.base, admin, "/modelos/escanear"); await esperarHash(a.base, admin);
    const antes = (await tablaRecursos(a.s).list())[0];
    assert.ok(antes.sha256Calculado);
    await appendFile(ruta, Buffer.alloc(64, 7)); // el archivo cambia de tamaño
    const resp = await post(a.base, admin, `/modelos/${antes.id}/verificar`);
    assert.match(flash(resp), /Pendiente de verificar/);
    // Justo tras verificar nunca queda un hash antiguo con el tamaño nuevo: o está a null o ya es el recalculado.
    await esperarHash(a.base, admin);
    const despues = (await tablaRecursos(a.s).get(antes.id))!;
    assert.notEqual(despues.sha256Calculado, antes.sha256Calculado, "el hash antiguo no se conserva");
    assert.ok(despues.sha256Calculado, "el hash se recalcula en segundo plano");
    assert.equal(despues.sizeBytes, antes.sizeBytes + 64);
    // Una segunda verificación no cambia nada y el modelo está disponible con el hash nuevo.
    assert.match(flash(await post(a.base, admin, `/modelos/${antes.id}/verificar`)), /Disponible/);
  } finally { await a.cerrar(); }
});

test("D2: /modelos/ubicaciones ofrece las carpetas conocidas existentes sin registrar y las registra en un clic (solo admin, con CSRF)", async () => {
  if (!esPosix) return;
  const datos = await mkdtemp(join(tmpdir(), "nx-d2-datos-"));
  const base = await realpath(await mkdtemp(join(tmpdir(), "nx-d2-disco-")));
  const lora = join(base, "lora"), descargas = join(base, "descargas_nexusjutsu"), enc = join(base, "text_encoders-no-existe");
  await mkdir(lora); await mkdir(descargas);
  // Plataforma «win32» inyectada: la carpeta de descargas se propone; las demás (ComfyUI, Forge, Pinokio) no existen.
  fijarCarpetasConocidas({ plataforma: "win32", carpetaLora: lora, carpetaDescargas: descargas, carpetaTextEncoders: enc, comfyui: join(base, "ComfyUI-no"), forgeNeo: join(base, "Forge-no"), pinokio: join(base, "pinokio-no") });
  const a = await arrancar(datos);
  try {
    const admin = await sesion(a.s, "admin", "admin");
    const inv = await sesion(a.s, "invitado", "guest");
    const html = await (await get(a.base, admin, "/modelos/ubicaciones")).text();
    assert.match(html, /Carpetas conocidas encontradas/);
    assert.ok(html.includes(lora) && html.includes(descargas), "muestra las que existen");
    assert.ok(!html.includes(enc), "no muestra las que no existen");
    // Invitado: 404; sin CSRF: rechazado y no se registra nada.
    assert.equal((await post(a.base, inv, "/modelos/ubicaciones/conocida", { id: "lora" })).status, 404);
    const sinCsrf = await fetch(a.base + "/modelos/ubicaciones/conocida", { method: "POST", headers: { cookie: admin.cookie, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ id: "lora" }), redirect: "manual" });
    assert.match(flash(sinCsrf), /sesión de seguridad caducó/);
    assert.equal((await a.s.ubicaciones.listar()).length, 0);
    // Id inventado o ruta arbitraria: error, nada registrado.
    assert.match(flash(await post(a.base, admin, "/modelos/ubicaciones/conocida", { id: "../../etc", ruta: "/etc" })), /no existe/);
    assert.match(flash(await post(a.base, admin, "/modelos/ubicaciones/conocida", { id: "text_encoders" })), /no existe/);
    assert.equal((await a.s.ubicaciones.listar()).length, 0);
    // Registro en un clic: misma lógica de alta (sin marcador), y ya no se ofrece.
    assert.match(flash(await post(a.base, admin, "/modelos/ubicaciones/conocida", { id: "lora" })), /registrada/);
    const ub = await a.s.ubicaciones.listar();
    assert.equal(ub.length, 1); assert.equal(ub[0].ruta, lora); assert.equal(ub[0].uuid, null);
    const html2 = await (await get(a.base, admin, "/modelos/ubicaciones")).text();
    assert.match(html2, /Carpetas conocidas encontradas/); assert.ok(html2.includes(descargas));
    assert.match(flash(await post(a.base, admin, "/modelos/ubicaciones/conocida", { id: "lora" })), /ya está registrada/);
    await post(a.base, admin, "/modelos/ubicaciones/conocida", { id: "descargas" });
    assert.equal((await a.s.ubicaciones.listar()).length, 2);
    assert.doesNotMatch(await (await get(a.base, admin, "/modelos/ubicaciones")).text(), /Carpetas conocidas encontradas/);
  } finally { fijarCarpetasConocidas(); await a.cerrar(); }
});

test("D2: en una plataforma que no es Windows no se propone la carpeta de descargas", async () => {
  if (!esPosix) return;
  const datos = await mkdtemp(join(tmpdir(), "nx-d2b-datos-"));
  const base = await realpath(await mkdtemp(join(tmpdir(), "nx-d2b-disco-")));
  const descargas = join(base, "descargas_nexusjutsu"); await mkdir(descargas);
  fijarCarpetasConocidas({ plataforma: "linux", carpetaDescargas: descargas, carpetaLora: join(base, "x"), carpetaTextEncoders: join(base, "y"), comfyui: join(base, "c"), forgeNeo: join(base, "f"), pinokio: join(base, "p") });
  const a = await arrancar(datos);
  try {
    const admin = await sesion(a.s, "admin", "admin");
    assert.doesNotMatch(await (await get(a.base, admin, "/modelos/ubicaciones")).text(), /Carpetas conocidas encontradas/);
  } finally { fijarCarpetasConocidas(); await a.cerrar(); }
});

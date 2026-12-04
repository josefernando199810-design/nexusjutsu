// Pantalla /buscar-recursos por HTTP real en 127.0.0.1 con `fetch` simulado hacia los proveedores (ninguna llamada a internet).
// Servicios reales (crearServicios) + el buscador conectado como `s.buscador` (así lo hará el coordinador en servicios.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crearServicios, type Servicios } from "../../lib/lab/app/servicios.ts";
import { crearAplicacion } from "../../lib/lab/app/servidor.ts";
import { crearBuscador, crearConfigMemoria, type Buscador, type PedidoDescarga } from "../../lib/lab/buscador/index.ts";

const SHA = "d".repeat(64);
const HF_OK = [{ id: "ejemplo/estilo-lora", tags: ["lora", "license:apache-2.0"], cardData: { base_model: "SDXL 1.0" }, siblings: [{ rfilename: "estilo.safetensors", lfs: { sha256: SHA, size: 2048 } }, { rfilename: "viejo.ckpt" }] }];
const CIVITAI = { items: [{ id: 77, name: "Checkpoint <b>Civitai</b>", type: "Checkpoint", modelVersions: [{ baseModel: "SDXL 1.0", files: [{ name: "c.safetensors", type: "Model", sizeKB: 10, hashes: { SHA256: SHA }, downloadUrl: "https://civitai.com/api/download/models/1" }] }] }] };
const HF_PICKLE = [{ id: "ejemplo/solo-pickle", tags: ["license:mit"], siblings: [{ rfilename: "modelo.ckpt" }] }];

const buscadorDe = (s: Servicios) => (s as unknown as { buscador: Buscador }).buscador;
type U = { cookie: string; csrf: string };
async function arrancar(respuesta: (url: string) => unknown) {
  const datos = await mkdtemp(join(tmpdir(), "nx-bus-http-"));
  const s = await crearServicios({ datos, motor: { cacheMs: 0 } });
  const pedidos: PedidoDescarga[] = [];
  const llamadas: string[] = [];
  const f = (async (url: string) => { llamadas.push(String(url)); return new Response(JSON.stringify(respuesta(String(url))), { status: 200 }); }) as unknown as typeof fetch;
  (s as unknown as { buscador: unknown }).buscador = crearBuscador({ fetch: f, config: crearConfigMemoria(), biblioteca: async () => [], solicitarDescarga: async (p) => { pedidos.push(p); } });
  const app = crearAplicacion(s, { registro: () => {} });
  const srv = await app.escuchar(0);
  const base = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
  return { s, base, pedidos, llamadas, cerrar: () => new Promise<void>((r) => srv.close(() => r())) };
}
async function sesion(s: Servicios, nombre: string, rol: "admin" | "guest"): Promise<U> {
  await s.sesiones.crearUsuario({ nombre, rol, contrasena: "contrasena-larga-1" });
  const { token } = await s.sesiones.entrar(nombre, "contrasena-larga-1");
  return { cookie: `nx_sesion=${encodeURIComponent(token)}`, csrf: (await s.sesiones.deToken(token))!.csrf };
}
const get = (base: string, u: U, ruta: string) => fetch(base + ruta, { headers: { cookie: u.cookie }, redirect: "manual" });
const post = (base: string, u: U, ruta: string, datos: Record<string, string> = {}, csrf: string | null = u.csrf) => {
  const f = new URLSearchParams(); if (csrf !== null) f.set("_csrf", csrf);
  for (const [k, v] of Object.entries(datos)) f.append(k, v);
  return fetch(base + ruta, { method: "POST", headers: { cookie: u.cookie, "content-type": "application/x-www-form-urlencoded" }, body: f, redirect: "manual" });
};
const activar = (base: string, u: U, id: string, extra: Record<string, string> = {}) => post(base, u, "/buscar-recursos/proveedor", { id, aviso: "1", activo: "1", ...extra });

test("invitado y sin sesión: 404 / redirección, también en POST", async () => {
  const t = await arrancar(() => HF_OK);
  try {
    await sesion(t.s, "admin", "admin");
    const inv = await sesion(t.s, "invitada", "guest");
    assert.equal((await get(t.base, inv, "/buscar-recursos")).status, 404);
    assert.equal((await get(t.base, inv, "/buscar-recursos/confirmar/abc")).status, 404);
    for (const r of ["/buscar-recursos/buscar", "/buscar-recursos/proveedor", "/buscar-recursos/solicitar", "/buscar-recursos/confirmar/abc"])
      assert.equal((await post(t.base, inv, r, { q: "x", id: "huggingface", aviso: "1", activo: "1" })).status, 404, r);
    const sinSesion = await fetch(t.base + "/buscar-recursos", { redirect: "manual" });
    assert.ok([301, 302, 303].includes(sinSesion.status)); assert.match(sinSesion.headers.get("location") ?? "", /^\/(entrar|bienvenida)/);
    assert.equal(t.llamadas.length, 0);
  } finally { await t.cerrar(); }
});

test("POST sin token CSRF no hace nada", async () => {
  const t = await arrancar(() => HF_OK);
  try {
    const admin = await sesion(t.s, "admin", "admin");
    const r = await post(t.base, admin, "/buscar-recursos/proveedor", { id: "huggingface", aviso: "1", activo: "1" }, null);
    assert.ok(r.status >= 300 && r.status < 500);
    assert.equal((await buscadorDe(t.s).listarProveedores()).find((p) => p.id === "huggingface")!.activo, false);
    const falso = await post(t.base, admin, "/buscar-recursos/buscar", { q: "estilo" }, "token-falso");
    assert.ok(falso.status >= 300 && falso.status < 500);
    assert.equal(t.llamadas.length, 0);
  } finally { await t.cerrar(); }
});

test("pantalla: todo apagado al inicio; buscar sin activar no contacta con nadie; activar exige el aviso", async () => {
  const t = await arrancar(() => HF_OK);
  try {
    const admin = await sesion(t.s, "admin", "admin");
    const pg = await (await get(t.base, admin, "/buscar-recursos")).text();
    assert.match(pg, /Buscar recursos/); assert.match(pg, /Esta búsqueda se envía a Hugging Face/); assert.match(pg, /Ningún proveedor está activado/);
    assert.match(pg, /no está validada/);
    const sinAviso = await post(t.base, admin, "/buscar-recursos/proveedor", { id: "huggingface", activo: "1" });
    assert.equal(sinAviso.status, 303);
    assert.equal((await buscadorDe(t.s).listarProveedores()).find((p) => p.id === "huggingface")!.activo, false);
    await post(t.base, admin, "/buscar-recursos/buscar", { q: "estilo" });
    assert.equal(t.llamadas.length, 0);
    assert.equal((await activar(t.base, admin, "huggingface")).status, 303);
    assert.equal((await buscadorDe(t.s).listarProveedores()).find((p) => p.id === "huggingface")!.activo, true);
  } finally { await t.cerrar(); }
});

test("flujo completo: buscar → solicitar → confirmar; sin confirmación explícita no se llama al gestor", async () => {
  const t = await arrancar((u) => (u.includes("huggingface") ? HF_OK : CIVITAI));
  try {
    const admin = await sesion(t.s, "admin", "admin");
    await activar(t.base, admin, "huggingface", { token: "hf_TOKEN_SECRETO" });
    const res = await post(t.base, admin, "/buscar-recursos/buscar", { q: "estilo", proveedor: "huggingface" });
    const html = await res.text();
    assert.equal(res.status, 200);
    assert.equal(t.llamadas.length, 1);
    assert.ok(!html.includes("hf_TOKEN_SECRETO"), "el token no se muestra nunca");
    assert.match(html, /Resultados \(1\)/); assert.match(html, /estilo-lora/); assert.match(html, /SDXL/); assert.match(html, /Permisiva/); assert.match(html, /pickle: no se descargará/);
    assert.match(html, /Solicitar descarga/);
    // «Solicitar» no descarga: lleva a la confirmación.
    const sol = await post(t.base, admin, "/buscar-recursos/solicitar", { ref: "huggingface:ejemplo/estilo-lora", archivo: "0" });
    assert.equal(sol.status, 303);
    const destino = sol.headers.get("location")!;
    assert.match(destino, /^\/buscar-recursos\/confirmar\/[0-9a-f]{24}$/);
    assert.equal(t.pedidos.length, 0);
    const conf = await (await get(t.base, admin, destino)).text();
    for (const x of ["Aún no se ha descargado nada", "huggingface.co/ejemplo/estilo-lora/resolve/main/estilo.safetensors", "Permisiva", "2.0 KB", SHA, "loras", "Modelo base: SDXL 1.0"]) assert.ok(conf.includes(x), x);
    assert.ok(!conf.includes('name="acepto"'), "licencia permisiva: sin casilla");
    // POST sin el botón «confirmar» (p. ej. reenvío manipulado): no pasa nada.
    await post(t.base, admin, destino, {});
    assert.equal(t.pedidos.length, 0);
    const ok = await post(t.base, admin, destino, { confirmar: "1" });
    assert.equal(ok.status, 303); assert.equal(ok.headers.get("location"), "/buscar-recursos");
    assert.equal(t.pedidos.length, 1);
    assert.deepEqual(t.pedidos[0], { url: "https://huggingface.co/ejemplo/estilo-lora/resolve/main/estilo.safetensors", sha256: SHA, nombre: "estilo.safetensors", tipo: "lora", destino: "loras",
      dependencias: ["Modelo base: SDXL 1.0"], licencia: "apache-2.0", origen: "Hugging Face: https://huggingface.co/ejemplo/estilo-lora" });
    await post(t.base, admin, destino, { confirmar: "1" });
    assert.equal(t.pedidos.length, 1, "una solicitud solo se usa una vez");
  } finally { await t.cerrar(); }
});

test("licencia desconocida sin casilla: rechazada; con casilla: se solicita. Salida HTML escapada", async () => {
  const t = await arrancar(() => CIVITAI);
  try {
    const admin = await sesion(t.s, "admin", "admin");
    await activar(t.base, admin, "civitai");
    const html = await (await post(t.base, admin, "/buscar-recursos/buscar", { q: "checkpoint", proveedor: "civitai" })).text();
    assert.ok(!html.includes("<b>Civitai</b>")); assert.ok(html.includes("&lt;b&gt;Civitai&lt;/b&gt;"));
    assert.match(html, /Desconocida/);
    const sol = await post(t.base, admin, "/buscar-recursos/solicitar", { ref: "civitai:77", archivo: "0" });
    const destino = sol.headers.get("location")!;
    const conf = await (await get(t.base, admin, destino)).text();
    assert.match(conf, /name="acepto"/); assert.match(conf, /debes confirmar que revisaste sus condiciones/);
    const sin = await post(t.base, admin, destino, { confirmar: "1" });
    assert.equal(sin.status, 303); assert.equal(sin.headers.get("location"), destino, "vuelve a la confirmación");
    assert.equal(t.pedidos.length, 0);
    const con = await post(t.base, admin, destino, { confirmar: "1", acepto: "1" });
    assert.equal(con.headers.get("location"), "/buscar-recursos");
    assert.equal(t.pedidos.length, 1);
    assert.equal(t.pedidos[0].url, "https://civitai.com/api/download/models/1"); assert.equal(t.pedidos[0].tipo, "checkpoint"); assert.equal(t.pedidos[0].sha256, SHA);
  } finally { await t.cerrar(); }
});

test("pickle: no hay botón de solicitud y forzar la petición se rechaza", async () => {
  const t = await arrancar(() => HF_PICKLE);
  try {
    const admin = await sesion(t.s, "admin", "admin");
    await activar(t.base, admin, "huggingface");
    const html = await (await post(t.base, admin, "/buscar-recursos/buscar", { q: "pickle", proveedor: "huggingface" })).text();
    assert.match(html, /pickle: no se descargará/); assert.ok(!html.includes("Solicitar descarga</button>"));
    const forzado = await post(t.base, admin, "/buscar-recursos/solicitar", { ref: "huggingface:ejemplo/solo-pickle", archivo: "0" });
    assert.equal(forzado.headers.get("location"), "/buscar-recursos");
    const inexistente = await post(t.base, admin, "/buscar-recursos/solicitar", { ref: "huggingface:inventado", archivo: "0" });
    assert.equal(inexistente.headers.get("location"), "/buscar-recursos");
    assert.equal(t.pedidos.length, 0);
  } finally { await t.cerrar(); }
});

test("consulta con ruta del equipo: se rechaza y no sale nada a internet", async () => {
  const t = await arrancar(() => HF_OK);
  try {
    const admin = await sesion(t.s, "admin", "admin");
    await activar(t.base, admin, "huggingface");
    const r = await post(t.base, admin, "/buscar-recursos/buscar", { q: "C:\\Users\\yo\\modelos", proveedor: "huggingface" });
    assert.equal(r.status, 303);
    assert.equal(t.llamadas.length, 0);
  } finally { await t.cerrar(); }
});

test("sin el buscador conectado la pantalla lo dice (503) en vez de fallar", async () => {
  const t = await arrancar(() => HF_OK);
  try {
    const admin = await sesion(t.s, "admin", "admin");
    delete (t.s as unknown as { buscador?: unknown }).buscador;
    const r = await get(t.base, admin, "/buscar-recursos");
    assert.equal(r.status, 503); assert.match(await r.text(), /no está conectado/);
  } finally { await t.cerrar(); }
});

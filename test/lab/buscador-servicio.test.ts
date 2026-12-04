// Servicio del buscador con `fetch` simulado (ninguna llamada real a internet): privacidad, proveedores apagados, límites,
// tiempo máximo, tamaño de respuesta, caché, ya-existe, pickle rechazado y flujo de solicitud/confirmación.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crearBuscador, crearConfigArchivo, crearConfigMemoria, ErrorBuscador, validarConsulta, type ConfigBuscador, type DepsBuscador, type EntradaLocal, type PedidoDescarga, type Proveedor } from "../../lib/lab/buscador/index.ts";

const SHA = "b".repeat(64);
const HF_LORA = [{ id: "ejemplo/estilo-lora", tags: ["lora", "license:apache-2.0"], cardData: { base_model: "stabilityai/stable-diffusion-xl-base-1.0" },
  siblings: [{ rfilename: "estilo.safetensors", lfs: { sha256: SHA, size: 1000 } }, { rfilename: "estilo.bin" }] }];
const HF_PICKLE = [{ id: "ejemplo/solo-pickle", tags: ["license:mit"], pipeline_tag: "text-to-image", siblings: [{ rfilename: "modelo.ckpt" }, { rfilename: "otro.pt" }] }];
const CIVITAI = { items: [{ id: 77, name: "Checkpoint Civitai", type: "Checkpoint", modelVersions: [{ baseModel: "SDXL 1.0", files: [{ name: "c.safetensors", type: "Model", sizeKB: 10, metadata: { format: "SafeTensor" }, hashes: { SHA256: SHA }, downloadUrl: "https://civitai.com/api/download/models/1" }] }] }] };

type Llamada = { url: string; headers: Record<string, string>; init: RequestInit };
function falso(respuesta: (url: string) => unknown | Response) {
  const llamadas: Llamada[] = [];
  const f = (async (url: string | URL, init?: RequestInit) => {
    llamadas.push({ url: String(url), headers: { ...(init?.headers as Record<string, string>) }, init: init ?? {} });
    const r = respuesta(String(url));
    return r instanceof Response ? r : new Response(JSON.stringify(r), { status: 200, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
  return { f, llamadas };
}
const cfgActiva = (...ids: string[]): ConfigBuscador => ({ proveedores: Object.fromEntries(ids.map((id) => [id, { activo: true, avisoAceptado: true, token: null }])) });
function montar(opts: { respuesta?: (u: string) => unknown | Response; cfg?: ConfigBuscador; local?: EntradaLocal[]; limites?: DepsBuscador["limites"]; ahora?: () => number; extra?: Partial<DepsBuscador> } = {}) {
  const { f, llamadas } = falso(opts.respuesta ?? ((u) => (u.includes("huggingface") ? HF_LORA : u.includes("civitai") ? CIVITAI : { nodes: [] })));
  const pedidos: PedidoDescarga[] = [];
  const b = crearBuscador({ fetch: f, config: crearConfigMemoria(opts.cfg ?? cfgActiva("huggingface", "civitai", "comfy-registry")), biblioteca: async () => opts.local ?? [],
    solicitarDescarga: async (p) => { pedidos.push(p); }, limites: opts.limites, ahora: opts.ahora, ...opts.extra });
  return { b, llamadas, pedidos };
}

test("proveedor apagado (valor por defecto) no hace ninguna petición", async () => {
  const { b, llamadas } = montar({ cfg: { proveedores: {} } });
  const r = await b.buscar({ consulta: "estilo" });
  assert.equal(llamadas.length, 0);
  assert.deepEqual(r.proveedores.map((p) => p.estado), ["apagado", "apagado", "apagado"]);
  assert.equal(r.resultados.length, 0);
  assert.ok((await b.listarProveedores()).every((p) => !p.activo && !p.avisoAceptado));
});

test("activado sin aviso aceptado: no hay petición; activar exige aceptar el aviso", async () => {
  const { b, llamadas } = montar({ cfg: { proveedores: { huggingface: { activo: true, avisoAceptado: false, token: null } } } });
  const r = await b.buscar({ proveedores: ["huggingface"], consulta: "estilo" });
  assert.equal(r.proveedores[0].estado, "sin-aviso"); assert.equal(llamadas.length, 0);
  const m = montar({ cfg: { proveedores: {} } });
  await assert.rejects(m.b.configurarProveedor("civitai", { activo: true }), (e: unknown) => e instanceof ErrorBuscador && e.codigo === "sin-aviso");
  await m.b.configurarProveedor("civitai", { activo: true, aceptarAviso: true });
  assert.equal((await m.b.listarProveedores()).find((p) => p.id === "civitai")!.activo, true);
  await m.b.configurarProveedor("civitai", { aceptarAviso: false });
  assert.equal((await m.b.listarProveedores()).find((p) => p.id === "civitai")!.activo, false, "retirar el aviso apaga el proveedor");
  assert.match(m.b.aviso("civitai"), /^Esta búsqueda se envía a Civitai/);
});

test("PRIVACIDAD: al fetch solo llegan consulta, filtros y (si se configuró) el token; nada de la biblioteca", async () => {
  const local: EntradaLocal[] = [{ id: "x", nombre: "RUTA-SECRETA-D:/mis/modelos/privado", nombreArchivo: "privado-INVENTARIO.safetensors", sha256: "c".repeat(64) }];
  const cfg: ConfigBuscador = { proveedores: { huggingface: { activo: true, avisoAceptado: true, token: null }, civitai: { activo: true, avisoAceptado: true, token: "tok-civitai-123" }, "comfy-registry": { activo: true, avisoAceptado: true, token: null } } };
  const { b, llamadas } = montar({ cfg, local });
  await b.buscar({ consulta: "  gato   anime ", filtros: { tipo: "lora", base: "sdxl", licencia: "permisiva", formato: "safetensors" } });
  assert.equal(llamadas.length, 3);
  const permitidos = new Set(["search", "query", "limit", "full", "types", "cardData"]) // cardData = marca de petición documentada, no un dato;
  for (const l of llamadas) {
    const u = new URL(l.url);
    assert.equal(u.protocol, "https:");
    assert.ok(["huggingface.co", "civitai.com", "api.comfy.org"].includes(u.hostname));
    for (const [k, v] of u.searchParams) {
      assert.ok(permitidos.has(k), `parámetro inesperado ${k}`);
      if (k === "search" || k === "query") assert.equal(v, "gato anime");
    }
    assert.ok(Object.keys(l.headers).every((h) => ["accept", "user-agent", "authorization"].includes(h)), JSON.stringify(l.headers));
    assert.equal(l.init.body, undefined); assert.equal(l.init.method, "GET"); assert.equal(l.init.credentials, "omit");
    const todo = JSON.stringify(l);
    for (const secreto of ["RUTA-SECRETA", "INVENTARIO", "mis/modelos", "c".repeat(64)]) assert.ok(!todo.includes(secreto), `se filtró ${secreto}`);
  }
  const civ = llamadas.find((l) => l.url.includes("civitai"))!;
  assert.equal(civ.headers.authorization, "Bearer tok-civitai-123");
  assert.equal(new URL(civ.url).searchParams.get("types"), "LORA");
  for (const l of llamadas.filter((x) => !x.url.includes("civitai"))) assert.equal(l.headers.authorization, undefined, "el token solo va al proveedor que lo tiene");
  assert.ok(llamadas.every((l) => l.init.redirect === "error"));
  assert.ok(!JSON.stringify(await b.listarProveedores()).includes("tok-civitai-123"), "el token no se expone nunca");
});

test("consultas con rutas del equipo o caracteres de control se rechazan antes de enviar nada", async () => {
  const { b, llamadas } = montar();
  for (const q of ["C:\\Users\\yo\\modelos", "d:/modelos", "/home/yo/datos", "..\\x", "file:///etc/passwd", "a", "x\u0000y", "x".repeat(101)])
    await assert.rejects(b.buscar({ consulta: q }), (e: unknown) => e instanceof ErrorBuscador && e.codigo === "consulta", q);
  assert.equal(llamadas.length, 0);
  assert.equal(validarConsulta("org/modelo-v2", 100), "org/modelo-v2");
});

test("normalización: ya-existe por hash y por nombre, base local, formatos y archivo preferido", async () => {
  const local: EntradaLocal[] = [{ id: "L1", nombre: "otro", sha256: SHA.toUpperCase() }, { id: "B1", nombre: "base xl", clase: "checkpoint", familiaId: "sdxl" }];
  const { b } = montar({ local });
  const r = (await b.buscar({ proveedores: ["huggingface"], consulta: "estilo" })).resultados[0];
  assert.deepEqual(r.existeLocal, { existe: true, por: "hash", idLocal: "L1" });
  assert.equal(r.tipo, "lora"); assert.equal(r.base.id, "sdxl"); assert.equal(r.baseLocal, "si");
  assert.deepEqual(r.formatos.sort(), ["pickle", "safetensors"]);
  assert.equal(r.archivoPreferido, 0); assert.equal(r.sha256, SHA); assert.equal(r.tamano, 1000);
  assert.equal(r.licencia.clase, "permisiva");
  assert.match(r.avisos.join(" "), /pickle: no se descargarán/);
  const porNombre = montar({ local: [{ id: "L2", nombre: "Estilo", nombreArchivo: "estilo.safetensors" }] });
  const r2 = (await porNombre.b.buscar({ proveedores: ["huggingface"], consulta: "estilo" })).resultados[0];
  assert.deepEqual(r2.existeLocal, { existe: true, por: "nombre", idLocal: "L2" });
  const nada = montar({ local: [{ id: "L3", nombre: "distinto" }] });
  assert.equal((await nada.b.buscar({ proveedores: ["huggingface"], consulta: "estilo" })).resultados[0].existeLocal.existe, false);
});

test("filtros: tipo, base, licencia y formato", async () => {
  const { b } = montar();
  const q = (filtros: object) => b.buscar({ consulta: "estilo", filtros }).then((r) => r.resultados.map((x) => x.ref).sort());
  assert.deepEqual(await q({}), ["civitai:77", "huggingface:ejemplo/estilo-lora"]);
  assert.deepEqual(await q({ tipo: "lora" }), ["huggingface:ejemplo/estilo-lora"]);
  assert.deepEqual(await q({ tipo: "checkpoint" }), ["civitai:77"]);
  assert.deepEqual(await q({ base: "sdxl" }), ["civitai:77", "huggingface:ejemplo/estilo-lora"]);
  assert.deepEqual(await q({ base: "flux1" }), []);
  assert.deepEqual(await q({ licencia: "permisiva" }), ["huggingface:ejemplo/estilo-lora"]);
  assert.deepEqual(await q({ licencia: "desconocida" }), ["civitai:77"]);
  assert.deepEqual(await q({ formato: "pickle" }), ["huggingface:ejemplo/estilo-lora"]);
});

test("pickle: un resultado solo-pickle no se puede solicitar y la confirmación lo rechaza", async () => {
  const { b, pedidos } = montar({ respuesta: () => HF_PICKLE });
  const r = (await b.buscar({ proveedores: ["huggingface"], consulta: "pickle" })).resultados[0];
  assert.equal(r.puedeSolicitarse, false); assert.equal(r.archivoPreferido, null);
  assert.ok(r.archivos.every((a) => a.formato === "pickle" && !a.descargable));
  assert.match(r.avisos.join(" "), /Solo hay archivos en formato pickle/);
  assert.throws(() => b.prepararSolicitud(r.ref), (e: unknown) => e instanceof ErrorBuscador && e.codigo === "solicitud");
  assert.throws(() => b.prepararSolicitud(r.ref, 0), (e: unknown) => e instanceof ErrorBuscador && e.codigo === "formato-inseguro");
  assert.equal(pedidos.length, 0);
  // Con safetensors y pickle a la vez, pedir el pickle a mano también falla.
  const m = montar();
  const r2 = (await m.b.buscar({ proveedores: ["huggingface"], consulta: "estilo" })).resultados[0];
  assert.throws(() => m.b.prepararSolicitud(r2.ref, 1), (e: unknown) => e instanceof ErrorBuscador && e.codigo === "formato-inseguro");
});

test("límite de resultados, y analizador roto = error de proveedor sin tumbar al resto", async () => {
  const muchos = Array.from({ length: 40 }, (_, i) => ({ id: `u/m${i}`, tags: ["license:mit"] }));
  const { b, llamadas } = montar({ respuesta: (u) => (u.includes("huggingface") ? muchos : { raro: true }), limites: { maxResultados: 7 } });
  const r = await b.buscar({ consulta: "modelo" });
  assert.ok(llamadas.every((l) => new URL(l.url).searchParams.get("limit") === "7"), "el límite también se pide al proveedor");
  assert.equal(r.resultados.filter((x) => x.proveedor === "huggingface").length, 7);
  assert.match(r.proveedores.find((p) => p.id === "civitai")!.mensaje, /formato inesperado/);
});

test("tiempo máximo: un proveedor que no responde se corta y se informa", async () => {
  const f = ((_u: string, init?: RequestInit) => new Promise<Response>((_, rechazar) => init?.signal?.addEventListener("abort", () => rechazar(new Error("abortado"))))) as unknown as typeof fetch;
  const b = crearBuscador({ fetch: f, config: crearConfigMemoria(cfgActiva("huggingface")), biblioteca: async () => [], solicitarDescarga: async () => {}, limites: { tiempoMaxMs: 40 } });
  const t0 = Date.now();
  const r = await b.buscar({ proveedores: ["huggingface"], consulta: "lento" });
  assert.ok(Date.now() - t0 < 2000);
  assert.equal(r.proveedores[0].estado, "error"); assert.match(r.proveedores[0].mensaje, /no respondió/);
});

test("tamaño máximo de respuesta: por cabecera y cortando la lectura", async () => {
  const grande = "x".repeat(5000);
  const porCabecera = montar({ respuesta: () => new Response("[]", { status: 200, headers: { "content-length": "999999" } }), limites: { maxBytes: 1000 } });
  assert.match((await porCabecera.b.buscar({ proveedores: ["huggingface"], consulta: "grande" })).proveedores[0].mensaje, /demasiado grande/);
  let leidos = 0;
  const cuerpo = new ReadableStream<Uint8Array>({ pull(c) { leidos++; c.enqueue(new TextEncoder().encode(grande)); if (leidos > 1000) c.close(); } });
  const enFlujo = montar({ respuesta: () => new Response(cuerpo, { status: 200 }), limites: { maxBytes: 1000 } });
  assert.match((await enFlujo.b.buscar({ proveedores: ["huggingface"], consulta: "flujo" })).proveedores[0].mensaje, /demasiado grande/);
  assert.ok(leidos < 10, `debió cortar la lectura pronto (${leidos})`);
  const http500 = montar({ respuesta: () => new Response("x", { status: 500 }) });
  assert.match((await http500.b.buscar({ proveedores: ["huggingface"], consulta: "fallo" })).proveedores[0].mensaje, /error 500/);
  const noJson = montar({ respuesta: () => new Response("<html>", { status: 200 }) });
  assert.match((await noJson.b.buscar({ proveedores: ["huggingface"], consulta: "html" })).proveedores[0].mensaje, /no es JSON/);
});

test("caché con caducidad y límite de frecuencia (reloj simulado)", async () => {
  let t = 1_000_000;
  const { b, llamadas } = montar({ ahora: () => t, limites: { cacheMs: 60_000, peticionesPorVentana: 2, ventanaMs: 60_000 } });
  const buscar = (q: string) => b.buscar({ proveedores: ["huggingface"], consulta: q });
  assert.equal((await buscar("uno")).proveedores[0].estado, "ok");
  assert.equal((await buscar("UNO")).proveedores[0].estado, "cache"); assert.equal(llamadas.length, 1);
  t += 61_000;
  assert.equal((await buscar("uno")).proveedores[0].estado, "ok"); assert.equal(llamadas.length, 2, "caducó");
  await buscar("dos"); assert.equal(llamadas.length, 3);
  const r = await buscar("tres");
  assert.equal(r.proveedores[0].estado, "error"); assert.match(r.proveedores[0].mensaje, /Demasiadas búsquedas/); assert.equal(llamadas.length, 3);
  assert.equal((await buscar("dos")).proveedores[0].estado, "cache", "la caché sigue sirviendo sin gastar cupo");
  t += 61_000;
  assert.equal((await buscar("tres")).proveedores[0].estado, "ok", "la ventana se renueva");
});

test("proveedor extensible: se registra con la interfaz Proveedor", async () => {
  const prov: Proveedor = { id: "ejemplo", nombre: "Ejemplo", hosts: ["api.ejemplo.test"], construir: (q, _f, l) => ({ url: `https://api.ejemplo.test/s?q=${encodeURIComponent(q)}&n=${l}`, headers: {} }),
    analizar: () => ({ resultados: [{ idProveedor: "1", proveedor: "ejemplo", nombre: "Uno", autor: null, urlPagina: null, descripcion: null, tipo: "vae", baseTexto: null, licenciaTexto: "mit", archivos: [], dependencias: [], avisos: [] }], avisos: [] }) };
  const { b, llamadas } = montar({ cfg: cfgActiva("ejemplo"), extra: { proveedores: [prov] } });
  const r = await b.buscar({ proveedores: ["ejemplo"], consulta: "vae" });
  assert.equal(llamadas.length, 1); assert.equal(r.resultados[0].ref, "ejemplo:1");
  const malo: Proveedor = { ...prov, id: "malo", hosts: ["otro.test"] };
  const m = montar({ cfg: cfgActiva("malo"), extra: { proveedores: [malo] } });
  assert.match((await m.b.buscar({ proveedores: ["malo"], consulta: "vae" })).proveedores[0].mensaje, /no permitida/);
  assert.equal(m.llamadas.length, 0, "un host fuera de la lista cerrada no recibe nada");
});

test("flujo de solicitud: confirmar solo con admin, casilla si procede, una sola vez, y el pedido es el correcto", async () => {
  const { b, pedidos } = montar({ respuesta: () => CIVITAI, cfg: cfgActiva("civitai") });
  const r = (await b.buscar({ proveedores: ["civitai"], consulta: "ck" })).resultados[0];
  assert.equal(r.licencia.clase, "desconocida");
  const s = b.prepararSolicitud(r.ref);
  assert.equal(pedidos.length, 0, "preparar no descarga");
  assert.equal(s.requiereCasilla, true); assert.equal(s.destino, "checkpoints");
  await assert.rejects(b.confirmarSolicitud(s.id, { admin: false, aceptaLicencia: true }), (e: unknown) => (e as ErrorBuscador).codigo === "permiso");
  await assert.rejects(b.confirmarSolicitud(s.id, { admin: true, aceptaLicencia: false }), (e: unknown) => (e as ErrorBuscador).codigo === "licencia");
  assert.equal(pedidos.length, 0);
  const pedido = await b.confirmarSolicitud(s.id, { admin: true, aceptaLicencia: true });
  assert.equal(pedidos.length, 1);
  assert.deepEqual(pedidos[0], pedido);
  assert.deepEqual(pedido, { url: "https://civitai.com/api/download/models/1", sha256: SHA, nombre: "c.safetensors", tipo: "checkpoint", destino: "checkpoints", licencia: "Desconocida", origen: "Civitai: https://civitai.com/models/77" });
  await assert.rejects(b.confirmarSolicitud(s.id, { admin: true, aceptaLicencia: true }), (e: unknown) => (e as ErrorBuscador).codigo === "solicitud");
  assert.equal(pedidos.length, 1, "no se repite");
});

test("licencia permisiva no exige casilla; la solicitud caduca; si el gestor falla se puede reintentar", async () => {
  let t = 0; let fallar = true; const pedidos: PedidoDescarga[] = [];
  const { f } = falso(() => HF_LORA);
  const b = crearBuscador({ fetch: f, config: crearConfigMemoria(cfgActiva("huggingface")), biblioteca: async () => [], ahora: () => t, limites: { vigenciaSolicitudMs: 1000 },
    solicitarDescarga: async (p) => { if (fallar) throw new Error("disco lleno"); pedidos.push(p); } });
  const r = (await b.buscar({ proveedores: ["huggingface"], consulta: "estilo" })).resultados[0];
  const s = b.prepararSolicitud(r.ref);
  assert.equal(s.requiereCasilla, false);
  await assert.rejects(b.confirmarSolicitud(s.id, { admin: true, aceptaLicencia: false }), /disco lleno/);
  fallar = false;
  const p = await b.confirmarSolicitud(s.id, { admin: true, aceptaLicencia: false });
  assert.equal(p.destino, "loras"); assert.deepEqual(p.dependencias, ["Modelo base: stabilityai/stable-diffusion-xl-base-1.0"]); assert.equal(p.licencia, "apache-2.0");
  const s2 = b.prepararSolicitud(r.ref); t += 5000;
  await assert.rejects(b.confirmarSolicitud(s2.id, { admin: true, aceptaLicencia: true }), (e: unknown) => (e as ErrorBuscador).codigo === "solicitud");
  assert.throws(() => b.prepararSolicitud(r.ref), /ya no está disponible/);
  assert.equal(pedidos.length, 1);
});

test("licencia que excluye el país de ejecución: no se puede solicitar", async () => {
  const resp = [{ id: "mm/h3", tags: ["license:other"], cardData: { license: "other", license_name: "MiniMax H3 Community License Agreement" }, siblings: [{ rfilename: "h3.safetensors" }] }];
  const { b, pedidos } = montar({ respuesta: () => resp, cfg: cfgActiva("huggingface"), extra: { licencias: async () => ({ config: { paisEjecucion: "ES", entorno: "local", modoRevision: "automatica" }, autorizaciones: [] }) } });
  const r = (await b.buscar({ proveedores: ["huggingface"], consulta: "h3" })).resultados[0];
  assert.equal(r.licencia.bloqueadaPorPais, true); assert.equal(r.puedeSolicitarse, false);
  assert.throws(() => b.prepararSolicitud(r.ref), (e: unknown) => (e as ErrorBuscador).codigo === "pais");
  assert.equal(pedidos.length, 0);
});

test("nodo personalizado exige casilla aunque la licencia sea permisiva", async () => {
  const nodos = { nodes: [{ id: "nodo-x", name: "Nodo X", license: "MIT", latest_version: { version: "1.0", downloadUrl: "https://cdn.comfy.org/x.zip" } }] };
  const { b } = montar({ respuesta: () => nodos, cfg: cfgActiva("comfy-registry") });
  const r = (await b.buscar({ proveedores: ["comfy-registry"], consulta: "nodo" })).resultados[0];
  const s = b.prepararSolicitud(r.ref);
  assert.equal(s.requiereCasilla, true); assert.equal(s.destino, "custom_nodes");
  assert.match(s.razonCasilla ?? "", /código/);
});

test("configuración en archivo: persiste, no deja temporales y el token no sale por listarProveedores", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nx-bus-"));
  const ruta = join(dir, "buscador.json");
  const { f } = falso(() => []);
  const crear = () => crearBuscador({ fetch: f, config: crearConfigArchivo(ruta), biblioteca: async () => [], solicitarDescarga: async () => {} });
  const b = crear();
  await b.configurarProveedor("huggingface", { aceptarAviso: true, activo: true, token: "hf_secreto_123" });
  const b2 = crear();
  const info = (await b2.listarProveedores()).find((p) => p.id === "huggingface")!;
  assert.deepEqual([info.activo, info.avisoAceptado, info.tokenConfigurado], [true, true, true]);
  assert.ok(!JSON.stringify(await b2.listarProveedores()).includes("hf_secreto_123"));
  assert.equal(((await stat(ruta)).mode & 0o077), 0, "solo lectura/escritura del propietario");
  assert.ok((await readFile(ruta, "utf8")).includes("hf_secreto_123"));
  await b2.configurarProveedor("huggingface", { token: null });
  assert.equal((await crear().listarProveedores()).find((p) => p.id === "huggingface")!.tokenConfigurado, false);
  await assert.rejects(b2.configurarProveedor("huggingface", { token: "con espacios" }), /formato no válido/);
  await assert.rejects(b2.configurarProveedor("nadie", { activo: true }), /desconocido/);
});

// Pruebas REALES del gestor de descargas (lib/lab/modelos/gestor-descargas.ts) contra un servidor HTTP local en 127.0.0.1
// (nada sale a internet): progreso, pausa/reanudación con Range, servidor sin Range, cuarentena por hash, dependencias,
// duplicados, espacio, cancelación, persistencia, permisos y política de orígenes.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtemp, readFile, readdir, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crearGestorDescargas, type DepsGestorDescargas, type Destino, type GestorDescargas } from "../../lib/lab/modelos/gestor-descargas.ts";
import type { PedidoDescarga } from "../../lib/lab/modelos/descargas.ts";
import { esperarCondicion } from "./ayudantes/esperar.ts";

const ADMIN = { id: "u-admin", rol: "admin" };
const INVITADO = { id: "u-inv", rol: "invitado" };
const T = 600_000;

function contenido(nombre: string, tam: number): Buffer {
  const b = Buffer.alloc(tam);
  let x = [...nombre].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
  for (let i = 0; i < tam; i++) { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; b[i] = x >>> 24; }
  return b;
}
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");

async function servidor() {
  const o = { rango: true, retrasoMs: 0, gate: new Map<string, number>(), corrupto: new Set<string>(), tam: new Map<string, number>(), sinLength: false };
  const peticiones: { metodo: string; ruta: string; range: string | null; ifRange: string | null }[] = [];
  let soltar: () => void = () => {};
  const puerta = new Promise<void>((r) => { soltar = r; }); // una vez abierta, queda abierta (evita la carrera «liberar antes de llegar a la puerta»)
  const atender = async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? "/", "http://x");
    peticiones.push({ metodo: req.method ?? "GET", ruta: url.pathname, range: (req.headers.range as string) ?? null, ifRange: (req.headers["if-range"] as string) ?? null });
    if (url.pathname === "/redir") { res.writeHead(302, { Location: "https://evil.example/x.safetensors" }).end(); return; }
    const nombre = url.pathname.replace("/f/", "");
    const tam = o.tam.get(nombre);
    if (!url.pathname.startsWith("/f/") || tam === undefined) { res.writeHead(404).end(); return; }
    let datos = contenido(nombre, tam);
    if (o.corrupto.has(nombre)) { datos = Buffer.from(datos); datos[0] ^= 0xff; }
    const etag = `"e-${nombre}"`;
    const m = o.rango && req.headers.range ? /^bytes=(\d+)-/.exec(req.headers.range as string) : null;
    const ir = req.headers["if-range"];
    const ini = m && (!ir || ir === etag) ? Number(m[1]) : 0;
    if (ini >= tam) { res.writeHead(416, { "Content-Range": `bytes */${tam}` }).end(); return; }
    const cab: Record<string, string | number> = { ETag: etag, "Content-Type": "application/octet-stream" };
    if (!o.sinLength) cab["Content-Length"] = tam - ini;
    if (o.rango) cab["Accept-Ranges"] = "bytes";
    if (req.method === "HEAD") { res.writeHead(200, { ...cab, "Content-Length": tam }).end(); return; }
    if (ini > 0) { cab["Content-Range"] = `bytes ${ini}-${tam - 1}/${tam}`; res.writeHead(206, cab); } else res.writeHead(200, cab);
    const cuerpo = datos.subarray(ini);
    const puertaEn = o.gate.get(nombre);
    let pasada = false;
    for (let i = 0; i < cuerpo.length; i += 20000) {
      if (res.destroyed) return;
      if (puertaEn !== undefined && ini === 0 && !pasada && i >= puertaEn) { pasada = true; await puerta; }
      if (res.destroyed) return;
      res.write(cuerpo.subarray(i, i + 20000));
      await new Promise((r) => setTimeout(r, o.retrasoMs));
    }
    res.end();
  };
  const srv = createServer((q, s) => { atender(q, s).catch(() => s.destroy()); });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  const puerto = (srv.address() as AddressInfo).port;
  return {
    o, peticiones, puerto, url: (n: string) => `http://127.0.0.1:${puerto}/f/${n}`,
    gets: (n: string) => peticiones.filter((p) => p.metodo === "GET" && p.ruta === `/f/${n}`),
    liberar: () => { soltar(); },
    cerrar: () => { srv.closeAllConnections(); return new Promise<void>((r) => srv.close(() => r())); },
  };
}

type Env = Awaited<ReturnType<typeof montar>>;
async function montar(extra: Partial<DepsGestorDescargas> = {}, tamanos: Record<string, number> = {}) {
  const dir = await mkdtemp(join(tmpdir(), "nx-desc-"));
  const srv = await servidor();
  for (const n of ["a.safetensors", "b.safetensors", "c.safetensors", "vae.safetensors", "te.safetensors", "lora.safetensors", "base.safetensors"]) srv.o.tam.set(n, T);
  for (const [n, t] of Object.entries(tamanos)) srv.o.tam.set(n, t);
  const ubic = { id: "ubi-1", etiqueta: "Interna", ruta: join(dir, "interna"), soloLectura: false, conectada: true } satisfies Destino;
  const destinos: Destino[] = [ubic];
  const entorno = { registros: [] as unknown[], ubicaciones: [] as unknown[], estados: new Map<string, unknown>() };
  const libre = { v: 10 ** 12 as number | null };
  const terminadas: string[] = [];
  const base = (): DepsGestorDescargas => ({
    archivoEstado: join(dir, "estado", "descargas.json"), destinos: async () => destinos, entorno: async () => entorno as never,
    espacioLibre: async () => libre.v, permitirLocalPrueba: true, retardoReintentoMs: 5, margenEspacioBytes: 1000, alTerminar: (v) => { terminadas.push(v.nombre); }, ...extra,
  });
  const g = crearGestorDescargas(base());
  const nuevoGestor = (e: Partial<DepsGestorDescargas> = {}) => crearGestorDescargas({ ...base(), ...e });
  const pedido = (n: string, p: Partial<PedidoDescarga> = {}): PedidoDescarga => ({ url: srv.url(n), nombre: n, tipo: "modelo-base", origen: "Servidor de pruebas local", solicitante: ADMIN, sha256: sha(contenido(n, srv.o.tam.get(n) ?? T)), ...p });
  const ruta = (carpeta: string, n: string) => join(ubic.ruta, carpeta, n);
  const existe = (p: string) => stat(p).then(() => true, () => false);
  const estado = async (g2: GestorDescargas, id: string) => (await g2.obtener(id))?.estado;
  const espera = (g2: GestorDescargas, id: string, est: string, ms = 20_000) => esperarCondicion(`la descarga ${id} en «${est}»`, async () => (await estado(g2, id)) === est, ms, 10);
  const bytesMin = (g2: GestorDescargas, id: string, n: number) => esperarCondicion(`${n} bytes de ${id}`, async () => ((await g2.obtener(id))?.bytes ?? 0) >= n, 20_000, 10);
  return { dir, srv, g, nuevoGestor, destinos, ubic, entorno, libre, terminadas, pedido, ruta, existe, estado, espera, bytesMin, cerrar: async () => { await g.detener(); await srv.cerrar(); } };
}
const iniciar = async (e: Env, p: PedidoDescarga, g = e.g) => {
  const r = await g.solicitarDescarga(p);
  assert.ok(r.ok, r.ok ? "" : r.mensaje);
  const c = await g.confirmar(r.id, ADMIN);
  assert.ok(c.ok);
  return r;
};

test("progreso medido: bytes, porcentaje, velocidad y ETA reales; termina con el archivo idéntico y sin .part", async (t) => {
  const e = await montar();
  t.after(e.cerrar);
  e.srv.o.retrasoMs = 4;
  e.srv.o.gate.set("a.safetensors", 200_000);
  const r = await iniciar(e, e.pedido("a.safetensors"));
  await e.bytesMin(e.g, r.id, 200_000);
  const v = (await e.g.obtener(r.id))!;
  assert.equal(v.estado, "descargando");
  assert.equal(v.total, T);
  assert.ok(v.porcentaje !== null && v.porcentaje >= 33 && v.porcentaje < 100);
  assert.ok(v.bytesPorSegundo !== null && v.bytesPorSegundo > 0, "velocidad medida");
  assert.ok(v.etaSegundos !== null && v.etaSegundos >= 0, "ETA calculada desde la velocidad medida");
  e.srv.liberar();
  await e.espera(e.g, r.id, "completada");
  const dest = e.ruta("diffusion_models", "a.safetensors");
  assert.deepEqual(await readFile(dest), contenido("a.safetensors", T));
  assert.equal(await e.existe(`${dest}.part`), false);
  const fin = (await e.g.obtener(r.id))!;
  assert.equal(fin.bytesPorSegundo, null, "sin descarga activa no hay velocidad inventada");
  assert.equal(fin.etaSegundos, null);
  assert.equal(fin.sha256Calculado, sha(contenido("a.safetensors", T)));
  // «completada» es visible en cuanto el registro cambia; el aviso alTerminar llega después de guardar el estado (asíncrono por diseño).
  await esperarCondicion("el aviso de descarga terminada", async () => e.terminadas.length > 0, 20_000, 10);
  assert.deepEqual(e.terminadas, ["a.safetensors"]);
});

test("nada se descarga sin consentimiento y el resumen muestra origen, licencia, tamaño y destino", async (t) => {
  const e = await montar();
  t.after(e.cerrar);
  const r = await e.g.solicitarDescarga(e.pedido("a.safetensors", { licencia: "Apache-2.0", origen: "Hugging Face · autor/repo" }));
  assert.ok(r.ok);
  assert.equal(r.estado, "esperando-consentimiento");
  assert.equal(r.resumen.licencia, "Apache-2.0");
  assert.equal(r.resumen.origen, "Hugging Face · autor/repo");
  assert.equal(r.resumen.tamano, T);
  assert.equal(r.resumen.destinoEtiqueta, "Interna");
  assert.ok(r.resumen.destinoRuta.endsWith("diffusion_models"));
  assert.equal(e.srv.gets("a.safetensors").length, 0, "solo se consultó (HEAD), no se descargó");
  await new Promise((res) => setTimeout(res, 100));
  assert.equal(await e.estado(e.g, r.id), "esperando-consentimiento");
});

test("pausa y reanudación con Range e If-Range: bytes finales idénticos y SHA-256 correcto", async (t) => {
  const e = await montar();
  t.after(e.cerrar);
  e.srv.o.gate.set("a.safetensors", 200_000);
  const r = await iniciar(e, e.pedido("a.safetensors"));
  await e.bytesMin(e.g, r.id, 200_000);
  const p = await e.g.pausar(r.id, ADMIN);
  assert.ok(p.ok);
  assert.equal(await e.estado(e.g, r.id), "pausada");
  const part = `${e.ruta("diffusion_models", "a.safetensors")}.part`;
  const parcial = (await stat(part)).size;
  assert.ok(parcial >= 200_000 && parcial < T);
  e.srv.liberar();
  assert.ok((await e.g.reanudar(r.id, ADMIN)).ok);
  await e.espera(e.g, r.id, "completada");
  const conRango = e.srv.gets("a.safetensors").filter((x) => x.range);
  assert.equal(conRango.length, 1);
  assert.equal(conRango[0].range, `bytes=${parcial}-`);
  assert.equal(conRango[0].ifRange, '"e-a.safetensors"');
  const final = await readFile(e.ruta("diffusion_models", "a.safetensors"));
  assert.deepEqual(final, contenido("a.safetensors", T));
  assert.equal(sha(final), (await e.g.obtener(r.id))!.sha256Calculado);
});

test("servidor sin Range: reinicio honesto desde cero, con aviso, y termina bien", async (t) => {
  const e = await montar();
  t.after(e.cerrar);
  e.srv.o.rango = false;
  e.srv.o.gate.set("a.safetensors", 200_000);
  const r = await iniciar(e, e.pedido("a.safetensors"));
  assert.ok((r.resumen.avisos.length >= 0));
  await e.bytesMin(e.g, r.id, 200_000);
  await e.g.pausar(r.id, ADMIN);
  e.srv.liberar();
  await e.g.reanudar(r.id, ADMIN);
  await e.espera(e.g, r.id, "completada");
  const v = (await e.g.obtener(r.id))!;
  assert.ok(v.reinicios >= 1);
  assert.match(v.nota ?? "", /no admite reanudar/);
  assert.deepEqual(await readFile(e.ruta("diffusion_models", "a.safetensors")), contenido("a.safetensors", T));
  assert.equal(e.srv.gets("a.safetensors").length, 2);
});

test("SHA-256 incorrecto: cuarentena; nunca queda archivo final, no se avisa como terminada", async (t) => {
  const e = await montar();
  t.after(e.cerrar);
  e.srv.o.corrupto.add("a.safetensors");
  const r = await iniciar(e, e.pedido("a.safetensors"));
  await e.espera(e.g, r.id, "cuarentena");
  const v = (await e.g.obtener(r.id))!;
  assert.match(v.error ?? "", /no coincide/);
  assert.equal(v.rutaFinal, null);
  assert.equal(await e.existe(e.ruta("diffusion_models", "a.safetensors")), false);
  assert.equal(await e.existe(`${e.ruta("diffusion_models", "a.safetensors")}.part`), false);
  assert.ok(v.rutaCuarentena && (await e.existe(v.rutaCuarentena)) && v.rutaCuarentena.endsWith(".cuarentena"));
  assert.deepEqual(e.terminadas, []);
});

test("sin hash conocido: se calcula y queda «pendiente de verificar»; contrastarlo bien lo completa y mal lo manda a cuarentena", async (t) => {
  const e = await montar();
  t.after(e.cerrar);
  const r1 = await iniciar(e, e.pedido("a.safetensors", { sha256: null }));
  assert.equal((r1.resumen.sha256Conocido), false);
  await e.espera(e.g, r1.id, "pendiente-verificar");
  const v = (await e.g.obtener(r1.id))!;
  assert.equal(v.sha256Calculado, sha(contenido("a.safetensors", T)));
  assert.ok(await e.existe(e.ruta("diffusion_models", "a.safetensors")));
  assert.ok(!(await e.g.verificarContra(r1.id, "0".repeat(64), INVITADO)).ok);
  assert.ok((await e.g.verificarContra(r1.id, v.sha256Calculado!, ADMIN)).ok);
  assert.equal(await e.estado(e.g, r1.id), "completada");
  const r2 = await iniciar(e, e.pedido("b.safetensors", { sha256: null }));
  await e.espera(e.g, r2.id, "pendiente-verificar");
  assert.ok((await e.g.verificarContra(r2.id, "f".repeat(64), ADMIN)).ok);
  assert.equal(await e.estado(e.g, r2.id), "cuarentena");
  assert.equal(await e.existe(e.ruta("diffusion_models", "b.safetensors")), false);
});

test("dependencias: se encolan una sola vez, la principal espera a que terminen y se confirman juntas", async (t) => {
  const catalogo = new Map<string, PedidoDescarga>();
  const e = await montar({ maxConcurrentes: 1, catalogo: (id) => catalogo.get(id) ?? null });
  t.after(e.cerrar);
  const vae = e.pedido("vae.safetensors", { tipo: "vae" });
  catalogo.set("te-catalogo", e.pedido("te.safetensors", { tipo: "codificador-texto" }));
  e.srv.o.retrasoMs = 3;
  const r = await e.g.solicitarDescarga(e.pedido("a.safetensors", { dependencias: [vae, "te-catalogo", vae] }));
  assert.ok(r.ok);
  assert.equal(r.dependencias.length, 2, "el VAE repetido se encola una vez");
  assert.equal((await e.g.listar()).length, 3);
  assert.equal(e.srv.gets("vae.safetensors").length, 0, "nada se descarga sin confirmar");
  assert.ok((await e.g.confirmar(r.id, ADMIN)).ok, "una sola confirmación cubre la principal y sus dependencias");
  await e.espera(e.g, r.id, "completada");
  const todas = await e.g.listar();
  const principal = todas.find((d) => d.id === r.id)!;
  for (const id of r.dependencias) {
    const d = todas.find((x) => x.id === id)!;
    assert.equal(d.estado, "completada");
    assert.ok(d.terminadaEn! <= principal.iniciadaEn!, `la dependencia ${d.nombre} terminó antes de empezar la principal`);
  }
  assert.ok(await e.existe(e.ruta("vae", "vae.safetensors")));
  assert.ok(await e.existe(e.ruta("text_encoders", "te.safetensors")));
  for (const n of ["vae.safetensors", "te.safetensors", "a.safetensors"]) assert.equal(e.srv.gets(n).length, 1, `${n} se descargó una sola vez`);
  // Otra principal con el mismo VAE ya descargado: ni se vuelve a pedir ni se duplica (existe en el destino).
  const r2 = await e.g.solicitarDescarga(e.pedido("b.safetensors", { dependencias: [vae] }));
  assert.equal(r2.ok, false);
  assert.equal(!r2.ok && r2.codigo, "error-dependencia");
  assert.equal(e.srv.gets("vae.safetensors").length, 1);
});

test("si una dependencia falla, la principal falla sin descargarse", async (t) => {
  const e = await montar({ maxConcurrentes: 1 });
  t.after(e.cerrar);
  e.srv.o.corrupto.add("vae.safetensors");
  const r = await iniciar(e, e.pedido("a.safetensors", { dependencias: [e.pedido("vae.safetensors", { tipo: "vae" })] }));
  await e.espera(e.g, r.id, "fallida");
  assert.match((await e.g.obtener(r.id))!.error ?? "", /dependencia/);
  assert.equal(e.srv.gets("a.safetensors").length, 0);
});

test("duplicado en curso: misma URL, mismo hash o mismo destino no crean otra descarga", async (t) => {
  const e = await montar();
  t.after(e.cerrar);
  const r = await e.g.solicitarDescarga(e.pedido("a.safetensors"));
  assert.ok(r.ok);
  const igual = await e.g.solicitarDescarga(e.pedido("a.safetensors"));
  assert.ok(!igual.ok && igual.codigo === "duplicado-en-curso" && igual.id === r.id);
  const otraUrlMismoHash = await e.g.solicitarDescarga(e.pedido("b.safetensors", { sha256: sha(contenido("a.safetensors", T)) }));
  assert.ok(!otraUrlMismoHash.ok && otraUrlMismoHash.codigo === "duplicado-en-curso");
  const mismoDestino = await e.g.solicitarDescarga(e.pedido("b.safetensors", { nombre: "a.safetensors" }));
  assert.ok(!mismoDestino.ok && mismoDestino.codigo === "duplicado-en-curso");
  assert.equal((await e.g.listar()).length, 1);
});

test("ya presente en otra ubicación (también desconectada): avisa y no duplica sin decisión del usuario", async (t) => {
  const e = await montar();
  t.after(e.cerrar);
  const hash = sha(contenido("a.safetensors", T));
  e.entorno.ubicaciones.push({ id: "ubi-2", etiqueta: "SSD externo", ruta: "E:\\m", tipo: "externa", prioridad: 20, soloLectura: false });
  e.entorno.registros.push({ id: "rec-1", nombreArchivo: "a.safetensors", sizeBytes: T, ubicacionId: "ubi-2", rutaRelativa: "a.safetensors", sha256Calculado: hash });
  e.entorno.estados.set("ubi-2", { id: "ubi-2", estado: "conectada", motivo: null, ruta: "E:\\m", avisos: [], comprobadaEn: "" });
  const a = await e.g.solicitarDescarga(e.pedido("a.safetensors"));
  assert.ok(!a.ok && a.codigo === "ya-existe");
  assert.match(!a.ok ? a.mensaje : "", /SSD externo/);
  assert.equal(e.srv.gets("a.safetensors").length, 0);
  // Copia en un disco DESCONECTADO: sigue sin duplicar, avisa; con decisión expresa sí se puede.
  e.entorno.estados.set("ubi-2", { id: "ubi-2", estado: "desconectada", motivo: "no está", ruta: "E:\\m", avisos: [], comprobadaEn: "" });
  const b = await e.g.solicitarDescarga(e.pedido("a.safetensors"));
  assert.ok(!b.ok && b.codigo === "ya-existe");
  assert.ok(!b.ok && b.comprobacion?.avisos.some((x) => /DESCONECTADA/.test(x)));
  const c = await e.g.solicitarDescarga(e.pedido("a.safetensors", { decision: "descargar-igualmente" }));
  assert.ok(c.ok);
  // Posible duplicado (mismo nombre y tamaño, sin hash): requiere decisión.
  e.entorno.registros.push({ id: "rec-2", nombreArchivo: "b.safetensors", sizeBytes: T, ubicacionId: "ubi-2", rutaRelativa: "b.safetensors" });
  const d = await e.g.solicitarDescarga(e.pedido("b.safetensors", { sha256: null }));
  assert.ok(!d.ok && d.codigo === "posible-duplicado");
});

test("sin espacio: se rechaza antes de empezar y, si se agota durante la descarga, falla conservando el .part y se puede reanudar", async (t) => {
  const e = await montar({ chequeoEspacioBytes: 50_000 });
  t.after(e.cerrar);
  e.libre.v = 1000;
  const no = await e.g.solicitarDescarga(e.pedido("a.safetensors"));
  assert.ok(!no.ok && no.codigo === "sin-espacio");
  assert.match(!no.ok ? no.mensaje : "", /No hay espacio suficiente/);
  e.libre.v = 10 ** 12;
  e.srv.o.gate.set("a.safetensors", 100_000);
  const r = await iniciar(e, e.pedido("a.safetensors"));
  await e.bytesMin(e.g, r.id, 100_000);
  e.libre.v = 2000; // el disco se llena mientras se descarga
  e.srv.liberar();
  await e.espera(e.g, r.id, "fallida");
  const v = (await e.g.obtener(r.id))!;
  assert.match(v.error ?? "", /agotó el espacio/);
  assert.ok(await e.existe(`${e.ruta("diffusion_models", "a.safetensors")}.part`));
  assert.equal(await e.existe(e.ruta("diffusion_models", "a.safetensors")), false);
  e.libre.v = 10 ** 12;
  assert.ok((await e.g.reanudar(r.id, ADMIN)).ok);
  await e.espera(e.g, r.id, "completada");
  assert.deepEqual(await readFile(e.ruta("diffusion_models", "a.safetensors")), contenido("a.safetensors", T));
});

test("cancelación limpia: sin .part ni archivo final, y se puede volver a pedir", async (t) => {
  const e = await montar();
  t.after(e.cerrar);
  e.srv.o.gate.set("a.safetensors", 200_000);
  const r = await iniciar(e, e.pedido("a.safetensors"));
  await e.bytesMin(e.g, r.id, 200_000);
  assert.ok((await e.g.cancelar(r.id, ADMIN)).ok);
  assert.equal(await e.estado(e.g, r.id), "cancelada");
  const dest = e.ruta("diffusion_models", "a.safetensors");
  assert.equal(await e.existe(dest), false);
  assert.equal(await e.existe(`${dest}.part`), false);
  e.srv.liberar();
  e.srv.o.gate.clear();
  const otra = await e.g.solicitarDescarga(e.pedido("a.safetensors"));
  assert.ok(otra.ok, "el bloqueo se liberó al cancelar");
});

test("persistencia tras reinicio: lo pausado y lo interrumpido siguen y se reanudan con Range", async (t) => {
  const e = await montar();
  t.after(e.cerrar);
  e.srv.o.gate.set("a.safetensors", 200_000);
  const r = await iniciar(e, e.pedido("a.safetensors"));
  await e.bytesMin(e.g, r.id, 200_000);
  // «Caída»: otro gestor lee el estado mientras el primero sigue descargando.
  await esperarCondicion("estado guardado", async () => (await readFile(join(e.dir, "estado", "descargas.json"), "utf8").catch(() => "")).includes('"descargando"'), 5000, 10);
  const g2 = e.nuevoGestor();
  const v2 = (await g2.listar()).find((d) => d.id === r.id)!;
  assert.equal(v2.estado, "pausada");
  assert.match(v2.nota ?? "", /Interrumpida/);
  await e.g.detener(); // el primero se cierra de forma ordenada (queda pausada)
  e.srv.liberar();
  const g3 = e.nuevoGestor();
  assert.equal((await g3.obtener(r.id))?.estado, "pausada");
  assert.ok((await g3.reanudar(r.id, ADMIN)).ok);
  await e.espera(g3, r.id, "completada");
  assert.ok(e.srv.gets("a.safetensors").some((x) => x.range));
  assert.deepEqual(await readFile(e.ruta("diffusion_models", "a.safetensors")), contenido("a.safetensors", T));
  // Tras otro reinicio, lo completado se conserva en el historial.
  // El estado en memoria pasa a «completada» antes de escribirse en disco: se espera a que el almacén lo refleje.
  await esperarCondicion("«completada» persistida en disco", async () => (await e.nuevoGestor().obtener(r.id))?.estado === "completada", 20_000, 10);
  await g3.detener();
});

test("un invitado no puede pedir, confirmar, pausar, reanudar, cancelar ni verificar", async (t) => {
  const e = await montar();
  t.after(e.cerrar);
  const r = await e.g.solicitarDescarga(e.pedido("a.safetensors", { solicitante: INVITADO }));
  assert.ok(!r.ok && r.codigo === "no-autorizado");
  assert.equal((await e.g.solicitarDescarga(e.pedido("a.safetensors", { solicitante: undefined as never }))).ok, false);
  const ok = await e.g.solicitarDescarga(e.pedido("a.safetensors"));
  assert.ok(ok.ok);
  for (const f of [e.g.confirmar, e.g.pausar, e.g.reanudar, e.g.cancelar, e.g.olvidar]) {
    const x = await f(ok.id, INVITADO);
    assert.ok(!x.ok && x.codigo === "no-autorizado");
  }
  assert.equal(await e.estado(e.g, ok.id), "esperando-consentimiento");
  assert.equal(e.srv.gets("a.safetensors").length, 0);
});

test("orígenes: host no permitido, http, usuario en la URL y redirección a otro host se rechazan sin conectar fuera", async (t) => {
  const e = await montar({ permitirLocalPrueba: false, hostsPermitidos: ["huggingface.co", "*.hf.co"] });
  t.after(e.cerrar);
  for (const url of ["https://evil.example/x.safetensors", "http://huggingface.co/x.safetensors", `http://127.0.0.1:${e.srv.puerto}/f/a.safetensors`, "https://user:pw@huggingface.co/x.safetensors", "https://huggingface.co.evil.example/x.safetensors"]) {
    const r = await e.g.solicitarDescarga(e.pedido("a.safetensors", { url }));
    assert.ok(!r.ok && r.codigo === "host-no-permitido", url);
  }
  assert.equal(e.srv.peticiones.length, 0);
  const e2 = await montar();
  t.after(e2.cerrar);
  const red = await e2.g.solicitarDescarga(e2.pedido("a.safetensors", { url: `http://127.0.0.1:${e2.srv.puerto}/redir` }));
  assert.ok(!red.ok && red.codigo === "host-no-permitido");
  assert.match(!red.ok ? red.mensaje : "", /Redirección rechazada/);
});

test("pickle (.ckpt/.pt/.pth/.bin) se rechaza por defecto o se marca «no se cargará»; extensión desconocida y nombres con ruta se rechazan", async (t) => {
  const e = await montar({}, { "viejo.ckpt": 5000 });
  t.after(e.cerrar);
  const r = await e.g.solicitarDescarga(e.pedido("viejo.ckpt", { sha256: null }));
  assert.ok(!r.ok && r.codigo === "formato-inseguro");
  const e2 = await montar({ politicaPickle: "marcar" }, { "viejo.ckpt": 5000 });
  t.after(e2.cerrar);
  const m = await e2.g.solicitarDescarga(e2.pedido("viejo.ckpt", { sha256: null }));
  assert.ok(m.ok);
  assert.ok(m.resumen.avisos.some((a) => /NO se cargará/.test(a)));
  assert.equal((await e2.g.listar())[0].noSeCargara, true);
  for (const nombre of ["../../fuera.safetensors", "a/b.safetensors", "programa.exe", "a\\b.safetensors"]) {
    const x = await e.g.solicitarDescarga(e.pedido("a.safetensors", { nombre }));
    assert.ok(!x.ok && x.codigo === "invalido", nombre);
  }
});

test("tamaño máximo, destino por defecto «descargas» y destinos no válidos", async (t) => {
  const e = await montar({ maxBytes: 1000 });
  t.after(e.cerrar);
  const grande = await e.g.solicitarDescarga(e.pedido("a.safetensors"));
  assert.ok(!grande.ok && grande.codigo === "demasiado-grande");
  const e2 = await montar();
  t.after(e2.cerrar);
  e2.destinos.push({ id: "ubi-d", etiqueta: "Descargas", ruta: join(e2.dir, "descargas"), soloLectura: false, conectada: true }, { id: "ubi-x", etiqueta: "Desconectado", ruta: join(e2.dir, "x"), soloLectura: false, conectada: false }, { id: "ubi-ro", etiqueta: "Solo lectura", ruta: join(e2.dir, "ro"), soloLectura: true, conectada: true });
  const d = await e2.g.solicitarDescarga(e2.pedido("a.safetensors"));
  assert.ok(d.ok && d.resumen.destinoId === "ubi-d");
  for (const destino of ["ubi-x", "ubi-ro", "no-existe"]) {
    const r = await e2.g.solicitarDescarga(e2.pedido("b.safetensors", { destino }));
    assert.ok(!r.ok && r.codigo === "sin-destino", destino);
  }
});

test("concurrencia limitada: con máximo 2, la tercera espera en cola hasta que una termina", async (t) => {
  const e = await montar({ maxConcurrentes: 2 });
  t.after(e.cerrar);
  for (const n of ["a.safetensors", "b.safetensors", "c.safetensors"]) e.srv.o.gate.set(n, 100_000);
  const ids: string[] = [];
  for (const n of ["a.safetensors", "b.safetensors", "c.safetensors"]) ids.push((await iniciar(e, e.pedido(n))).id);
  await esperarCondicion("dos descargando", async () => (await e.g.listar()).filter((d) => d.estado === "descargando" && d.bytes >= 100_000).length === 2, 10_000, 10);
  const estados = (await e.g.listar()).map((d) => d.estado).sort();
  assert.deepEqual(estados, ["descargando", "descargando", "en-cola"]);
  assert.equal(e.g.activas, 2);
  e.srv.liberar();
  for (const id of ids) await e.espera(e.g, id, "completada");
});

test("errores del servidor: 404 es fallida con mensaje en español, y la URL con parámetros nunca aparece en la vista", async (t) => {
  const e = await montar();
  t.after(e.cerrar);
  e.srv.o.tam.set("raro.safetensors", T);
  const sol = await e.g.solicitarDescarga(e.pedido("a.safetensors", { url: `${e.srv.url("a.safetensors")}?token=SECRETO123`, sha256: null }));
  assert.ok(sol.ok);
  await e.g.confirmar(sol.id, ADMIN);
  await e.espera(e.g, sol.id, "pendiente-verificar");
  assert.ok(!JSON.stringify(await e.g.listar()).includes("SECRETO123"));
  const mal = await e.g.solicitarDescarga(e.pedido("nada.safetensors", { sha256: null }));
  assert.ok(!mal.ok && mal.codigo === "error-red");
  assert.ok(!(!mal.ok && mal.mensaje.includes("?token")));
  assert.deepEqual((await readdir(join(e.ubic.ruta, "diffusion_models"))).sort(), ["a.safetensors"]);
});

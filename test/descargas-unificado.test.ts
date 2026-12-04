// Pruebas del NÚCLEO ÚNICO de descargas (lib/descargas/nucleo.ts) con sus dos fachadas: el DownloadManager del catálogo de modelos y el
// gestor de descargas del laboratorio. Servidor HTTP local real (127.0.0.1; nada sale a internet), esperas por condición.
// Cubre: una descarga pedida por las dos vías = una sola petición GET y un solo archivo; límite de concurrencia global compartido;
// reanudación tras un reinicio con un único almacén; token de Hugging Face solo a sus hosts y ausente de vistas, errores y estado;
// el archivo final existente (LoRA incluido) nunca se sobrescribe.
import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdir, mkdtemp, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { ModelEntry } from "../lib/contracts.ts";
import { crearNucleo, type Nucleo } from "../lib/descargas/nucleo.ts";
import { createContext } from "../lib/models/context.ts";
import { defaultEnv, loadCatalog } from "../lib/models/env.ts";
import { repair } from "../lib/models/state.ts";
import { crearGestorDescargas, type GestorDescargas } from "../lib/lab/modelos/gestor-descargas.ts";
import type { PedidoDescarga } from "../lib/lab/modelos/descargas.ts";
import { content, waitFor } from "./models-helpers.ts";

const ADMIN = { id: "u-admin", rol: "admin" };
const TOKEN = "hf_UnificadoTokenDePrueba1234567890abcdef";
const TAM = 600_000;
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const existe = (p: string) => stat(p).then(() => true, () => false);

type Peticion = { metodo: string; ruta: string; range: string | null; auth: string | null; host: string };
async function servidor(archivos: Record<string, number>) {
  const gate = new Set<string>();
  const peticiones: Peticion[] = [];
  const deny = new Map<string, number>();
  let abierta = false;
  let soltar: () => void = () => {};
  const puerta = new Promise<void>((r) => { soltar = r; });
  let enVuelo = 0, maxEnVuelo = 0;
  const srv = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? "/", "http://x");
      const range = (req.headers.range as string | undefined) ?? null;
      peticiones.push({ metodo: req.method ?? "GET", ruta: url.pathname, range, auth: req.headers.authorization ?? null, host: String(req.headers.host).replace(/:\d+$/, "") });
      if (url.pathname === "/redir") { res.writeHead(302, { Location: `http://localhost:${(srv.address() as AddressInfo).port}/files/${url.searchParams.get("to")}` }).end(); return; }
      const nombre = url.pathname.replace("/files/", "");
      const tam = archivos[nombre];
      if (!url.pathname.startsWith("/files/") || tam === undefined) { res.writeHead(404).end(); return; }
      const denegado = deny.get(nombre);
      if (denegado) { res.writeHead(denegado).end(); return; }
      const datos = content(nombre, tam);
      const etag = `"e-${nombre}"`;
      const m = range ? /^bytes=(\d+)-/.exec(range) : null;
      const ini = m ? Number(m[1]) : 0;
      if (ini >= tam) { res.writeHead(416, { "Content-Range": `bytes */${tam}` }).end(); return; }
      const cab: Record<string, string | number> = { ETag: etag, "Accept-Ranges": "bytes", "Content-Length": tam - ini, "Content-Type": "application/octet-stream" };
      if (req.method === "HEAD") { res.writeHead(200, { ...cab, "Content-Length": tam }).end(); return; }
      if (ini > 0) { cab["Content-Range"] = `bytes ${ini}-${tam - 1}/${tam}`; res.writeHead(206, cab); } else res.writeHead(200, cab);
      enVuelo++; maxEnVuelo = Math.max(maxEnVuelo, enVuelo);
      try {
        const cuerpo = datos.subarray(ini);
        let pasada = false;
        for (let i = 0; i < cuerpo.length; i += 20_000) {
          if (res.destroyed) return;
          if (gate.has(nombre) && ini === 0 && !pasada && i >= 100_000 && !abierta) { pasada = true; await puerta; }
          if (res.destroyed) return;
          res.write(cuerpo.subarray(i, i + 20_000));
          await new Promise((r) => setImmediate(r));
        }
        res.end();
      } finally { enVuelo--; }
    })().catch(() => res.destroy());
  });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  const puerto = (srv.address() as AddressInfo).port;
  return {
    puerto, peticiones, gate, deny,
    url: (n: string) => `http://127.0.0.1:${puerto}/files/${n}`,
    gets: (n: string) => peticiones.filter((p) => p.metodo === "GET" && p.ruta === `/files/${n}`),
    todas: (n: string) => peticiones.filter((p) => p.ruta === `/files/${n}`),
    get maxEnVuelo() { return maxEnVuelo; },
    get enVuelo() { return enVuelo; },
    liberar: () => { abierta = true; soltar(); },
    cerrar: () => { srv.closeAllConnections(); return new Promise<void>((r) => srv.close(() => r())); },
  };
}

const PLANTILLA = JSON.parse(await readFile(new URL("./fixtures/catalog.fixture.json", import.meta.url), "utf8"))[0] as ModelEntry;
const entrada = (id: string, srvPuerto: number, carpeta: string, archivo: string, tam = TAM): ModelEntry => ({
  ...structuredClone(PLANTILLA), id, name: id, gated: false,
  files: [{ url: `http://127.0.0.1:${srvPuerto}/files/${archivo}`, folder: carpeta, filename: archivo, sizeBytes: tam, sha256: sha(content(archivo, tam)) }],
});

async function montar(o: { conc?: number; archivos: Record<string, number>; modelos: { id: string; carpeta: string; archivo: string }[]; token?: string | null }) {
  const dir = await mkdtemp(path.join(tmpdir(), "nx-unif-"));
  const srv = await servidor(o.archivos);
  const modelsDir = path.join(dir, "models");
  const catalogFile = path.join(dir, "catalog.json");
  await writeFile(catalogFile, JSON.stringify(o.modelos.map((m) => entrada(m.id, srv.puerto, m.carpeta, m.archivo, o.archivos[m.archivo]))));
  const token = o.token === undefined ? TOKEN : o.token;
  const env = defaultEnv({
    dataDir: path.join(dir, "data"), getModelsDir: async () => modelsDir, getRegion: async () => "OTHER", getHardware: async () => null,
    getCatalog: () => loadCatalog(catalogFile), isUrlAllowed: (u) => u.protocol === "http:" && (u.hostname === "127.0.0.1" || u.hostname === "localhost"),
    isTokenHost: (u) => u.hostname === "127.0.0.1", getHfToken: async () => token, retryDelaysMs: [5], spaceMarginBytes: 1000,
  });
  const archivoEstado = path.join(dir, "data", "db", "descargas.json");
  /** Abre «el programa»: un núcleo, el contexto del catálogo y el gestor del laboratorio compartiéndolo (como en producción). */
  const abrir = () => {
    const nucleo: Nucleo = crearNucleo({ maxConcurrentes: o.conc ?? 2, archivoEstado, token: { obtener: async () => token, esHost: (u) => u.hostname === "127.0.0.1" } });
    const ctx = createContext(env, nucleo);
    const lab: GestorDescargas = crearGestorDescargas({
      archivoEstado: path.join(dir, "lab-antiguo.json"), nucleo, seccion: "laboratorio",
      destinos: async () => [{ id: "u1", etiqueta: "Modelos", ruta: modelsDir, conectada: true, soloLectura: false }],
      entorno: async () => ({ registros: [], ubicaciones: [], estados: new Map() }) as never,
      espacioLibre: async () => 10 ** 12, permitirLocalPrueba: true, retardoReintentoMs: 5, margenEspacioBytes: 1000,
    });
    return { nucleo, ctx, lab };
  };
  const pedido = (archivo: string, tipo = "modelo-base", extra: Partial<PedidoDescarga> = {}): PedidoDescarga => ({
    url: srv.url(archivo), nombre: archivo, tipo, origen: "Servidor de pruebas local", solicitante: ADMIN, sha256: sha(content(archivo, o.archivos[archivo] ?? TAM)), ...extra,
  });
  const ruta = (carpeta: string, archivo: string) => path.join(modelsDir, carpeta, archivo);
  const modelo = (id: string) => loadCatalog(catalogFile).find((m) => m.id === id)!;
  return { dir, srv, env, modelsDir, archivoEstado, abrir, pedido, ruta, modelo, cerrar: () => srv.cerrar(), ...abrir() };
}
const parte = (p: string, min: number) => async () => ((await stat(p).catch(() => null))?.size ?? 0) >= min;

test("la misma descarga pedida por el catálogo y por el laboratorio es UNA sola: un GET, ningún HEAD y un archivo", async (t) => {
  const e = await montar({ archivos: { "uni-a.safetensors": TAM }, modelos: [{ id: "uni-a", carpeta: "diffusion_models", archivo: "uni-a.safetensors" }] });
  t.after(async () => { await e.nucleo.detener(); await e.cerrar(); });
  e.srv.gate.add("uni-a.safetensors");
  const destino = e.ruta("diffusion_models", "uni-a.safetensors");
  await e.ctx.manager.start(e.modelo("uni-a"));
  await waitFor(parte(`${destino}.part`, 100_000), "descarga del catálogo en curso");
  // El laboratorio pide el mismo archivo (misma URL, hash y destino): se rechaza como duplicado SIN consultar al servidor.
  const lab = await e.lab.solicitarDescarga(e.pedido("uni-a.safetensors"));
  assert.ok(!lab.ok && lab.codigo === "duplicado-en-curso", JSON.stringify(lab));
  assert.match(!lab.ok ? lab.mensaje : "", /catálogo de modelos/);
  e.srv.liberar();
  await e.ctx.manager.idle();
  assert.equal((await e.ctx.manager.get("uni-a"))?.state, "done");
  assert.equal(e.srv.gets("uni-a.safetensors").length, 1, "un solo GET");
  assert.equal(e.srv.todas("uni-a.safetensors").length, 1, "ni siquiera un HEAD del laboratorio");
  assert.deepEqual(await readFile(destino), content("uni-a.safetensors", TAM));
  assert.deepEqual(await readdir(path.dirname(destino)), ["uni-a.safetensors"], "ni .part ni .lock");
});

test("al revés: lo que el laboratorio tiene pendiente de confirmar no lo duplica el catálogo; ya en marcha, el catálogo se une a la misma transferencia", async (t) => {
  const e = await montar({ archivos: { "uni-b.safetensors": TAM, "uni-c.safetensors": TAM }, modelos: [{ id: "uni-b", carpeta: "diffusion_models", archivo: "uni-b.safetensors" }, { id: "uni-c", carpeta: "diffusion_models", archivo: "uni-c.safetensors" }] });
  t.after(async () => { await e.nucleo.detener(); await e.cerrar(); });
  // 1) Esperando confirmación: el catálogo no puede saltársela.
  const sol = await e.lab.solicitarDescarga(e.pedido("uni-b.safetensors"));
  assert.ok(sol.ok);
  await e.ctx.manager.start(e.modelo("uni-b"));
  await e.ctx.manager.idle();
  const job = await e.ctx.manager.get("uni-b");
  assert.equal(job?.state, "failed");
  assert.match(job?.error ?? "", /esperando confirmación/);
  assert.equal(e.srv.gets("uni-b.safetensors").length, 0);
  assert.ok((await e.lab.confirmar(sol.id, ADMIN)).ok);
  await waitFor(async () => (await e.lab.obtener(sol.id))?.estado === "completada", "laboratorio completada");
  assert.equal(e.srv.gets("uni-b.safetensors").length, 1);
  // 2) En marcha: el catálogo se une; una sola petición y los dos terminan.
  e.srv.gate.add("uni-c.safetensors");
  const sol2 = await e.lab.solicitarDescarga(e.pedido("uni-c.safetensors"));
  assert.ok(sol2.ok);
  await e.lab.confirmar(sol2.id, ADMIN);
  await waitFor(parte(`${e.ruta("diffusion_models", "uni-c.safetensors")}.part`, 100_000), "laboratorio descargando");
  await e.ctx.manager.start(e.modelo("uni-c"));
  e.srv.liberar();
  await e.ctx.manager.idle();
  await waitFor(async () => (await e.lab.obtener(sol2.id))?.estado === "completada", "laboratorio completada (2)");
  assert.equal((await e.ctx.manager.get("uni-c"))?.state, "done");
  assert.equal(e.srv.gets("uni-c.safetensors").length, 1, "una sola petición para las dos vías");
  assert.deepEqual(await readFile(e.ruta("diffusion_models", "uni-c.safetensors")), content("uni-c.safetensors", TAM));
});

test("la concurrencia global (2) se respeta entre las dos vías: nunca hay más de 2 descargas a la vez en el servidor", async (t) => {
  const nombres = ["g1.safetensors", "g2.safetensors", "g3.safetensors", "g4.safetensors"];
  const e = await montar({ conc: 2, archivos: Object.fromEntries(nombres.map((n) => [n, TAM])), modelos: nombres.slice(0, 2).map((n) => ({ id: n.slice(0, 2), carpeta: "diffusion_models", archivo: n })) });
  t.after(async () => { await e.nucleo.detener(); await e.cerrar(); });
  for (const n of nombres) e.srv.gate.add(n);
  await e.ctx.manager.start(e.modelo("g1"));
  await e.ctx.manager.start(e.modelo("g2"));
  const ids: string[] = [];
  for (const n of nombres.slice(2)) { const r = await e.lab.solicitarDescarga(e.pedido(n)); assert.ok(r.ok); ids.push(r.id); await e.lab.confirmar(r.id, ADMIN); }
  await waitFor(() => e.srv.enVuelo === 2 && e.nucleo.activas === 2, "dos descargas en vuelo (catálogo + laboratorio comparten el límite)");
  await new Promise((r) => setTimeout(r, 150)); // margen para que una tercera, si el límite fallara, llegara a empezar
  assert.equal(e.srv.enVuelo, 2);
  assert.equal(e.nucleo.activas, 2);
  assert.equal(e.nucleo.listar().filter((x) => x.estado === "en-cola").length, 2);
  e.srv.liberar();
  await e.ctx.manager.idle();
  for (const id of ids) await waitFor(async () => (await e.lab.obtener(id))?.estado === "completada", `laboratorio ${id} completada`);
  assert.ok(e.srv.maxEnVuelo <= 2, `máximo simultáneo observado: ${e.srv.maxEnVuelo}`);
  for (const n of nombres) assert.equal(e.srv.gets(n).length, 1, n);
});

test("reanudación tras reiniciar: un solo almacén (secciones «modelos» y «laboratorio»), un registro por archivo y Range al continuar", async (t) => {
  const e = await montar({ archivos: { "r-modelo.safetensors": TAM, "r-lab.safetensors": TAM }, modelos: [{ id: "r-modelo", carpeta: "diffusion_models", archivo: "r-modelo.safetensors" }] });
  t.after(async () => { await e.cerrar(); });
  e.srv.gate.add("r-modelo.safetensors"); e.srv.gate.add("r-lab.safetensors");
  await e.ctx.manager.start(e.modelo("r-modelo"));
  const sol = await e.lab.solicitarDescarga(e.pedido("r-lab.safetensors"));
  assert.ok(sol.ok);
  await e.lab.confirmar(sol.id, ADMIN);
  const pm = `${e.ruta("diffusion_models", "r-modelo.safetensors")}.part`, pl = `${e.ruta("diffusion_models", "r-lab.safetensors")}.part`;
  await waitFor(async () => (await parte(pm, 100_000)()) && (await parte(pl, 100_000)()), "las dos descargas a medias");
  await waitFor(async () => { const t = await readFile(e.archivoEstado, "utf8").catch(() => ""); return t.includes('"laboratorio"') && t.includes('"modelos"') && t.includes('"descargando"'); }, "estado guardado");
  // «Caída»: otro proceso abre el mismo almacén mientras el primero sigue vivo.
  const b = e.abrir();
  assert.equal((await b.ctx.manager.get("r-modelo"))?.state, "paused");
  const vlab = await b.lab.listar();
  assert.equal(vlab.length, 1, "un solo registro del laboratorio");
  assert.equal(vlab[0]!.estado, "pausada");
  const disco = JSON.parse(await readFile(e.archivoEstado, "utf8")) as { secciones: Record<string, { jobs?: unknown[]; registros?: unknown[] }> };
  assert.deepEqual(Object.keys(disco.secciones).sort(), ["laboratorio", "modelos"], "un único archivo con una sección por vía");
  assert.equal(disco.secciones.modelos!.jobs!.length, 1);
  assert.equal(disco.secciones.laboratorio!.registros!.length, 1);
  await e.nucleo.detener(); // el primero se cierra de forma ordenada
  e.srv.liberar();
  await b.ctx.manager.resume("r-modelo");
  assert.ok((await b.lab.reanudar(sol.id, ADMIN)).ok);
  await b.ctx.manager.idle();
  await waitFor(async () => (await b.lab.obtener(sol.id))?.estado === "completada", "laboratorio completada tras reiniciar");
  assert.equal((await b.ctx.manager.get("r-modelo"))?.state, "done");
  for (const n of ["r-modelo.safetensors", "r-lab.safetensors"]) {
    assert.equal(e.srv.gets(n).filter((g) => g.range).length, 1, `${n}: una sola petición con Range`);
    assert.deepEqual(await readFile(e.ruta("diffusion_models", n)), content(n, TAM));
  }
  assert.deepEqual((await readdir(path.join(e.modelsDir, "diffusion_models"))).sort(), ["r-lab.safetensors", "r-modelo.safetensors"]);
  assert.equal((await b.lab.listar()).length, 1);
  await b.nucleo.detener();
});

test("token de Hugging Face: solo viaja al host permitido (también en cada salto), nunca en HEAD ni a la CDN, y no aparece en vistas, errores ni estado", async (t) => {
  const e = await montar({ archivos: { "t-modelo.safetensors": 100_000, "t-lab.safetensors": 100_000, "t-negado.safetensors": 100_000 }, modelos: [{ id: "t-modelo", carpeta: "diffusion_models", archivo: "t-modelo.safetensors" }] });
  t.after(async () => { await e.nucleo.detener(); await e.cerrar(); });
  // Catálogo: la petición inicial lleva el token; el salto a «localhost» (otra CDN) no.
  const m = structuredClone(e.modelo("t-modelo"));
  m.files[0]!.url = `http://127.0.0.1:${e.srv.puerto}/redir?to=t-modelo.safetensors`;
  await e.ctx.manager.start(m);
  await e.ctx.manager.idle();
  assert.equal((await e.ctx.manager.get("t-modelo"))?.state, "done");
  assert.equal(e.srv.peticiones.find((p) => p.ruta === "/redir")?.auth, `Bearer ${TOKEN}`);
  assert.equal(e.srv.peticiones.find((p) => p.ruta === "/files/t-modelo.safetensors")?.auth, null);
  // Laboratorio (usa el token del núcleo): igual; y el sondeo HEAD nunca lo lleva.
  const sol = await e.lab.solicitarDescarga(e.pedido("t-lab.safetensors", "vae", { url: `http://127.0.0.1:${e.srv.puerto}/redir?to=t-lab.safetensors` }));
  assert.ok(sol.ok, JSON.stringify(sol));
  await e.lab.confirmar(sol.ok ? sol.id : "", ADMIN);
  await waitFor(async () => (await e.lab.obtener(sol.ok ? sol.id : ""))?.estado === "completada", "laboratorio con redirección");
  for (const p of e.srv.peticiones.filter((x) => x.metodo === "HEAD")) assert.equal(p.auth, null, "HEAD sin token");
  assert.ok(e.srv.peticiones.some((p) => p.ruta === "/redir" && p.metodo === "GET" && p.auth === `Bearer ${TOKEN}`));
  assert.equal(e.srv.peticiones.find((p) => p.ruta === "/files/t-lab.safetensors" && p.metodo === "GET")?.auth, null);
  // Errores: el rechazo del servidor no deja rastro del token ni de parámetros de la URL.
  e.srv.deny.set("t-negado.safetensors", 403);
  const ped = e.pedido("t-negado.safetensors", "modelo-base", { sha256: null });
  const neg = await e.lab.solicitarDescarga({ ...ped, url: `${ped.url}?access_token=${TOKEN}` });
  assert.ok(!neg.ok);
  assert.ok(!JSON.stringify(neg).includes(TOKEN));
  const cat = structuredClone(e.modelo("t-modelo")); cat.id = "t-negado"; cat.files[0]!.url = `${e.srv.url("t-negado.safetensors")}?access_token=${TOKEN}`; cat.files[0]!.filename = "t-negado.safetensors";
  await e.ctx.manager.start(cat);
  await e.ctx.manager.idle();
  const falla = await e.ctx.manager.get("t-negado");
  assert.equal(falla?.state, "failed");
  const todo = JSON.stringify([falla, await e.lab.listar(), await e.ctx.manager.list(), e.nucleo.listar()]) + await readFile(e.archivoEstado, "utf8");
  assert.ok(!todo.includes(TOKEN), "el token no aparece en vistas, errores ni estado guardado");
  assert.ok(!todo.includes("access_token"), "los parámetros de la URL tampoco");
});

test("el archivo final existente nunca se sobrescribe, borra ni mueve (LoRA incluido): catálogo, reparación y laboratorio", async (t) => {
  const e = await montar({ archivos: { "lora-uno.safetensors": TAM, "carrera.safetensors": TAM }, modelos: [{ id: "lora-uno", carpeta: "loras", archivo: "lora-uno.safetensors" }, { id: "carrera", carpeta: "diffusion_models", archivo: "carrera.safetensors" }] });
  t.after(async () => { await e.nucleo.detener(); await e.cerrar(); });
  const mio = Buffer.from("MI LORA ENTRENADO: no tocar");
  const lora = e.ruta("loras", "lora-uno.safetensors");
  await mkdir(path.dirname(lora), { recursive: true });
  await writeFile(lora, mio);
  // Catálogo: no lo sustituye; la reparación tampoco lo borra.
  await e.ctx.manager.start(e.modelo("lora-uno"));
  await e.ctx.manager.idle();
  assert.equal((await e.ctx.manager.get("lora-uno"))?.state, "failed");
  assert.match((await e.ctx.manager.get("lora-uno"))?.error ?? "", /No se sobrescribe/);
  await repair(e.modelo("lora-uno"), e.ctx);
  await e.ctx.manager.idle();
  assert.deepEqual(await readFile(lora), mio);
  // Laboratorio: se rechaza antes de descargar.
  const lab = await e.lab.solicitarDescarga(e.pedido("lora-uno.safetensors", "lora"));
  assert.ok(!lab.ok && lab.codigo === "ya-existe", JSON.stringify(lab));
  assert.deepEqual(await readFile(lora), mio);
  assert.equal(e.srv.gets("lora-uno.safetensors").length, 0, "no se pidió nada al servidor");
  // Carrera: el archivo aparece MIENTRAS se descarga; al final no se sustituye (enlace duro: falla si existe).
  e.srv.gate.add("carrera.safetensors");
  const dest = e.ruta("diffusion_models", "carrera.safetensors");
  await e.ctx.manager.start(e.modelo("carrera"));
  await waitFor(parte(`${dest}.part`, 100_000), "descarga en curso");
  await writeFile(dest, mio);
  e.srv.liberar();
  await e.ctx.manager.idle();
  assert.equal((await e.ctx.manager.get("carrera"))?.state, "failed");
  assert.deepEqual(await readFile(dest), mio, "el archivo que apareció sigue intacto");
  assert.equal(await existe(`${dest}.lock`), false, "el cerrojo se libera");
});

test("el cerrojo entre procesos impide dos descargas del mismo destino y se recupera si el proceso murió", async (t) => {
  const e = await montar({ archivos: { "lock.safetensors": TAM }, modelos: [{ id: "lock", carpeta: "diffusion_models", archivo: "lock.safetensors" }] });
  t.after(async () => { await e.nucleo.detener(); await e.cerrar(); });
  const dest = e.ruta("diffusion_models", "lock.safetensors");
  await mkdir(path.dirname(dest), { recursive: true });
  await writeFile(`${dest}.lock`, `${process.ppid}:otra-copia`); // proceso vivo distinto (el padre de las pruebas)
  await e.ctx.manager.start(e.modelo("lock"));
  await e.ctx.manager.idle();
  assert.equal((await e.ctx.manager.get("lock"))?.state, "failed");
  assert.match((await e.ctx.manager.get("lock"))?.error ?? "", /Otra copia de la aplicación/);
  assert.equal(e.srv.gets("lock.safetensors").length, 0);
  await writeFile(`${dest}.lock`, "2147483646:muerto"); // pid inexistente: cerrojo huérfano
  await e.ctx.manager.start(e.modelo("lock"));
  await e.ctx.manager.idle();
  assert.equal((await e.ctx.manager.get("lock"))?.state, "done");
  assert.deepEqual(await readFile(dest), content("lock.safetensors", TAM));
});

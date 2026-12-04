// Pruebas SIMULADAS de interrupción de la biblioteca de workflows: se corta el proceso (excepción) en CADA escritura de
// cada operación, se "reinicia" con una biblioteca nueva sobre los mismos datos y se comprueba que recuperar() deja
// todo consistente y que la operación quedó entera o no quedó (nunca a medias). Almacenes en memoria y una prueba con
// carpeta real en disco. No usan ComfyUI, GPU ni Windows.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  crearAlmacenMemoria, crearBiblioteca, crearDirectorioArchivos,
  type Actor, type Almacen, type Archivos, type Biblioteca, type Fila, type VersionFila, type WorkflowFila,
} from "../../lib/lab/workflows/biblioteca.ts";

const ana: Actor = { id: "ana", role: "user" };
const admin: Actor = { id: "root", role: "admin" };
const FECHA = () => new Date("2026-12-03T10:00:00Z");

function grafo(seed = 1): Record<string, unknown> {
  return {
    "1": { class_type: "CheckpointLoaderSimple", inputs: { ckpt_name: "a.safetensors" } },
    "2": { class_type: "CLIPTextEncode", inputs: { text: "un gato", clip: ["1", 1] } },
    "3": { class_type: "KSampler", inputs: { model: ["1", 0], positive: ["2", 0], negative: ["2", 0], seed } },
    "4": { class_type: "SaveImage", inputs: { images: ["3", 0], filename_prefix: "s" } },
  };
}

class Corte extends Error { constructor() { super("corte simulado"); } }

type Datos = { workflows: Almacen<WorkflowFila>; versiones: Almacen<VersionFila>; ficheros: Map<string, string>; archivos: Archivos };
function datosNuevos(): Datos {
  const ficheros = new Map<string, string>();
  const archivos: Archivos = {
    async escribir(n, t) { if (!ficheros.has(n)) ficheros.set(n, t); },
    async leer(n) { return ficheros.get(n) ?? null; },
    async borrar(n) { ficheros.delete(n); },
    async listar() { return [...ficheros.keys()]; },
  };
  return { workflows: crearAlmacenMemoria<WorkflowFila>(), versiones: crearAlmacenMemoria<VersionFila>(), ficheros, archivos };
}

// Envuelve los almacenes: cuenta cada escritura y lanza Corte justo ANTES de la escritura número `cortarEn` (que no ocurre).
function conCortes(d: Datos, cortarEn: number) {
  const estado = { escrituras: 0 };
  const paso = () => { estado.escrituras++; if (estado.escrituras === cortarEn) throw new Corte(); };
  const envolver = <T extends Fila>(a: Almacen<T>): Almacen<T> => ({
    list: () => a.list(), get: (id) => a.get(id),
    async insert(x) { paso(); return a.insert(x); },
    async update(id, p) { paso(); return a.update(id, p); },
    async remove(id) { paso(); return a.remove(id); },
  });
  const archivos: Archivos = {
    async escribir(n, t) { paso(); return d.archivos.escribir(n, t); },
    leer: (n) => d.archivos.leer(n),
    async borrar(n) { paso(); return d.archivos.borrar(n); },
    listar: () => d.archivos.listar!(),
  };
  return { estado, deps: { workflows: envolver(d.workflows), versiones: envolver(d.versiones), archivos, ahora: FECHA } };
}

const biblio = (d: Datos): Biblioteca => crearBiblioteca({ workflows: d.workflows, versiones: d.versiones, archivos: d.archivos, ahora: FECHA });

// Estado visible (sin ids internos), con el contenido leído de cada versión.
async function foto(b: Biblioteca) {
  const out = [];
  for (const w of (await b.listar(admin)).sort((x, y) => x.nombre.localeCompare(y.nombre))) {
    const versiones = await b.versiones(admin, w.id);
    out.push({
      nombre: w.nombre, estado: w.estado ?? "listo", versionActual: w.versionActual, hashActual: w.hashActual, activo: w.activo,
      versiones: await Promise.all(versiones.map(async (v) => ({ numero: v.numero, hash: v.hash, restauradaDe: v.restauradaDe, contenido: await b.leerContenido(admin, w.id, v.numero) }))),
    });
  }
  return out;
}

// Invariantes tras recuperar: sin intenciones ni pendientes, versión actual existente y legible, hash coherente,
// números 1..n sin huecos ni repetidos, ninguna versión huérfana ni archivo sin uso.
async function comprobarInvariantes(d: Datos) {
  const filas = await d.workflows.list();
  const versiones = await d.versiones.list();
  for (const w of filas) {
    assert.ok(!w.intencion, `intención sin terminar en ${w.nombre}`);
    assert.ok(w.estado === undefined || w.estado === "listo", `estado ${w.estado} en ${w.nombre}`);
    const propias = versiones.filter((v) => v.workflowId === w.id).map((v) => v.numero).sort((a, b) => a - b);
    assert.deepEqual(propias, propias.map((_, i) => i + 1), `numeración de ${w.nombre}`);
    const actual = versiones.find((v) => v.workflowId === w.id && v.numero === w.versionActual);
    assert.ok(actual, `${w.nombre} sin su versión actual`);
    assert.equal(actual.hash, w.hashActual);
    assert.ok(d.ficheros.has(actual.archivo), "archivo de la versión actual");
  }
  const ids = new Set(filas.map((w) => w.id));
  assert.ok(versiones.every((v) => ids.has(v.workflowId)), "versión huérfana");
  const usados = new Set(versiones.map((v) => v.archivo));
  assert.deepEqual([...d.ficheros.keys()].filter((n) => !usados.has(n)), [], "archivo huérfano");
}

type Escenario = { nombre: string; preparar: (b: Biblioteca) => Promise<string | null>; operar: (b: Biblioteca, id: string | null) => Promise<unknown> };
const ESCENARIOS: Escenario[] = [
  { nombre: "importar", preparar: async () => null, operar: (b) => b.importar(ana, { contenido: grafo(), nombre: "W" }) },
  {
    nombre: "guardarVersion",
    preparar: async (b) => (await b.importar(ana, { contenido: grafo(), nombre: "W" })).workflow.id,
    operar: (b, id) => b.guardarVersion(ana, id!, grafo(2), "semilla 2"),
  },
  {
    nombre: "restaurar",
    preparar: async (b) => { const id = (await b.importar(ana, { contenido: grafo(), nombre: "W" })).workflow.id; await b.guardarVersion(ana, id, grafo(2)); return id; },
    operar: (b, id) => b.restaurar(ana, id!, 1),
  },
  {
    nombre: "eliminar",
    preparar: async (b) => {
      const id = (await b.importar(ana, { contenido: grafo(), nombre: "W" })).workflow.id;
      await b.guardarVersion(ana, id, grafo(2));
      await b.importar(ana, { contenido: grafo(3), nombre: "Otro" }); // otro workflow que debe sobrevivir intacto
      return id;
    },
    operar: (b, id) => b.eliminar(ana, id!),
  },
];

for (const esc of ESCENARIOS) {
  test(`interrupción en cada escritura de ${esc.nombre}: queda entero o no queda, y sin restos`, async () => {
    // Referencias: estado antes y después de la operación completa, y número de escrituras que hace.
    const ref = datosNuevos();
    const id0 = await esc.preparar(biblio(ref));
    const antes = await foto(biblio(ref));
    const medida = conCortes(ref, Number.POSITIVE_INFINITY);
    await esc.operar(crearBiblioteca(medida.deps), id0);
    const despues = await foto(biblio(ref));
    const total = medida.estado.escrituras;
    assert.ok(total >= 3, `${esc.nombre} hace ${total} escrituras`);

    const resultados = new Set<string>();
    for (let n = 1; n <= total; n++) {
      const d = datosNuevos();
      const id = await esc.preparar(biblio(d));
      const { deps } = conCortes(d, n);
      await assert.rejects(esc.operar(crearBiblioteca(deps), id), Corte, `corte en escritura ${n}`);
      // "Reinicio": biblioteca nueva sobre los mismos datos.
      const b = biblio(d);
      await b.recuperar();
      await comprobarInvariantes(d);
      const ahora = await foto(b);
      const igualAntes = JSON.stringify(ahora) === JSON.stringify(antes);
      const igualDespues = JSON.stringify(ahora) === JSON.stringify(despues);
      assert.ok(igualAntes || igualDespues, `corte en escritura ${n} de ${esc.nombre}: estado intermedio visible\n${JSON.stringify(ahora)}`);
      resultados.add(igualDespues ? "despues" : "antes");
      // Una segunda recuperación no cambia nada (idempotente).
      const inf2 = await b.recuperar();
      assert.deepEqual([inf2.completados, inf2.descartados, inf2.eliminados, inf2.danados, inf2.versionesHuerfanas, inf2.archivosHuerfanos], [[], [], [], [], 0, 0]);
    }
    // Hay cortes que se deshacen y otros que se completan: la recuperación hace las dos cosas.
    assert.ok(resultados.has("despues"), "ningún corte se completó hacia delante");
  });
}

test("sin recuperar(): el primer acceso al workflow termina la versión interrumpida", async () => {
  const d = datosNuevos();
  const id = (await biblio(d).importar(ana, { contenido: grafo(), nombre: "W" })).workflow.id;
  // Corte justo después de escribir la fila de versión (archivo=1, intención=2, versión=3, aplicar=4).
  const { deps } = conCortes(d, 4);
  await assert.rejects(crearBiblioteca(deps).guardarVersion(ana, id, grafo(9)), Corte);
  const b = biblio(d);
  const w = await b.obtener(ana, id);
  assert.equal(w.versionActual, 2);
  assert.equal(((await b.leerContenido(ana, id)) as any)["3"].inputs.seed, 9);
  // La siguiente versión es la 3, no otra 2.
  assert.equal((await b.guardarVersion(ana, id, grafo(10))).version.numero, 3);
  await comprobarInvariantes(d);
});

test("una importación cortada antes de su versión no aparece en el listado ni bloquea reimportar", async () => {
  const d = datosNuevos();
  const { deps } = conCortes(d, 3); // archivo=1, fila pendiente=2, versión=3 (cortada)
  await assert.rejects(crearBiblioteca(deps).importar(ana, { contenido: grafo(), nombre: "W" }), Corte);
  const b = biblio(d);
  assert.equal((await b.listar(ana)).length, 0, "un pendiente nunca se lista");
  const inf = await b.recuperar();
  assert.equal(inf.completados.length, 1, "el archivo estaba escrito: se completa");
  assert.equal((await b.listar(ana)).length, 1);
  const r = await b.importar(ana, { contenido: grafo(), nombre: "W" });
  assert.equal(r.duplicado, true);
});

test("datos antiguos: fila sin ninguna versión se marca dañada, no se borra y se puede eliminar", async () => {
  const d = datosNuevos();
  const b = biblio(d);
  const { workflow } = await b.importar(ana, { contenido: grafo(), nombre: "Viejo" });
  // Simula el fallo de la versión anterior del código: fila sin estado y sin versión.
  for (const v of await d.versiones.list()) await d.versiones.remove(v.id);
  await d.workflows.update(workflow.id, { estado: undefined });
  const inf = await b.recuperar();
  assert.deepEqual(inf.danados, [workflow.id]);
  assert.equal(inf.archivosHuerfanos, 1);
  const visto = await b.obtener(ana, workflow.id);
  assert.equal(visto.estado, "danado");
  await assert.rejects(b.leerContenido(ana, workflow.id), /interrupción/);
  await assert.rejects(b.guardarVersion(ana, workflow.id, grafo(2)), /interrupción/);
  await assert.rejects(b.activar(ana, workflow.id, true), /interrupción/);
  await b.eliminar(ana, workflow.id);
  assert.equal((await d.workflows.list()).length, 0);
});

test("versiones duplicadas o huérfanas de datos antiguos se limpian", async () => {
  const d = datosNuevos();
  const b = biblio(d);
  const { workflow } = await b.importar(ana, { contenido: grafo(), nombre: "W" });
  const [v1] = await d.versiones.list();
  const { id: _id, ...copia } = v1;
  await d.versiones.insert({ ...copia, createdAt: "2026-12-04T00:00:00Z" });
  await d.versiones.insert({ ...copia, workflowId: "no-existe" });
  const inf = await b.recuperar();
  assert.equal(inf.versionesDuplicadas, 1);
  assert.equal(inf.versionesHuerfanas, 1);
  assert.equal((await b.versiones(ana, workflow.id)).length, 1);
  await comprobarInvariantes(d);
});

test("guardados simultáneos sobre el mismo workflow: números únicos y consecutivos", async () => {
  const d = datosNuevos();
  const b = biblio(d);
  const id = (await b.importar(ana, { contenido: grafo(), nombre: "W" })).workflow.id;
  const rs = await Promise.all(Array.from({ length: 10 }, (_, i) => b.guardarVersion(ana, id, grafo(100 + i))));
  assert.deepEqual(rs.map((r) => r.version.numero).sort((a, b) => a - b), [2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  assert.equal((await b.obtener(ana, id)).versionActual, 11);
  await comprobarInvariantes(d);
});

test("importaciones simultáneas del mismo contenido: una sola fila", async () => {
  const d = datosNuevos();
  const b = biblio(d);
  const rs = await Promise.all(Array.from({ length: 6 }, () => b.importar(ana, { contenido: grafo(), nombre: "W" })));
  assert.equal(rs.filter((r) => !r.duplicado).length, 1);
  assert.equal((await d.workflows.list()).length, 1);
});

test("carpeta real: listar solo ve nombres por hash y recuperar borra el archivo de una importación descartada", async () => {
  const dir = await mkdtemp(join(tmpdir(), "wf-persist-"));
  const archivos = crearDirectorioArchivos(dir);
  await writeFile(join(dir, "nota.txt"), "no es un workflow");
  const d: Datos = { ...datosNuevos(), archivos, ficheros: new Map() };
  const b = biblio(d);
  await b.importar(ana, { contenido: grafo(), nombre: "W" });
  // Archivo escrito por un corte tras el paso 1 de otra importación (sin fila que lo use).
  await archivos.escribir("a".repeat(64) + ".json", "{}");
  assert.equal((await archivos.listar!()).length, 2);
  const inf = await b.recuperar();
  assert.equal(inf.archivosHuerfanos, 1);
  assert.deepEqual((await readdir(dir)).sort(), [...(await archivos.listar!()), "nota.txt"].sort());
  assert.equal((await archivos.listar!()).length, 1);
});

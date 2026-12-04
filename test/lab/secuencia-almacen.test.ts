// Secuencia cinematográfica — almacén por usuario, operaciones de escena, validación y planificación. REAL: disco temporal.
// SIMULADO: el «asistente local» es una función falsa (no hay modelo de lenguaje aquí).
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { agregarVersion, crear, eliminarSecuencia, leer, leerVersion, listar, modificar, rutaArchivo, versionDeEscena } from "../../lib/lab/secuencia/almacen.ts";
import * as E from "../../lib/lab/secuencia/escenas.ts";
import { planificar, planificarPorReglas, escenasExplicitas } from "../../lib/lab/secuencia/planificar.ts";
import { guiaVacia, validarGuia, validarParamsImagenes, validarParamsMejora } from "../../lib/lab/secuencia/tipos.ts";
import { promptDeEscena, semillaEscena } from "../../lib/lab/secuencia/guia.ts";
import { pngUnico } from "./ayudantes/secuencia-fake.ts";

const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const con7 = async () => {
  const datos = await mkdtemp(join(tmpdir(), "nx-sqa-"));
  const prompts = planificarPorReglas("Un faro en la tormenta", 7).prompts;
  const s = await crear(datos, "ana", { titulo: "El faro", escenas: prompts.map((p) => E.escenaNueva(p)) });
  await modificar(datos, "ana", s.id, (x) => E.renumerar(x));
  return { datos, s: (await leer(datos, "ana", s.id))! };
};

test("almacén: cada usuario ve solo lo suyo; lo ajeno no existe ni listando ni leyendo ni escribiendo", async () => {
  const { datos, s } = await con7();
  assert.equal(await leer(datos, "beto", s.id), null);
  assert.deepEqual(await listar(datos, "beto"), []);
  assert.equal((await listar(datos, "ana")).length, 1);
  assert.equal(await modificar(datos, "beto", s.id, () => 1), null);
  assert.equal(await eliminarSecuencia(datos, "beto", s.id), false);
  assert.ok(await leer(datos, "ana", s.id));
  assert.equal(await leer(datos, "ana", "../../etc"), null, "un id con ruta no se resuelve");
  assert.throws(() => rutaArchivo(datos, "ana", s.id, "../../secuencia.json"));
});

test("almacén: las versiones nunca se sobrescriben, son concurrentes sin pérdida y el sha256 coincide con el archivo", async () => {
  const { datos, s } = await con7();
  const e = s.escenas[0];
  const bytes = Array.from({ length: 6 }, () => pngUnico());
  const vs = await Promise.all(bytes.map((b) => agregarVersion(datos, "ana", s.id, e.id, b, { calidad: "Normal", origen: "generada", semilla: 1, modelo: "m", loras: [] }, (x) => E.fijarEstado(x, "lista"))));
  assert.deepEqual(vs.map((v) => v!.n).sort((a, b) => a - b), [1, 2, 3, 4, 5, 6]);
  const f = (await leer(datos, "ana", s.id))!.escenas[0];
  assert.equal(f.versiones.length, 6);
  for (const v of f.versiones) {
    const l = await leerVersion(datos, "ana", s.id, f, v.n);
    assert.equal(sha(l!.bytes), v.sha256);
    assert.equal(createHash("sha256").update(await readFile(rutaArchivo(datos, "ana", s.id, v.archivo))).digest("hex"), v.sha256);
  }
  assert.equal(await agregarVersion(datos, "ana", s.id, "no-existe", pngUnico(), { calidad: "Normal", origen: "generada", semilla: 1, modelo: null, loras: [] }), null);
  assert.equal(await agregarVersion(datos, "ana", s.id, e.id, new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]), { calidad: "Normal", origen: "generada", semilla: 1, modelo: null, loras: [] }).catch(() => "rechazada"), "rechazada", "un archivo que no es imagen se rechaza");
});

test("escenas: mover, insertar, duplicar orden, eliminar (los archivos se conservan) y aprobar solo con imagen lista", async () => {
  const { datos, s } = await con7();
  const ids = s.escenas.map((e) => e.id);
  assert.equal(s.escenas.length, 7);
  await assert.rejects(modificar(datos, "ana", s.id, (x) => E.aprobar(x, ids[0], true)), /imagen lista/);
  await agregarVersion(datos, "ana", s.id, ids[0], pngUnico(), { calidad: "Normal", origen: "generada", semilla: 1, modelo: null, loras: [] }, (x) => E.fijarEstado(x, "lista"));
  await modificar(datos, "ana", s.id, (x) => E.aprobar(x, ids[0], true));
  let cur = (await leer(datos, "ana", s.id))!;
  assert.equal(cur.escenas[0].estado, "aprobada");
  await assert.rejects(modificar(datos, "ana", s.id, (x) => E.fijarPrompt(x, ids[0], "otro")), /aprobada/);
  await modificar(datos, "ana", s.id, (x) => E.mover(x, ids[0], "abajo"));
  cur = (await leer(datos, "ana", s.id))!;
  assert.deepEqual(cur.escenas.map((e) => e.id).slice(0, 2), [ids[1], ids[0]]);
  assert.deepEqual(cur.escenas.map((e) => e.orden), [1, 2, 3, 4, 5, 6, 7]);
  await assert.rejects(modificar(datos, "ana", s.id, (x) => E.mover(x, ids[6], "abajo")), /más allá/);
  await modificar(datos, "ana", s.id, (x) => E.insertar(x, "Escena nueva", ids[0]));
  cur = (await leer(datos, "ana", s.id))!;
  assert.equal(cur.escenas[2].prompt, "Escena nueva"); assert.equal(cur.escenas.length, 8);
  const antes = await readdir(join(datos, "secuencias", "ana", s.id, "escenas", ids[0]));
  await modificar(datos, "ana", s.id, (x) => E.eliminar(x, ids[0]));
  assert.equal((await leer(datos, "ana", s.id))!.escenas.some((e) => e.id === ids[0]), false);
  assert.deepEqual(await readdir(join(datos, "secuencias", "ana", s.id, "escenas", ids[0])), antes, "eliminar de la secuencia conserva los archivos");
  assert.equal(await eliminarSecuencia(datos, "ana", s.id), true);
  assert.equal(await leer(datos, "ana", s.id), null);
});

test("escenas: objetivosGenerar y aplicarPlan nunca tocan las aprobadas", async () => {
  const { datos, s } = await con7();
  const a = s.escenas[2];
  await agregarVersion(datos, "ana", s.id, a.id, pngUnico(), { calidad: "Normal", origen: "generada", semilla: 1, modelo: null, loras: [] }, (x) => E.fijarEstado(x, "lista"));
  await modificar(datos, "ana", s.id, (x) => E.aprobar(x, a.id, true));
  let cur = (await leer(datos, "ana", s.id))!;
  assert.equal(E.objetivosGenerar(cur).some((e) => e.id === a.id), false);
  assert.equal(E.objetivosGenerar(cur, [a.id]).length, 0, "ni siquiera pidiéndola por id");
  assert.equal(E.objetivosGenerar(cur).length, 6);
  await modificar(datos, "ana", s.id, (x) => E.aplicarPlan(x, planificarPorReglas("Otra historia", 5).prompts));
  cur = (await leer(datos, "ana", s.id))!;
  assert.ok(cur.escenas.some((e) => e.id === a.id && e.estado === "aprobada" && e.prompt === a.prompt), "la aprobada sigue con su prompt");
  assert.equal(cur.escenas.length, 5);
  assert.deepEqual(cur.escenas.map((e) => e.orden), [1, 2, 3, 4, 5]);
});

test("validación: guía (bloqueos, paleta, semilla), parámetros de trabajos y semilla derivada", () => {
  assert.throws(() => validarGuia({ ...guiaVacia(1), bloqueos: ["inventado"] }), /bloqueo/i);
  assert.throws(() => validarGuia({ ...guiaVacia(1), paleta: ["rojo"] }), /#/);
  assert.throws(() => validarGuia({ ...guiaVacia(1), loras: Array.from({ length: 9 }, (_, i) => ({ id: `l${i}`, peso: 1 })) }), /máximo/i);
  const g = validarGuia({ ...guiaVacia(5), bloqueos: ["identidad", "paleta"], paleta: ["#112233"], estilo: "óleo", iluminacion: "luz fría" });
  assert.match(promptDeEscena("Una puerta", g), /Una puerta/); assert.match(promptDeEscena("Una puerta", g), /óleo/);
  const e = E.escenaNueva("x");
  const s1 = semillaEscena(g, e), s2 = semillaEscena(g, { ...e, id: "otra" }), s3 = semillaEscena(g, { ...e, intentos: 1 });
  assert.equal(s1, semillaEscena(g, e), "determinista"); assert.notEqual(s1, s2); assert.notEqual(s1, s3);
  assert.equal(semillaEscena({ ...g, semillaIdentica: true }, e), semillaEscena({ ...g, semillaIdentica: true }, { ...e, id: "z" }));
  assert.throws(() => validarParamsImagenes({ secuenciaId: "a", calidad: "Super" }), /calidad/i);
  assert.deepEqual(validarParamsImagenes({ secuenciaId: "a", calidad: "Normal" }).calidad, "Normal");
  assert.throws(() => validarParamsMejora({ secuenciaId: "a", escenas: "todas", calidad: "Normal", incluirAprobadas: false }), /Medio|Ultra/);
  assert.equal(validarParamsMejora({ secuenciaId: "a", escenas: "todas", calidad: "Ultra", incluirAprobadas: false }).calidad, "Ultra");
});

test("planificación: 7 escenas por reglas (fuente declarada), escenas explícitas, asistente falso y fallback declarado", async () => {
  const r = await planificar({ promptGeneral: "Una exploradora llega a una ciudad enterrada", cantidad: 7 });
  assert.equal(r.fuente, "reglas"); assert.equal(r.prompts.length, 7);
  assert.equal(new Set(r.prompts).size, 7, "las 7 son distintas");
  assert.ok(r.prompts.every((p) => p.includes("exploradora")), "todas conservan el tema");
  assert.deepEqual(escenasExplicitas("1. Un perro\n2. Un gato\n3. Un pez"), ["Un perro", "Un gato", "Un pez"]);
  const ex = await planificar({ promptGeneral: "1. Un perro\n2. Un gato", cantidad: 2 });
  assert.deepEqual(ex.prompts.map((p) => /perro|gato/.exec(p)?.[0]), ["perro", "gato"]);
  const ast = await planificar({ promptGeneral: "Historia", cantidad: 3, chat: async () => '```json\n["uno a","dos b","tres c"]\n```' });
  assert.equal(ast.fuente, "asistente"); assert.deepEqual(ast.prompts, ["uno a", "dos b", "tres c"]);
  const mal = await planificar({ promptGeneral: "Historia de un robot", cantidad: 4, chat: async () => "no es json" });
  assert.equal(mal.fuente, "reglas"); assert.equal(mal.prompts.length, 4); assert.ok(mal.aviso, "el fallback se declara");
  const cae = await planificar({ promptGeneral: "Historia de un robot", cantidad: 4, chat: async () => { throw new Error("sin servidor"); } });
  assert.equal(cae.fuente, "reglas"); assert.ok(cae.aviso);
  assert.ok(versionDeEscena(E.escenaNueva("x")) === null);
});

// ---- F2: archivo dañado y limpieza de cerrojos ----------------------------------------------------------------------------------
test("almacén: un secuencia.json dañado NO es «inexistente»: leer/modificar lanzan «dañada», el archivo no se toca; ausente sigue siendo null; listar sigue con las demás", async () => {
  const { datos, s } = await con7();
  const otra = await crear(datos, "ana", { titulo: "Otra" });
  const ruta = join(datos, "secuencias", "ana", s.id, "secuencia.json");
  const { writeFile } = await import("node:fs/promises");
  await writeFile(ruta, '{"id": "truncado", "escenas": [');
  const antes = await readFile(ruta, "utf8");
  const { ErrorSecuenciaDanada } = await import("../../lib/lab/secuencia/almacen.ts");
  await assert.rejects(leer(datos, "ana", s.id), (e: unknown) => e instanceof ErrorSecuenciaDanada && /dañada/.test((e as Error).message));
  await assert.rejects(modificar(datos, "ana", s.id, (x) => { x.titulo = "nuevo"; }), /dañada/);
  await assert.rejects(agregarVersion(datos, "ana", s.id, "e", pngUnico(), { calidad: "Normal", origen: "generada", semilla: 1, modelo: null, loras: [] }), /dañada/);
  assert.equal(await readFile(ruta, "utf8"), antes, "el archivo dañado no se reescribió");
  assert.equal(await leer(datos, "ana", "no-existe-nunca"), null, "ausente = null");
  assert.deepEqual((await listar(datos, "ana")).map((x) => x.id), [otra.id], "listar omite la dañada y conserva las demás");
  // Estructura inválida (JSON válido pero no una secuencia) también cuenta como dañada; el JSON de OTRO dueño sigue siendo «no existe».
  await writeFile(ruta, "[]");
  await assert.rejects(leer(datos, "ana", s.id), /dañada/);
  // Borrarla es una orden expresa de la persona y debe poder hacerse.
  assert.equal(await eliminarSecuencia(datos, "ana", s.id), true);
  assert.equal(await leer(datos, "ana", s.id), null);
});

test("almacén: el mapa de cerrojos se vacía cuando termina el trabajo (sin crecer con cada secuencia)", async () => {
  const { cerrojosActivos } = await import("../../lib/lab/secuencia/almacen.ts");
  const datos = await mkdtemp(join(tmpdir(), "nx-sqc-"));
  const ids: string[] = [];
  for (let i = 0; i < 5; i++) ids.push((await crear(datos, "ana", { titulo: `S${i}` })).id);
  await Promise.all(ids.flatMap((id) => [modificar(datos, "ana", id, (x) => { x.titulo = "a"; }), modificar(datos, "ana", id, (x) => { x.titulo = "b"; }), modificar(datos, "ana", id, () => { throw new Error("falla"); }).catch(() => null)]));
  await new Promise((r) => setImmediate(r)); await new Promise((r) => setImmediate(r));
  assert.equal(cerrojosActivos(), 0);
  assert.equal((await leer(datos, "ana", ids[0]))!.titulo, "b", "la serialización se mantiene: gana la última");
});

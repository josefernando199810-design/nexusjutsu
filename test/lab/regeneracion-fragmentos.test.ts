// [real: ffmpeg] Regeneración selectiva de fragmentos (continuidad/regeneracion.ts) con un generador SINTÉTICO (lavfi), no el motor real.
// Comprueba: solo se rehacen los seleccionados, los aprobados conservan su sha256 byte a byte, la unión se rehace con ffprobe,
// un aprobado no se regenera, la propuesta de calidad nunca regenera sola, sin motor queda «bloqueado» y la cancelación restaura.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  GeneradorNoDisponible, crearManifiestoFragmentos, leerManifiestoFragmentos, liberarRegeneraciones, marcarFragmentos, marcarPorPropuesta, regenerarFragmentos,
  solicitarCambios, unirDesdeManifiesto, type GeneradorFragmento, type ManifiestoFragmentos,
} from "../../lib/lab/continuidad/regeneracion.ts";
import { medirSalida } from "../../lib/lab/continuidad/union-completa.ts";
import { informeCalidadVideo, cargarPropuestaReintento } from "../../lib/lab/app/ejecutores/calidad.ts";
import { nodeExec } from "../../lib/lab/video/ffmpeg.ts";

const skip = spawnSync("ffmpeg", ["-version"]).status === 0 ? false : "ffmpeg no instalado";
const sha = async (ruta: string) => createHash("sha256").update(await readFile(ruta)).digest("hex");

/** Generador sintético: un color distinto por semilla (lavfi); cuenta las llamadas. */
function sintetico(llamadas: string[], fuente?: (semilla: number) => string): GeneradorFragmento {
  return async (f, params, ctx) => {
    llamadas.push(f.id);
    const s = Number(params.semilla);
    const color = fuente ? fuente(s) : `color=c=0x${((s * 2654435761) >>> 8 & 0xffffff).toString(16).padStart(6, "0")}:size=320x240:rate=24:duration=1`;
    execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", color, "-c:v", "libx264", "-pix_fmt", "yuv420p", ctx.archivoSalida]);
  };
}
async function preparar(colores: string[] = ["red", "green", "blue"]): Promise<{ dir: string; m: ManifiestoFragmentos }> {
  const dir = await mkdtemp(join(tmpdir(), "nx-regen-"));
  const base = colores.map((c, i) => {
    execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", c === "movil" ? "testsrc2=size=320x240:rate=24:duration=1" : `color=c=${c}:size=320x240:rate=24:duration=1`, "-c:v", "libx264", "-pix_fmt", "yuv420p", join(dir, `frag-00${i + 1}.mp4`)]);
    return { id: `frag-00${i + 1}`, archivo: `frag-00${i + 1}.mp4`, frames: 24, usefulFrames: 24, overlapFrames: 0, continuesScene: false, transicion: "corte" as const, parametros: { prompt: `escena ${i + 1}`, semilla: 100 + i, fps: 24 } };
  });
  const m = await crearManifiestoFragmentos(dir, { trabajoId: "trabajo1", ownerId: "dueno1", fps: 24, fragmentos: base });
  const u = await unirDesdeManifiesto(dir, m);
  assert.ok(u);
  return { dir, m };
}

test("[real] regenerar 1 de 3 fragmentos conserva el sha256 de los otros 2 y vuelve a unir", { skip }, async () => {
  const { dir, m } = await preparar();
  try {
    await marcarFragmentos(dir, ["frag-001", "frag-003"], "aprobar");
    await marcarFragmentos(dir, ["frag-002"], "rechazar", "Parpadea");
    const antes = { a: await sha(join(dir, "frag-001.mp4")), c: await sha(join(dir, "frag-003.mp4")), salida: await sha(join(dir, "salida.mp4")) };
    assert.equal((await medirSalida(nodeExec, join(dir, "salida.mp4"))).fotogramas, 72);
    const llamadas: string[] = [];
    const inf = await regenerarFragmentos({ dir, ids: ["frag-002"], generador: sintetico(llamadas), trabajoId: "regen1" });
    assert.deepEqual(llamadas, ["frag-002"], "solo se generó el seleccionado");
    assert.equal(await sha(join(dir, "frag-001.mp4")), antes.a);
    assert.equal(await sha(join(dir, "frag-003.mp4")), antes.c);
    assert.deepEqual(inf.conservados.map((c) => [c.id, c.identico]), [["frag-001", true], ["frag-003", true]]);
    assert.deepEqual(inf.conservados.map((c) => c.estado), ["aprobado", "aprobado"]);
    const nuevo = await leerManifiestoFragmentos(dir);
    const f2 = nuevo!.fragmentos[1];
    assert.equal(f2.version, 2); assert.equal(f2.archivo, "frag-002.v2.mp4"); assert.equal(f2.estado, "pendiente");
    assert.equal(f2.sha256, await sha(join(dir, "frag-002.v2.mp4")));
    assert.notEqual(f2.sha256, m.fragmentos[1].sha256);
    assert.equal(f2.historial.length, 1);
    assert.equal(f2.historial[0].sha256, m.fragmentos[1].sha256, "la versión anterior queda en el historial y su archivo no se borra");
    assert.equal(await sha(join(dir, "frag-002.mp4")), m.fragmentos[1].sha256);
    // Invalidación con el mecanismo de reanudación: solo frag-002 se repite y la unión depende de él.
    const dec = Object.fromEntries(inf.invalidacion.map((d) => [d.etapa, d]));
    assert.equal(dec["frag-001"].accion, "reuse"); assert.equal(dec["frag-003"].accion, "reuse");
    assert.equal(dec["frag-002"].accion, "repeat");
    assert.equal(dec["union"].accion, "repeat"); assert.equal(dec["union"].origen, "frag-002");
    // Unión nueva: 72 fotogramas exactos, distinta de la anterior, sin rutas en union.json.
    assert.equal(inf.union?.duracion.medidaFotogramas, 72);
    assert.equal(inf.union?.duracion.correcta, true);
    assert.notEqual(await sha(join(dir, "salida.mp4")), antes.salida);
    assert.equal(nuevo!.union?.desactualizada, false);
    assert.ok(!(await readFile(join(dir, "union.json"), "utf8")).includes(dir));
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("[real] un fragmento aprobado no se regenera; mismos parámetros se rechazan; un aprobado dañado bloquea todo", { skip }, async () => {
  const { dir } = await preparar();
  try {
    await marcarFragmentos(dir, ["frag-001"], "aprobar");
    const llamadas: string[] = [];
    await assert.rejects(regenerarFragmentos({ dir, ids: ["frag-001"], generador: sintetico(llamadas) }), /aprobado: no se regenera/);
    await assert.rejects(regenerarFragmentos({ dir, ids: ["frag-002", "frag-001"], generador: sintetico(llamadas) }), /aprobado/);
    await assert.rejects(regenerarFragmentos({ dir, ids: [], generador: sintetico(llamadas) }), /al menos un fragmento/);
    await assert.rejects(regenerarFragmentos({ dir, ids: ["../x"], generador: sintetico(llamadas) }), /No existe/);
    await assert.rejects(regenerarFragmentos({ dir, ids: ["frag-002"], cambios: { "frag-002": { semilla: 101 } }, generador: sintetico(llamadas) }), /mismos parámetros/);
    await assert.rejects(solicitarCambios(dir, { "frag-001": { prompt: "otro" } }), /aprobado/);
    assert.deepEqual(llamadas, [], "nada se generó");
    assert.equal((await leerManifiestoFragmentos(dir))!.fragmentos[1].estado, "pendiente", "los rechazos no dejan estados a medias");
    // Aprobado dañado: no se regenera nada y no se vuelve a aprobar un archivo dañado.
    await writeFile(join(dir, "frag-001.mp4"), "dañado");
    await assert.rejects(regenerarFragmentos({ dir, ids: ["frag-002"], generador: sintetico(llamadas) }), /falta o está dañado/);
    await assert.rejects(marcarFragmentos(dir, ["frag-003"], "aprobar").then(() => marcarFragmentos(dir, ["frag-001"], "aprobar")), /dañado/);
    assert.deepEqual(llamadas, []);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("[real] prompt y semilla nuevos por fragmento se aplican; sin cambios se deriva una semilla nueva", { skip }, async () => {
  const { dir } = await preparar();
  try {
    await solicitarCambios(dir, { "frag-001": { prompt: "un gato rojo", semilla: 777 } });
    const vistos: Array<Record<string, unknown>> = [];
    const gen: GeneradorFragmento = async (f, params, ctx) => { vistos.push({ id: f.id, ...params }); await sintetico([])(f, params, ctx); };
    await regenerarFragmentos({ dir, ids: ["frag-001", "frag-003"], generador: gen });
    assert.equal(vistos[0].prompt, "un gato rojo"); assert.equal(vistos[0].semilla, 777);
    assert.equal(vistos[1].prompt, "escena 3"); assert.notEqual(vistos[1].semilla, 102, "semilla nueva derivada");
    const m = await leerManifiestoFragmentos(dir);
    assert.equal(m!.fragmentos[0].parametros.prompt, "un gato rojo");
    assert.equal(m!.fragmentos[0].solicitud, undefined);
    assert.deepEqual(m!.fragmentos.map((f) => f.version), [2, 1, 2]);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("[real] sin motor el fragmento queda «bloqueado» con motivo y el archivo anterior intacto; cancelar restaura", { skip }, async () => {
  const { dir, m } = await preparar();
  try {
    const sinMotor: GeneradorFragmento = async () => { throw new GeneradorNoDisponible("Necesita ComfyUI con un modelo de vídeo (GPU)."); };
    const inf = await regenerarFragmentos({ dir, ids: ["frag-002", "frag-003"], generador: sinMotor });
    assert.equal(inf.regenerados.length, 0);
    assert.equal(inf.union, null);
    const n = (await leerManifiestoFragmentos(dir))!;
    assert.deepEqual(n.fragmentos.map((f) => f.estado), ["pendiente", "bloqueado", "bloqueado"]);
    assert.match(n.fragmentos[1].motivo!, /ComfyUI/);
    assert.equal(n.fragmentos[1].sha256, m.fragmentos[1].sha256);
    assert.equal(await sha(join(dir, "frag-002.mp4")), m.fragmentos[1].sha256);
    // Un fragmento «bloqueado» puede volver a pedirse; cancelando a mitad vuelve a «rechazado» y se conserva el anterior.
    const ac = new AbortController();
    const cancelador: GeneradorFragmento = async () => { ac.abort(); throw new Error("cancelado"); };
    await assert.rejects(regenerarFragmentos({ dir, ids: ["frag-002"], generador: cancelador, senal: ac.signal }), /cancelado/);
    const c = (await leerManifiestoFragmentos(dir))!;
    assert.equal(c.fragmentos[1].estado, "rechazado"); assert.equal(c.fragmentos[1].version, 1);
    // Un «regenerando» huérfano (proceso caído) se libera.
    c.fragmentos[2].estado = "regenerando"; c.fragmentos[2].solicitud = { trabajoId: "caido" };
    await writeFile(join(dir, "fragmentos-manifiesto.json"), JSON.stringify(c));
    await assert.rejects(regenerarFragmentos({ dir, ids: ["frag-003"], generador: sintetico([]) }), /ya se está regenerando/);
    assert.equal(await liberarRegeneraciones(dir, "caido"), 1);
    assert.equal((await leerManifiestoFragmentos(dir))!.fragmentos[2].estado, "rechazado");
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("[real] la propuesta de calidad solo marca fragmentos: no regenera hasta que la persona lo pide", { skip }, async () => {
  // Fragmento 2 NEGRO: el informe de calidad real propone reintentar solo ese tramo.
  const { dir } = await preparar(["movil", "black", "movil"]);
  try {
    await marcarFragmentos(dir, ["frag-001"], "aprobar");
    await informeCalidadVideo(dir, "salida.mp4");
    const prop = await cargarPropuestaReintento(join(dir, "informe-calidad.json"));
    assert.ok(prop, "el informe real propone un reintento");
    assert.equal(prop!.alcance, "tramo");
    const llamadas: string[] = [];
    const antes = await readFile(join(dir, "fragmentos-manifiesto.json"), "utf8");
    // Ver la propuesta no cambia nada.
    assert.equal(antes.includes('"rechazado"'), false);
    const r = await marcarPorPropuesta(dir, prop!);
    // El tramo propuesto lleva un margen de 0,25 s: toca frag-001 (aprobado: NO se marca, se avisa), frag-002 (negro) y el inicio de frag-003.
    assert.deepEqual(r.marcados, ["frag-002", "frag-003"]);
    assert.deepEqual(r.aprobadosAfectados, ["frag-001"]);
    assert.deepEqual(llamadas, [], "aceptar la propuesta no genera nada");
    const m = (await leerManifiestoFragmentos(dir))!;
    assert.deepEqual(m.fragmentos.map((f) => f.estado), ["aprobado", "rechazado", "rechazado"]);
    assert.equal(m.fragmentos[1].solicitud?.origen, "propuesta-calidad");
    assert.equal(m.fragmentos[1].version, 1);
    // La persona regenera: ahora sí, y solo ese.
    await regenerarFragmentos({ dir, ids: ["frag-002"], generador: sintetico(llamadas) });
    assert.deepEqual(llamadas, ["frag-002"]);
    assert.equal((await leerManifiestoFragmentos(dir))!.fragmentos[2].estado, "rechazado", "frag-003 sigue marcado, sin regenerar");
    // La propuesta de «etapa completa» no toca los aprobados y lo dice.
    const todo = await marcarPorPropuesta(dir, { alcance: "etapa-completa", tramos: [], semilla: 5 });
    assert.deepEqual(todo.aprobadosAfectados, ["frag-001"]);
    assert.ok(!todo.marcados.includes("frag-001"));
  } finally { await rm(dir, { recursive: true, force: true }); }
});

// Experiencias del asistente con trabajos REALES de la cola (ejecutor simulado), HTTP real y almacén en disco: se registra lo MEDIDO
// (tipo, modelo/LoRA, parámetros, motor, duración, informe de calidad, error y solución si el sistema la midió), solo del propio usuario.
import test from "node:test";
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { esperarCondicion } from "./ayudantes/esperar.ts";
import { asistenteDe } from "../../lib/lab/app/paginas/asistente-comun.ts";
import type { Ejecutor } from "../../lib/lab/app/nucleo/trabajos.ts";
import { entrar, get, mundo, postJson, type Mundo, type Sesion } from "./asistente-ayudas-memoria.ts";

const INFORME = JSON.stringify({ decision: { accion: "aceptar", motivo: "Sin problemas detectados" }, criterios: [{ etiqueta: "Nitidez", evidencia: "medido-ffmpeg", puntuacion: 0.92 }, { etiqueta: "Estilo", evidencia: "no-evaluado", detalle: "sin modelo de visión" }], intentos: [{}], limiteReintentos: 2, estadoReintento: "no-necesario" });
type Exp = { id: string; trabajoId: string; tipo: string; resultado: string; motor: string; modelo: string | null; loras: string[]; parametros: Record<string, unknown>; duracionMs: number | null; consumo: null; calidad: { accion: string; medidos: { etiqueta: string }[] } | null; error: string | null; solucion: string | null; recuerdoId: string | null };

function ejecutores(guion: { fallar: Set<string> }): () => Record<string, Ejecutor> {
  return () => ({
    "crear-imagen": {
      disponible: async () => null, validar: (p) => p,
      async ejecutar(t, c) {
        await new Promise((r) => setTimeout(r, 30));
        if (guion.fallar.has(t.id) || (t.parametros as { fallar?: boolean }).fallar) { if (!(t.parametros as { fallar?: boolean }).fallar) guion.fallar.delete(t.id); throw new Error("ComfyUI: fallo simulado del nodo KSampler"); }
        await writeFile(join(c.dir, "informe-calidad.json"), INFORME);
        return [{ nombre: "informe-calidad.json", mime: "application/json", bytes: INFORME.length }];
      },
    },
  });
}
const encolar = (m: Mundo, u: Sesion, parametros: Record<string, unknown>) => m.s.trabajos.encolar({ id: u.id, rol: "guest" }, { tipo: "crear-imagen", titulo: "Retrato de prueba", parametros });
const exps = async (m: Mundo, u: Sesion) => ((await (await get(m, u, "/api/asistente/experiencias")).json()) as { experiencias: Exp[] }).experiencias;

test("al terminar un trabajo real de la cola se registra su experiencia MEDIDA (modelo, LoRA, parámetros, motor, duración, calidad)", async () => {
  const m = await mundo({ ejecutores: ejecutores({ fallar: new Set() }) });
  try {
    const u = await entrar(m, "bruno", "guest");
    await get(m, u, "/api/asistente/estado"); // el chat flotante abre el asistente en cualquier pantalla: aquí empieza a observar la cola
    const t = await encolar(m, u, { prompt: "retrato a lápiz", estilo: "Live Action", calidad: "Normal", pasos: 25, cfg: 7, aspecto: "1:1", modeloId: "sdxl-base", loras: [{ id: "lora-acuarela", peso: 0.8 }], referencias: [{ id: "x" }], rutaSecreta: "/home/bruno/privado" });
    const e = await esperarCondicion("experiencia registrada", async () => (await exps(m, u)).find((x) => x.trabajoId === t.id), 15_000);
    assert.equal(e.resultado, "completado"); assert.equal(e.tipo, "crear-imagen"); assert.equal(e.motor, "comfyui");
    assert.equal(e.modelo, "sdxl-base"); assert.deepEqual(e.loras, ["lora-acuarela"]);
    assert.equal(e.parametros.pasos, 25); assert.equal(e.parametros.estilo, "Live Action"); assert.equal(e.parametros.referencias, 1);
    assert.equal(e.parametros.rutaSecreta, undefined, "solo parámetros relevantes y seguros");
    assert.ok(e.duracionMs !== null && e.duracionMs >= 20 && e.duracionMs < 15_000, `duración medida: ${e.duracionMs}`);
    assert.equal(e.consumo, null, "el consumo no se inventa: no hay medición del motor");
    assert.equal(e.calidad?.accion, "aceptar"); assert.equal(e.calidad?.medidos[0].etiqueta, "Nitidez");
    // se creó además un recuerdo CONFIRMADO de origen «experiencia», visible en la memoria
    const rec = ((await (await get(m, u, "/api/asistente/memoria?origen=experiencia")).json()) as { recuerdos: { id: string; estado: string; origen: string; activo: boolean; texto: string }[] }).recuerdos;
    assert.equal(rec.length, 1); assert.deepEqual([rec[0].estado, rec[0].activo], ["confirmado", true]); assert.match(rec[0].texto, /completado/); assert.match(rec[0].texto, /sdxl-base/);
    assert.equal(e.recuerdoId, rec[0].id);
    // no se duplica al consultar de nuevo
    await get(m, u, "/api/asistente/memoria");
    assert.equal((await exps(m, u)).length, 1);
  } finally { await m.cerrar(); }
});

test("un trabajo fallido registra su error medido; al reintentarse y completar queda la solución MEDIDA («completó en el intento N») sin duplicar", async () => {
  const guion = { fallar: new Set<string>() };
  const m = await mundo({ ejecutores: ejecutores(guion) });
  try {
    const u = await entrar(m, "bruno", "guest");
    await get(m, u, "/api/asistente/estado");
    const t = await encolar(m, u, { prompt: "x", modeloId: "sdxl-base", fallar: true });
    const f = await esperarCondicion("experiencia fallida", async () => (await exps(m, u)).find((x) => x.trabajoId === t.id && x.resultado === "fallido"), 20_000);
    assert.match(f.error ?? "", /KSampler/); assert.equal(f.solucion, null);
    assert.equal((await m.s.trabajos.obtener({ id: u.id, rol: "guest" }, t.id)).estado, "fallido");
    // el usuario corrige y reintenta: ahora el ejecutor ya no falla
    await m.s.almacenes.trabajos.update(t.id, { parametros: { prompt: "x", modeloId: "sdxl-base" } });
    await m.s.trabajos.reintentar({ id: u.id, rol: "guest" }, t.id);
    const ok = await esperarCondicion("experiencia completada tras reintento", async () => (await exps(m, u)).find((x) => x.trabajoId === t.id && x.resultado === "completado"), 20_000);
    assert.equal(ok.id, f.id, "misma experiencia actualizada, no duplicada");
    assert.match(ok.solucion ?? "", /Se resolvió reintentando/); assert.match(ok.solucion ?? "", /KSampler/);
    assert.equal((await exps(m, u)).length, 1);
  } finally { await m.cerrar(); }
});

test("lo terminado antes de que existiera el observador se reconcilia al consultar; lo ajeno no se mezcla (404 incluso para administración)", async () => {
  const m = await mundo({ ejecutores: ejecutores({ fallar: new Set() }) });
  try {
    const admin = await entrar(m, "ana", "admin"); const bruno = await entrar(m, "bruno", "guest"); const carla = await entrar(m, "carla", "guest");
    const t1 = await encolar(m, bruno, { prompt: "a", modeloId: "m1" }); const t2 = await encolar(m, carla, { prompt: "b", modeloId: "m2" });
    await esperarCondicion("ambos trabajos terminados", async () => (await m.s.trabajos.obtener({ id: bruno.id, rol: "guest" }, t1.id)).estado === "completado" && (await m.s.trabajos.obtener({ id: carla.id, rol: "guest" }, t2.id)).estado === "completado", 15_000);
    // nadie había abierto el asistente: la primera consulta reconcilia
    const mias = await exps(m, bruno);
    assert.deepEqual(mias.map((x) => x.trabajoId), [t1.id]);
    assert.deepEqual((await exps(m, carla)).map((x) => x.trabajoId), [t2.id]);
    assert.deepEqual(await exps(m, admin), [], "la administración no ve las experiencias ajenas");
    // el aislamiento se extiende a la herramienta experienciasSimilares
    const as = asistenteDe(m.s);
    assert.equal((await as.experiencias.similares({ id: admin.id }, "crear-imagen m1")).coincidencias, 0);
    assert.equal((await as.experiencias.similares({ id: bruno.id }, "crear-imagen m1")).coincidencias, 1);
    assert.equal((await as.experiencias.similares({ id: bruno.id }, "m2")).coincidencias, 0, "m2 es de Carla");
    await assert.rejects(as.experiencias.obtener({ id: admin.id }, mias[0].id), /no encontrada/i);
  } finally { await m.cerrar(); }
});

test("desactivar el recuerdo de una experiencia la excluye de «experienciasSimilares»; borrar el recuerdo borra la experiencia", async () => {
  const m = await mundo({ ejecutores: ejecutores({ fallar: new Set() }) });
  try {
    const u = await entrar(m, "bruno", "guest");
    await get(m, u, "/api/asistente/estado");
    const t = await encolar(m, u, { prompt: "x", modeloId: "flux-dev" });
    const e = await esperarCondicion("experiencia", async () => (await exps(m, u)).find((x) => x.trabajoId === t.id), 15_000);
    const as = asistenteDe(m.s);
    assert.equal((await as.experiencias.similares({ id: u.id }, "flux-dev")).coincidencias, 1);
    await postJson(m, u, `/api/asistente/memoria/${e.recuerdoId}/desactivar`);
    assert.equal((await as.experiencias.similares({ id: u.id }, "flux-dev")).coincidencias, 0);
    // un recuerdo medido no se reescribe (solo se desactiva o elimina)
    assert.equal((await postJson(m, u, `/api/asistente/memoria/${e.recuerdoId}/editar`, { texto: "falso" })).status, 400);
    assert.equal((await postJson(m, u, `/api/asistente/memoria/${e.recuerdoId}/eliminar`)).status, 200);
    assert.equal((await exps(m, u)).filter((x) => x.trabajoId === t.id).length, 0, "al borrar el recuerdo se borra la medición");
  } finally { await m.cerrar(); }
});

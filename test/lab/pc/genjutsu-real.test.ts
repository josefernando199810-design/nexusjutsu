// Prueba REAL de las etapas de GENJUTSU con ComfyUI (PC con GPU, Windows; la ejecuta Codex). SOLO corre si NX_COMFY_URL está definida
// (p. ej. NX_COMFY_URL=http://127.0.0.1:8188); sin ella se omite entera y la nube no la ejecuta nunca.
// Variables: NX_COMFY_URL (obligatoria, local), NX_GENJUTSU_VIDEO (clip corto con UNA persona, 2–4 s, ruta absoluta),
//            NX_GENJUTSU_REF (imagen de referencia del destino), NX_GENJUTSU_PUNTO («x,y» entre 0 y 1: dónde está la persona en el 1.er fotograma;
//            por defecto «0.5,0.5»), NX_GENJUTSU_ANATOMIA (humanoide por defecto; cuadrupedo/ave/…), NX_GENJUTSU_TOPOLOGIA (dwpose133 o ap10k17).
// Qué comprueba: (1) cada plantilla de lib/lab/genjutsu/workflows contra el /object_info REAL (nodos y modelos instalados; lo que falte se
// informa con el motivo exacto y la subprueba se marca omitida: no es un fallo del código sino un paquete/modelo por instalar);
// (2) con vídeo y referencia, ejecuta las etapas reales y exige que NINGUNA quede «fallida» (una «bloqueada» con motivo es aceptable y se
// imprime). Resultado = lo que se imprima aquí; no se afirma nada que no se haya ejecutado. Sin verificar hasta que Codex la ejecute.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { clienteComfy, liberarComfy, objectInfo } from "../../../lib/lab/app/ejecutores/comfy.ts";
import { ejecutarEtapasGenjutsu } from "../../../lib/lab/app/ejecutores/genjutsu-etapas.ts";
import type { TrabajoFila } from "../../../lib/lab/app/nucleo/trabajos.ts";
import { crearMotorFragmentosComfy } from "../../../lib/lab/motores/adaptadores/fragmento-comfy.ts";
import { elegirModelo } from "../../../lib/lab/etapas/comfy-ejecucion.ts";
import { cargarPlantilla, leerManifiesto, renderizarPlantilla, validarContraObjectInfo, comprobarEnlaces } from "../../../lib/lab/genjutsu/workflows/index.ts";
import { esperarCondicion } from "../ayudantes/esperar.ts";

const URL_COMFY = process.env.NX_COMFY_URL;
const sinComfy = !URL_COMFY;
const VIDEO = process.env.NX_GENJUTSU_VIDEO, REF = process.env.NX_GENJUTSU_REF;

test("[REAL · PC] ComfyUI responde en /object_info", { skip: sinComfy }, async () => {
  const info = await esperarCondicion("ComfyUI responde", async () => objectInfo(URL_COMFY as string).catch(() => null), 30_000, 500);
  assert.ok(Object.keys(info).length > 50, "ComfyUI trae sus nodos del núcleo");
});

for (const w of leerManifiesto().workflows) {
  test(`[REAL · PC] plantilla «${w.id}» (etapa ${w.etapa}) contra el /object_info real`, { skip: sinComfy }, async (t) => {
    const info = await objectInfo(URL_COMFY as string);
    const valores: Record<string, string | number | boolean> = {};
    for (const m of w.marcadores) valores[m] = m.startsWith("modelo_") ? elegirModelo(m, info) : m === "puntos" ? "[{\"x\":10,\"y\":10}]" : /^(fps|fps_salida|cfg|shift)$/.test(m) ? 24 : /^(ancho|alto|resolucion)$/.test(m) ? 512 : /^(frames)$/.test(m) ? 25 : /^(pasos|lote|multiplicador|semilla)$/.test(m) ? 5 : m === "labios" ? 1.5 : "x.mp4";
    const v = validarContraObjectInfo(renderizarPlantilla(cargarPlantilla(w.id), valores), info);
    const enlaces = v.bloqueos.length === 0 ? comprobarEnlaces(v.grafo, info) : [];
    if (v.bloqueos.length > 0 || enlaces.length > 0) { t.skip(`No instalado/compatible en este PC: ${[...v.bloqueos, ...enlaces].join("; ")}`); return; }
    console.log(`OK ${w.id}: nodos ${w.nodos.map((n) => n.clase).join(", ")}${v.avisos.length ? ` · avisos: ${v.avisos.join(" | ")}` : ""}`);
  });
}

test("[REAL · PC] las etapas de GENJUTSU con ComfyUI real: ninguna queda «fallida»", { skip: sinComfy || !VIDEO || !REF, timeout: 4 * 60 * 60 * 1000 }, async () => {
  const url = URL_COMFY as string;
  const dir = await mkdtemp(join(tmpdir(), "nx-gj-real-"));
  const [px, py] = (process.env.NX_GENJUTSU_PUNTO ?? "0.5,0.5").split(",").map(Number);
  const anatomia = process.env.NX_GENJUTSU_ANATOMIA ?? "humanoide";
  const t: TrabajoFila = { id: "real1", ownerId: "u1", tipo: "genjutsu", titulo: "real", estado: "ejecutando", progreso: 0, etapa: null, mensaje: null, salidas: [], intentos: 1, queuedAt: "", iniciadoEn: null, terminadoEn: null, elementoId: null,
    parametros: { entrada: "vid", peticion: { videoId: "vid", duration: 3, prompt: "misma escena con el sujeto de la referencia", assignments: [{ identityId: "sujeto", referenceId: "ref" }], anatomias: { sujeto: anatomia }, ...(process.env.NX_GENJUTSU_TOPOLOGIA ? { topologiaOrigen: process.env.NX_GENJUTSU_TOPOLOGIA } : {}) } } };
  const cliente = clienteComfy(url);
  const info = (s?: AbortSignal) => objectInfo(url, undefined, fetch, s);
  const liberar = () => liberarComfy(url);
  const r = await ejecutarEtapasGenjutsu(dir, t, "intercambio_movimiento", { duracion: 3, fps: 24, audio: false }, {
    video: VIDEO as string, continuarIndependientes: true,
    comfy: { cliente, objectInfo: info, liberar, rutasReferencia: { sujeto: [REF as string] }, semillas: { sujeto: [{ x: px, y: py }] } },
    motorFragmentos: crearMotorFragmentosComfy({ cliente, objectInfo: info, liberar, dir }),
  });
  if (r.estado === "no_planificado") assert.fail(r.error);
  for (const e of r.resultado.etapas) console.log(`${String(e.numero ?? "").padStart(2)} ${e.stageId}: ${e.estado}${e.motivo ? ` — ${e.motivo}` : ""}`);
  console.log(`Carpeta de resultados: ${dir}`);
  const fallidas = r.resultado.etapas.filter((e) => e.estado === "fallida");
  assert.deepEqual(fallidas.map((e) => `${e.stageId}: ${e.motivo}`), [], "ninguna etapa debe fallar (bloqueada con motivo es aceptable)");
  assert.ok((await readFile(join(dir, "estado-etapas.json"), "utf8")).length > 10);
});

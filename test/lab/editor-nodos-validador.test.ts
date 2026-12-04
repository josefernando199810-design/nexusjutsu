// Editor visual de nodos — validador del SERVIDOR (lib/lab/motion/flujos/editor.ts). PURO: sin red, sin disco, sin ffmpeg.
import { test } from "node:test";
import assert from "node:assert/strict";
import { LIMITES_FLUJO, TIPOS_NODO, catalogoEditor, compatibilidadPuertos, estadosEditor, planificar, validarGrafoEditor, type ResultadoEditor } from "../../lib/lab/motion/flujos/index.ts";

const BASE = { id: "f-1", nombre: "Mi flujo", plantilla: false, creadoEn: "2026-12-04T00:00:00Z", herramienta: "historias" as const };
const nodo = (id: string, tipo: string, parametros: Record<string, string | number | boolean> = {}, x = 0, y = 0) => ({ id, tipo, x, y, parametros });
const con = (desde: string, ps: string, hasta: string, pe: string) => ({ desde, puertoSalida: ps, hasta, puertoEntrada: pe });
const validar = (g: unknown): ResultadoEditor => validarGrafoEditor(JSON.stringify(g), BASE);
const mensajes = (r: ResultadoEditor, g?: "error" | "incompleto") => r.problemas.filter((p) => !g || p.gravedad === g).map((p) => p.mensaje).join(" | ");

test("catálogo del editor: los 38 tipos (23 de Motion Graphics + 15 de Secuencia) con puertos tipados y compatibilidad igual que el servidor", () => {
  const cat = catalogoEditor();
  assert.equal(cat.length, TIPOS_NODO.length);
  assert.equal(cat.length, 38); // antes 23: se añadió la categoría «Secuencia» (15 tipos)
  assert.equal(cat.filter((t) => t.categoria === "Motion Graphics").length, 23);
  assert.equal(cat.filter((t) => t.categoria === "Secuencia").length, 15);
  assert.ok(cat.every((t) => t.entradas.every((p) => p.tipo) && t.salidas.every((p) => p.tipo)));
  JSON.stringify(cat); // serializable
  const comp = compatibilidadPuertos();
  assert.ok(comp.guion.includes("texto"), "guion sirve donde se pide texto");
  assert.ok(!comp.texto.includes("guion"));
  assert.deepEqual(comp.video, ["video"]);
});

test("grafo válido: guion → metadatos y guion → voz; plan con ejecutables y motor ausente", () => {
  const r = validar({ version: 1, nodos: [nodo("guion", "guion", { texto: "Hola mundo" }, 10.4, 20.6), nodo("metadatos", "metadatos"), nodo("voz", "voz")], conexiones: [con("guion", "guion", "metadatos", "guion"), con("guion", "guion", "voz", "guion")] });
  assert.equal(r.valido, true, mensajes(r));
  assert.equal(r.listo, true);
  assert.equal(r.version, 1);
  assert.equal(r.flujo!.nodos[0].x, 10, "las posiciones se redondean");
  assert.equal(r.flujo!.herramienta, "historias");
  assert.equal(r.plan!.nodos.find((n) => n.id === "voz")!.estado, "bloqueado");
});

test("tipos de puerto incompatibles: error asociado al nodo destino y a la conexión; no se construye flujo", () => {
  const r = validar({ nodos: [nodo("guion", "guion", { texto: "x" }), nodo("metadatos", "metadatos")], conexiones: [con("guion", "guion", "metadatos", "proyecto")] });
  assert.equal(r.valido, false);
  assert.equal(r.flujo, undefined);
  const p = r.problemas.find((x) => x.gravedad === "error")!;
  assert.match(p.mensaje, /No se puede conectar/);
  assert.equal(p.nodo, "metadatos");
  assert.equal(p.conexion, 0);
});

test("ciclos: se rechazan y se marcan los nodos del ciclo", () => {
  const r = validar({ nodos: [nodo("tema", "tema", { tema: "a" }), nodo("idea", "idea", { idea: "b" })], conexiones: [con("tema", "texto", "idea", "contexto"), con("idea", "texto", "tema", "contexto")] });
  assert.equal(r.valido, false);
  assert.ok(r.problemas.some((p) => /ciclo/.test(p.mensaje) && p.nodo === "tema"));
  assert.ok(r.problemas.some((p) => /ciclo/.test(p.mensaje) && p.nodo === "idea"));
  const auto = validar({ nodos: [nodo("tema", "tema", { tema: "a" })], conexiones: [con("tema", "texto", "tema", "contexto")] });
  assert.match(mensajes(auto, "error"), /consigo mismo/);
});

test("entradas obligatorias sin conectar o parámetros requeridos vacíos: borrador (válido pero NO listo)", () => {
  const r = validar({ nodos: [nodo("escenas", "escenas"), nodo("guion", "guion")], conexiones: [] });
  assert.equal(r.valido, true);
  assert.equal(r.listo, false, "nunca «listo» con datos que faltan");
  assert.ok(r.problemas.some((p) => p.gravedad === "incompleto" && p.nodo === "escenas" && /Falta conectar la entrada «Guion»/.test(p.mensaje)));
  assert.ok(r.problemas.some((p) => p.gravedad === "incompleto" && p.nodo === "guion" && /Falta «Texto del guion»/.test(p.mensaje)));
  assert.equal(r.plan!.nodos.find((n) => n.id === "escenas")!.estado, "bloqueado");
});

test("nodos y puertos desconocidos, ids repetidos o no válidos, entrada ocupada dos veces", () => {
  assert.match(mensajes(validar({ nodos: [nodo("x", "inventado")], conexiones: [] }), "error"), /Tipo de nodo desconocido: «inventado»/);
  assert.match(mensajes(validar({ nodos: [nodo("a", "tema", { tema: "a" }), nodo("a", "tema", { tema: "b" })], conexiones: [] }), "error"), /dos nodos/);
  assert.match(mensajes(validar({ nodos: [nodo("A_B", "tema", { tema: "a" })], conexiones: [] }), "error"), /Identificador de nodo no válido/);
  const base = [nodo("t1", "tema", { tema: "a" }), nodo("t2", "tema", { tema: "b" }), nodo("g", "guion", { texto: "x" })];
  assert.match(mensajes(validar({ nodos: base, conexiones: [con("t1", "nada", "g", "tema")] }), "error"), /no tiene la salida «nada»/);
  assert.match(mensajes(validar({ nodos: base, conexiones: [con("t1", "texto", "g", "nada")] }), "error"), /no tiene la entrada «nada»/);
  assert.match(mensajes(validar({ nodos: base, conexiones: [con("t1", "texto", "g", "tema"), con("t2", "texto", "g", "tema")] }), "error"), /ya está conectada/);
  assert.match(mensajes(validar({ nodos: base, conexiones: [con("t1", "texto", "fantasma", "tema")] }), "error"), /nodo que no existe/);
});

test("parámetros: tipos, rangos, opciones y claves desconocidas", () => {
  assert.match(mensajes(validar({ nodos: [nodo("e", "escenas", { duracionEscena: 999 })], conexiones: [] }), "error"), /entre 1 y 60/);
  assert.match(mensajes(validar({ nodos: [nodo("p", "proyecto", { nombre: "a", idioma: "klingon" })], conexiones: [] }), "error"), /debe ser una de: es, en/);
  assert.match(mensajes(validar({ nodos: [nodo("p", "proyecto", { nombre: "a", raro: "x" })], conexiones: [] }), "error"), /Parámetro desconocido «raro»/);
  assert.match(mensajes(validar({ nodos: [nodo("g", "guion", { texto: "x".repeat(20001) })], conexiones: [] }), "error"), /supera 20000/);
  assert.match(mensajes(validar({ nodos: [{ ...nodo("p", "proyecto"), parametros: { nombre: { a: 1 } } }], conexiones: [] }), "error"), /valor no permitido/);
});

test("forma y tamaño: JSON roto, claves peligrosas, campos extra, posiciones, límites de nodos y conexiones, bytes", () => {
  assert.match(mensajes(validarGrafoEditor("{no json", BASE)), /no es un JSON válido/);
  assert.match(mensajes(validarGrafoEditor(42, BASE)), /texto JSON/);
  assert.match(mensajes(validarGrafoEditor('{"nodos":[],"conexiones":[],"__proto__":{"x":1}}', BASE)), /clave no permitida/);
  assert.match(mensajes(validarGrafoEditor('{"nodos":[{"id":"a","tipo":"tema","x":0,"y":0,"parametros":{"constructor":"x"}}],"conexiones":[]}', BASE)), /clave no permitida/);
  assert.match(mensajes(validar({ nodos: [], conexiones: [], extra: 1 })), /Campo desconocido «extra»/);
  assert.match(mensajes(validar({ nodos: [{ ...nodo("a", "tema", { tema: "a" }), extra: 1 }], conexiones: [] })), /campo desconocido «extra»/);
  assert.match(mensajes(validar({ nodos: [nodo("a", "tema", { tema: "a" }, 1e9, 0)], conexiones: [] }), "error"), /posición/);
  assert.match(mensajes(validar({ nodos: [{ ...nodo("a", "tema", { tema: "a" }), x: "3" }], conexiones: [] }), "error"), /Posición de nodo no válida/);
  assert.match(mensajes(validar({ nodos: "no", conexiones: [] })), /lista de nodos/);
  assert.match(mensajes(validar({ nodos: [], conexiones: [], nombre: "" })), /nombre/);
  const muchos = Array.from({ length: LIMITES_FLUJO.nodos + 1 }, (_, i) => nodo(`n${i}`, "tema", { tema: "a" }));
  assert.match(mensajes(validar({ nodos: muchos, conexiones: [] })), new RegExp(`máximo ${LIMITES_FLUJO.nodos} nodos`));
  assert.match(mensajes(validar({ nodos: [], conexiones: Array.from({ length: LIMITES_FLUJO.conexiones + 1 }, () => con("a", "b", "c", "d")) })), /conexiones/);
  assert.match(mensajes(validarGrafoEditor(JSON.stringify({ nodos: [nodo("g", "guion", { texto: "x".repeat(LIMITES_FLUJO.bytes) })], conexiones: [] }), BASE)), /demasiado grande/);
});

test("el nombre se puede cambiar y los datos del flujo que el editor no toca se conservan", () => {
  const r = validar({ version: 3, nombre: "  Otro nombre ", nodos: [], conexiones: [] });
  assert.equal(r.valido, true);
  assert.equal(r.flujo!.nombre, "Otro nombre");
  assert.equal(r.flujo!.id, "f-1");
  assert.equal(r.flujo!.creadoEn, BASE.creadoEn);
  assert.equal(r.version, 3);
});

test("estado por nodo: sin trabajo → listo/bloqueado/pendiente de motor; con informe → ejecutado; fallo → error; nunca «ejecutado» sin informe", () => {
  const r = validar({ nodos: [nodo("guion", "guion", { texto: "Hola" }), nodo("metadatos", "metadatos"), nodo("voz", "voz"), nodo("escenas", "escenas")], conexiones: [con("guion", "guion", "metadatos", "guion"), con("guion", "guion", "voz", "guion")] });
  const plan = r.plan!;
  const sin = estadosEditor(plan, null);
  assert.equal(sin.guion.estado, "listo");
  assert.equal(sin.voz.estado, "pendiente-motor");
  assert.equal(sin.escenas.estado, "bloqueado");
  assert.match(sin.escenas.detalle, /Falta conectar/);
  const ok = estadosEditor(plan, { estado: "completado", pasos: [{ id: "guion", estado: "contexto", detalle: "d" }, { id: "metadatos", estado: "ejecutado", detalle: "metadatos.json" }, { id: "voz", estado: "bloqueado", detalle: "sin TTS" }] });
  assert.equal(ok.guion.estado, "contexto");
  assert.equal(ok.metadatos.estado, "ejecutado");
  assert.equal(ok.voz.estado, "pendiente-motor");
  assert.equal(ok.escenas.estado, "bloqueado");
  const sinInforme = estadosEditor(plan, { estado: "completado", pasos: null });
  assert.ok(Object.values(sinInforme).every((e) => e.estado !== "ejecutado"), "sin informe no se da nada por ejecutado");
  const fallo = estadosEditor(plan, { estado: "fallido", mensaje: "ffmpeg murió" });
  assert.equal(fallo.metadatos.estado, "error");
  assert.match(fallo.metadatos.detalle, /ffmpeg murió/);
  assert.equal(fallo.voz.estado, "pendiente-motor");
  assert.equal(estadosEditor(plan, { estado: "ejecutando" }).guion.estado, "en-curso");
  assert.equal(planificar(r.flujo!).listos, plan.listos);
});

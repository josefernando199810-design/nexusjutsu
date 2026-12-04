import test from "node:test";
import assert from "node:assert/strict";
import { derivarSemillas, estimarMemoriaEtapa, normalizarArquitectura, parsearAspecto, resolucionParaAspecto, resolverNegativo, validarDimensiones, PERFILES, type Arquitectura } from "../../lib/lab/edicion/imagen-arquitectura.ts";
import { mapearReferencias, planificarCrearImagen, tareaDesdePeticion, type CatalogoTecnicas, type EntradaCrear } from "../../lib/lab/edicion/imagen-crear.ts";
import type { Capabilities, CapabilityName, ImageAccess, ImageRequest } from "../../lib/lab/edicion/imagen.ts";
import type { PlanSeleccion } from "../../lib/lab/seleccion/planificador.ts";

const ALL: CapabilityName[] = ["generar", "editar", "corregir-manos", "corregir-rostros", "corregir-ojos", "corregir-piel", "corregir-cabello", "corregir-proporciones", "detalle", "ampliar", "verificar"];
const caps: Capabilities = { available: ALL };
const access: ImageAccess = { userId: "u1", canUseCharacter: (_u, id) => id === "mio", canUseUpload: () => true };
const seleccion = (arq: string | null, ok = true): PlanSeleccion => ({
  ok, loras: [], workflow: null, registro: ["Modelo X: elegido (doble de prueba)."], bloqueos: ok ? [] : ["No hay ningún modelo instalado."], avisos: [],
  modelo: ok ? ({ resource: { name: "X", architecture: arq, memory: { measuredMB: null, estimatedMB: 6000 } }, modo: "vram", motivo: "doble" } as never) : null,
});
const catalogo: CatalogoTecnicas = { disponibles: [{ tecnica: "ip-adapter", arquitecturas: ["sdxl", "sd15"] }, { tecnica: "controlnet-pose", arquitecturas: ["sdxl"] }, { tecnica: "pulid", arquitecturas: ["flux"] }] };
const req: ImageRequest = { prompt: "una mujer en la playa", style: "Live Action", quality: "Medio" };
const entrada = (o: Partial<EntradaCrear> = {}): EntradaCrear => ({ req, opciones: { aspecto: "16:9", semillaBase: 1234, variantes: 3 }, caps, access, catalogo, seleccion: seleccion("SDXL 1.0"), ...o });

test("resolución: múltiplos y megapíxeles por arquitectura", () => {
  for (const arq of Object.keys(PERFILES) as Arquitectura[]) for (const a of ["1:1", "16:9", "9:16", "3:2", "4:5", "21:9"]) {
    const r = resolucionParaAspecto(arq, a);
    assert.ok(!("error" in r), `${arq} ${a}`);
    if ("error" in r) continue;
    assert.equal(r.width % PERFILES[arq].multiplo, 0);
    assert.equal(r.height % PERFILES[arq].multiplo, 0);
    assert.ok(r.width >= PERFILES[arq].ladoMin && r.height <= PERFILES[arq].ladoMax);
  }
  const s = resolucionParaAspecto("sdxl", "1:1");
  assert.ok(!("error" in s) && s.width === 1024 && s.height === 1024);
  const f = resolucionParaAspecto("sd15", "1:1");
  assert.ok(!("error" in f) && f.width === 512 && f.height === 512);
  const w = resolucionParaAspecto("sdxl", "16:9");
  assert.ok(!("error" in w) && w.width > w.height && w.desviacionPct < 5);
});
test("aspecto inválido o extremo -> mensaje en español", () => {
  assert.match((resolucionParaAspecto("flux", "abc") as { error: string }).error, /no válida/);
  assert.match((resolucionParaAspecto("flux", "10:1") as { error: string }).error, /extrema/);
  assert.equal(parsearAspecto("16/9"), 16 / 9);
  assert.equal(parsearAspecto(0), null);
});
test("dimensiones explícitas validadas", () => {
  assert.deepEqual(validarDimensiones("sdxl", 1024, 1024), []);
  assert.ok(validarDimensiones("sdxl", 1000, 1024).some((e) => /múltiplo de 64/.test(e)));
  assert.ok(validarDimensiones("sd15", 4096, 512).some((e) => /entre/.test(e)));
});
test("semillas reproducibles, distintas y validadas", () => {
  const a = derivarSemillas(42, 4), b = derivarSemillas(42, 4);
  assert.ok(Array.isArray(a) && Array.isArray(b));
  assert.deepEqual(a, b);
  assert.equal((a as { semilla: number }[])[0].semilla, 42);
  assert.equal(new Set((a as { semilla: number }[]).map((x) => x.semilla)).size, 4);
  assert.ok((a as { semilla: number }[]).every((x) => Number.isSafeInteger(x.semilla)));
  assert.match((derivarSemillas(-1, 2) as { error: string }).error, /semilla/);
  assert.match((derivarSemillas(1, 99) as { error: string }).error, /variantes/);
});
test("negativo: flux avisa, sdxl usa el por defecto", () => {
  const f = resolverNegativo("flux", "feo");
  assert.equal(f.usado, false); assert.equal(f.texto, ""); assert.match(f.avisos[0], /no usa prompt negativo/);
  assert.equal(resolverNegativo("flux", undefined).avisos.length, 0);
  assert.ok(resolverNegativo("sdxl", undefined).texto.length > 0);
  assert.equal(resolverNegativo("sdxl", " borroso ").texto, "borroso");
});
test("normalizarArquitectura", () => {
  assert.equal(normalizarArquitectura("SDXL 1.0"), "sdxl");
  assert.equal(normalizarArquitectura("flux.1-dev"), "flux");
  assert.equal(normalizarArquitectura("SD 1.5"), "sd15");
  assert.equal(normalizarArquitectura("wan2.2"), null);
});
test("referencias: técnica solo si el catálogo la declara", () => {
  const m = mapearReferencias([
    { index: 1, source: "subida", id: "a", role: "estilo" },
    { index: 2, source: "personaje", id: "mio", role: "personaje" },
    { index: 3, source: "subida", id: "b", role: "pose" },
  ], "sdxl", catalogo);
  assert.equal(m[0].tecnica, "ip-adapter");
  assert.equal(m[1].tecnica, null); assert.equal(m[1].estado, "no disponible"); assert.match(m[1].motivo, /pulid/);
  assert.equal(m[2].tecnica, "controlnet-pose"); assert.equal(m[2].rolCapacidad, "composicion");
  assert.equal(mapearReferencias([{ index: 1, source: "personaje", id: "mio", role: "personaje" }], "flux", catalogo)[0].tecnica, "pulid");
  assert.equal(mapearReferencias([{ index: 1, source: "subida", id: "a", role: "estilo" }], "sdxl", { disponibles: [] })[0].estado, "no disponible");
});
test("plan crear: variantes, resolución, memoria estimada, pico", () => {
  const p = planificarCrearImagen(entrada({ req: { ...req, prompt: "mira @1", references: [{ index: 1, source: "subida", id: "a", role: "estilo" }] } }));
  assert.ok(p.ok);
  if (!p.ok) return;
  assert.equal(p.arquitectura, "sdxl");
  assert.equal(p.variantes.length, 3);
  assert.deepEqual(p.variantes.map((v) => v.directorio), ["variante-01", "variante-02", "variante-03"]);
  assert.equal(p.width % 64, 0);
  assert.equal(p.referencias[0].tecnica, "ip-adapter");
  assert.ok(p.memoria.length >= 3 && p.memoria.every((m) => m.estimada === true && /ESTIMADO/.test(m.detalle)));
  assert.equal(p.picoVramMB, Math.max(...p.memoria.map((m) => m.vramMB)));
  assert.ok(p.avisos.some((a) => /ESTIMADAS/.test(a)));
  assert.ok(p.registroSeleccion.length > 0);
  assert.deepEqual(p.refinado.stages.map((s) => s.kind), ["base", "correccion", "detalles", "verificacion"]);
  assert.deepEqual(tareaDesdePeticion(req).capacidades, ["detalle"]);
});
test("plan crear: flux con negativo avisa; errores en español", () => {
  const p = planificarCrearImagen(entrada({ seleccion: seleccion("flux"), opciones: { aspecto: "1:1", semillaBase: 7, negativo: "feo" } }));
  assert.ok(p.ok && p.avisos.some((a) => /no usa prompt negativo/.test(a)));
  const sinModelo = planificarCrearImagen(entrada({ seleccion: seleccion(null, false) }));
  assert.ok(!sinModelo.ok && sinModelo.errores.some((e) => /modelo instalado/.test(e)));
  const rara = planificarCrearImagen(entrada({ seleccion: seleccion("wan2.2") }));
  assert.ok(!rara.ok && rara.errores.some((e) => /arquitectura/.test(e)));
  const dim = planificarCrearImagen(entrada({ req: { ...req, width: 1000, height: 1024 } }));
  assert.ok(!dim.ok && dim.errores.some((e) => /múltiplo/.test(e)));
  const sem = planificarCrearImagen(entrada({ opciones: { aspecto: "1:1", semillaBase: -5 } }));
  assert.ok(!sem.ok);
  const ed = planificarCrearImagen(entrada({ req: { ...req, sourceImageId: "x" } }));
  assert.ok(!ed.ok && ed.errores.some((e) => /Crear imagen/.test(e)));
});
test("memoria: crece con la resolución, la ampliación no", () => {
  assert.ok(estimarMemoriaEtapa("sdxl", "a", 2_000_000).vramMB > estimarMemoriaEtapa("sdxl", "a", 1_000_000).vramMB);
  assert.equal(estimarMemoriaEtapa("sdxl", "a", 60_000_000, { ampliacion: true }).vramMB, estimarMemoriaEtapa("sdxl", "a", 1_000_000, { ampliacion: true }).vramMB);
});

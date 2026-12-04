// Pruebas SIMULADAS (motores, biblioteca y memoria sintéticos, sin GPU): la selección automática no degrada en silencio.
import test from "node:test";
import assert from "node:assert/strict";
import type { DeclaracionMotor, Operacion } from "../../lib/lab/motores/declaracion.ts";
import { catalogoDeSerie } from "../../lib/lab/motores/catalogo.ts";
import { elegirMotor, type ContextoSeleccion, type TareaMotor } from "../../lib/lab/motores/selector.ts";
import { historialVacio, lectorDesde, registrarResultado } from "../../lib/lab/motores/historial.ts";
import { planificarSeleccion, type PeticionPlan } from "../../lib/lab/seleccion/planificador.ts";
import type { Resource } from "../../lib/lab/biblioteca/recurso.ts";

const GB = 1024;
function mk(id: string, o: Partial<DeclaracionMotor> = {}): DeclaracionMotor {
  return {
    id, nombre: id, tipo: "generacion", aliado: true, pesado: true, modelos: [], formatos: ["fp8"], operaciones: ["imagen-a-video"], dependencias: [],
    requisitos: [{ operacion: "imagen-a-video", formato: "fp8", vramMinMB: 8000, ramMinMB: 8000, estimado: true }],
    arquitecturasCuda: [], sistemas: ["linux", "windows"], optimizaciones: [], lora: { soporta: false, familias: [] },
    cancelacion: true, reanudacion: "paso", calidadEsperada: 90, velocidadRelativa: 5, disponibilidad: { sonda: "simulada" }, validacion: "Probado mediante simulación", ...o,
  };
}
const ctx = (o: Partial<ContextoSeleccion> = {}, ids: string[] = []): ContextoSeleccion => ({
  vramLibreMB: 24000, ramLibreMB: 64000, sistema: "linux", arquitecturaCuda: 89, disponibles: Object.fromEntries(ids.map((i) => [i, true])), ...o,
});

test("propiedad: el motor elegido siempre es compatible con la tarea (operación, modelo, LoRA, GPU, formato)", () => {
  const cat = catalogoDeSerie();
  const ids = cat.map((m) => m.id);
  const ops: Operacion[] = ["texto-a-imagen", "imagen-a-video", "texto-a-video", "animar-personaje", "restaurar", "interpolar"];
  const modelos = [undefined, "sdxl", "wan2.2-i2v-a14b", "wan2.1-t2v-14b", "desconocido"];
  const loras = [undefined, { familia: "wan" }, { familia: "sdxl" }, { familia: "inventada" }];
  let casos = 0, resueltos = 0;
  for (const operacion of ops) for (const modelo of modelos) for (const lora of loras) for (const vram of [6000, 16000, 24000, 80000]) for (const cuda of [75, 89, 120, null]) {
    const t: TareaMotor = { operacion, modelo, lora };
    const r = elegirMotor(t, cat, ctx({ vramLibreMB: vram, arquitecturaCuda: cuda }, ids));
    casos++;
    if (r.estado !== "elegido" && r.estado !== "propuesta-confirmacion") { assert.equal(r.motorId, undefined); continue; }
    resueltos++;
    const m = cat.find((x) => x.id === r.motorId)!;
    assert.ok(m.operaciones.includes(operacion), `${m.id} no hace ${operacion}`);
    if (modelo) assert.ok(m.modelos.length === 0 || m.modelos.includes(modelo), `${m.id} no admite ${modelo}`);
    if (lora) assert.ok(m.lora.soporta && m.lora.familias.includes(lora.familia), `${m.id} no admite LoRA ${lora.familia}`);
    const sm = Math.min(...(m.arquitecturasCuda.length ? m.arquitecturasCuda : [0]));
    if (m.arquitecturasCuda.length) assert.ok(typeof cuda === "number" && cuda >= sm, `${m.id} exige sm_${sm}`);
  }
  assert.ok(casos > 1000 && resueltos > 100, `casos ${casos}, resueltos ${resueltos}`);
});

test("entre compatibles gana la CALIDAD aunque el otro motor tenga mejor historial; el historial solo desempata", () => {
  const bueno = mk("bueno", { calidadEsperada: 92 });
  const estable = mk("estable", { calidadEsperada: 80 });
  let h = historialVacio();
  for (let i = 0; i < 4; i++) {
    h = registrarResultado(h, { motorId: "estable", modelo: "", operacion: "imagen-a-video", ok: true, duracionMs: 1000 });
    h = registrarResultado(h, { motorId: "bueno", modelo: "", operacion: "imagen-a-video", ok: i < 2, oom: i >= 2, duracionMs: 5000 });
  }
  const r = elegirMotor({ operacion: "imagen-a-video" }, [bueno, estable], ctx({ historial: lectorDesde(h) }, ["bueno", "estable"]));
  assert.equal(r.motorId, "bueno");
  // A igual calidad, con duración MEDIDA en el historial gana el más rápido medido (no el declarado más rápido).
  const a = mk("a", { velocidadRelativa: 9 }), b = mk("b", { velocidadRelativa: 2 });
  let h2 = historialVacio();
  h2 = registrarResultado(h2, { motorId: "a", modelo: "", operacion: "imagen-a-video", ok: true, duracionMs: 9000 });
  h2 = registrarResultado(h2, { motorId: "b", modelo: "", operacion: "imagen-a-video", ok: true, duracionMs: 1000 });
  assert.equal(elegirMotor({ operacion: "imagen-a-video" }, [a, b], ctx({ historial: lectorDesde(h2) }, ["a", "b"])).motorId, "b");
  // Sin datos medidos se usa la velocidad declarada (no se inventa).
  assert.equal(elegirMotor({ operacion: "imagen-a-video" }, [a, b], ctx({}, ["a", "b"])).motorId, "a");
});

test("falta de VRAM: sin pedir calidad, una cuantización peor NO se aplica en silencio (propuesta o esperar)", () => {
  const m = mk("m", { formatos: ["bf16", "fp8"], requisitos: [
    { operacion: "imagen-a-video", formato: "bf16", vramMinMB: 40000, ramMinMB: 8000, estimado: true },
    { operacion: "imagen-a-video", formato: "fp8", vramMinMB: 12000, ramMinMB: 8000, estimado: true },
  ] });
  const t: TareaMotor = { operacion: "imagen-a-video" }; // calidadSolicitada por defecto = 0
  const r = elegirMotor(t, [m], ctx({ vramLibreMB: 16000, vramTotalMB: 48000 }, ["m"]));
  assert.equal(r.estado, "propuesta-confirmacion");
  assert.equal(r.requiereConfirmacion, true);
  assert.match(r.motivo, /mejor alcanzable/);
  // El usuario acepta explícitamente: se usa fp8 sin más.
  const ok = elegirMotor({ ...t, aceptaMenorCalidad: true }, [m], ctx({ vramLibreMB: 16000, vramTotalMB: 48000 }, ["m"]));
  assert.equal(ok.estado, "elegido");
  assert.equal(ok.formato, "fp8");
  // Si la GPU no llega ni vaciada a bf16, fp8 es lo mejor posible y no requiere confirmación.
  assert.equal(elegirMotor(t, [m], ctx({ vramLibreMB: 16000 }, ["m"])).estado, "elegido");
});

test("pocos pasos, VAE ligero y cuantización restan calidad: LightX2V no los aplica solo", () => {
  const l = catalogoDeSerie().filter((m) => m.id === "lightx2v");
  const t: TareaMotor = { operacion: "imagen-a-video", modelo: "wan2.2-i2v-a14b" };
  // 13 GB libres (48 GB totales): bf16 completo no cabe ahora; lo que sí cabe usa pocos pasos / VAE ligero / cuantización.
  const r = elegirMotor(t, l, ctx({ vramLibreMB: 13 * GB, ramLibreMB: 70 * GB, vramTotalMB: 48 * GB, ramTotalMB: 128 * GB, arquitecturaCuda: 89 }, ["lightx2v"]));
  assert.equal(r.estado, "propuesta-confirmacion");
  assert.ok((r.calidadEfectiva ?? 100) < 88);
  const ok = elegirMotor({ ...t, aceptaMenorCalidad: true }, l, ctx({ vramLibreMB: 13 * GB, ramLibreMB: 70 * GB, vramTotalMB: 48 * GB, ramTotalMB: 128 * GB, arquitecturaCuda: 89 }, ["lightx2v"]));
  assert.equal(ok.estado, "elegido");
});

test("LightX2V solo cuando su declaración cubre la tarea", () => {
  const cat = catalogoDeSerie();
  const todos = cat.map((m) => m.id);
  const sinLx = (r: ReturnType<typeof elegirMotor>) => assert.notEqual(r.motorId, "lightx2v");
  sinLx(elegirMotor({ operacion: "texto-a-imagen", modelo: "sdxl" }, cat, ctx({}, todos))); // modelo fuera de su lista
  sinLx(elegirMotor({ operacion: "imagen-a-video", modelo: "wan2.2-i2v-a14b", lora: { familia: "sdxl" } }, cat, ctx({}, todos))); // LoRA fuera de familias
  sinLx(elegirMotor({ operacion: "imagen-a-video", modelo: "wan2.2-i2v-a14b" }, cat, ctx({ arquitecturaCuda: 75 }, todos))); // GPU < sm_80
  sinLx(elegirMotor({ operacion: "imagen-a-video", modelo: "wan2.2-i2v-a14b" }, cat, ctx({}, todos.filter((i) => i !== "lightx2v")))); // no disponible
  const r = elegirMotor({ operacion: "animar-personaje", modelo: "wan2.2-i2v-a14b" }, cat, ctx({}, todos)); // operación que no declara
  sinLx(r);
});

test("motor fijado por el usuario: se respeta o se bloquea; nunca lo sustituye otro", () => {
  const cat = catalogoDeSerie();
  const todos = cat.map((m) => m.id);
  const fuera = elegirMotor({ operacion: "texto-a-video", modelo: "wan2.1-t2v-14b", motorForzado: "comfyui" }, cat, ctx({}, todos));
  assert.equal(fuera.estado, "no-disponible");
  assert.equal(fuera.motorId, undefined);
  const sinMem = elegirMotor({ operacion: "imagen-a-video", modelo: "wan2.2-i2v-a14b", motorForzado: "lightx2v" }, cat, ctx({ vramLibreMB: 4000, vramTotalMB: 80000 }, todos));
  assert.ok(sinMem.estado === "esperar" && sinMem.motorId === undefined, sinMem.estado);
  const ok = elegirMotor({ operacion: "imagen-a-video", modelo: "wan2.2-i2v-a14b", motorForzado: "lightx2v" }, cat, ctx({}, todos));
  assert.equal(ok.motorId, "lightx2v");
});

// ----------------------------------------------------------------- planificador (modelo, LoRA)
const lic = () => ({ name: "Apache-2.0", url: "https://example.org/l", kind: "open" as const, personalUse: true, commercialUse: "yes" as const, commercialNote: null, excludedRegions: [] as ("US" | "EU" | "UK" | "KR" | "OTHER")[], verifiedAt: "2026-12-01" });
const res = (id: string, over: Partial<Resource> = {}): Resource => ({
  id, name: id, kind: "checkpoint", architecture: "sdxl", baseModel: "sdxl-1.0", format: "safetensors", version: "1.0",
  source: { origin: "local", url: null, retrievedAt: null }, license: lic(), sizeBytes: 100, sha256: "a".repeat(64),
  dependencies: [], capabilities: [], conflictsWith: [], memory: { estimatedMB: 7000, measuredMB: null }, tests: [],
  physicalPath: `/m/${id}.safetensors`, references: [], inventory: "verificado", usage: "activado-automatico", ...over,
});
const bien = (n: number) => Array.from({ length: n }, () => ({ at: "2026-12-01", kind: "valoracion" as const, passed: true, rating: 5 }));
const peticion = (over: Partial<PeticionPlan> = {}): PeticionPlan => ({
  tarea: { tipo: "imagen", capacidades: ["piel realista"], estilo: "Live Action", etapa: "base" },
  recursos: [], workflows: [], memoria: { vramLibreMB: 14000, ramLibreMB: 24000, permitirDescargaParcial: false },
  entorno: { acceptedFormats: ["safetensors"], installedNodes: {}, installedResourceIds: [], license: { region: "EU", purpose: "personal", authorizations: [], now: new Date("2026-12-03") } },
  ...over,
});

test("planificador: el rendimiento (descarga parcial) no desbanca a un modelo con más evidencia de calidad", () => {
  const recursos = [
    res("rapido", { capabilities: ["piel-realista"], memory: { estimatedMB: 7000, measuredMB: null }, tests: bien(2) }),
    res("mejor", { capabilities: ["piel-realista"], memory: { estimatedMB: 20000, measuredMB: null }, tests: bien(4) }),
  ];
  const plan = planificarSeleccion(peticion({ recursos, memoria: { vramLibreMB: 14000, ramLibreMB: 30000, permitirDescargaParcial: true } }));
  assert.equal(plan.modelo?.resource.id, "mejor");
  assert.equal(plan.modelo?.modo, "descarga-parcial");
  assert.ok(plan.avisos.some((a) => /más lento/.test(a)));
  // A igual calidad, gana el que cabe en VRAM.
  const iguales = [res("a-grande", { capabilities: ["piel-realista"], memory: { estimatedMB: 20000, measuredMB: null } }), res("z-cabe", { capabilities: ["piel-realista"] })];
  assert.equal(planificarSeleccion(peticion({ recursos: iguales, memoria: { vramLibreMB: 14000, ramLibreMB: 30000, permitirDescargaParcial: true } })).modelo?.resource.id, "z-cabe");
});

test("planificador: un modelo desconectado o que no cabe NO se sustituye en silencio si lo fijó el usuario", () => {
  const recursos = [res("fijo", { inventory: "faltante" }), res("otro", { capabilities: ["piel-realista"] })];
  const plan = planificarSeleccion(peticion({ recursos, fijado: { modeloId: "fijo" } }));
  assert.equal(plan.ok, false);
  assert.equal(plan.modelo, null);
  assert.match(plan.bloqueos.join(" "), /No se sustituye automáticamente/);
});

test("planificador: LoRA fijado incompatible, desactivado o ausente bloquea; ninguno se aplica en silencio", () => {
  const base = res("base", { capabilities: ["piel-realista"] });
  const flux = res("lora-flux", { kind: "lora", architecture: "flux", baseModel: "flux-dev" });
  const off = res("lora-off", { kind: "lora", capabilities: ["piel-realista"], usage: "desactivado" });
  const inc = res("lora-inc", { kind: "lora", capabilities: ["piel-realista"], usage: "incompatible" });
  for (const id of ["lora-flux", "lora-off", "lora-inc", "no-existe"]) {
    const plan = planificarSeleccion(peticion({ recursos: [base, flux, off, inc], fijado: { loraIds: [id] } }));
    assert.equal(plan.ok, false, id);
    assert.ok(!plan.loras.some((l) => l.resource.id === id), id);
    assert.ok(plan.bloqueos.length > 0, id);
  }
});

test("planificador: LoRA con arquitectura desconocida no se aplica y el bloqueo explica por qué", () => {
  const base = res("base", { capabilities: ["piel-realista"] });
  const raro = res("lora-raro", { kind: "lora", architecture: null as unknown as string, capabilities: ["piel-realista"] });
  const plan = planificarSeleccion(peticion({ recursos: [base, raro], fijado: { loraIds: ["lora-raro"] } }));
  assert.equal(plan.ok, false);
  assert.match(plan.bloqueos.join(" "), /lora-raro/);
  assert.doesNotMatch(plan.bloqueos.join(" "), /:\s*$/);
});

test("planificador: si el modelo del workflow probado ya no se puede usar, se avisa del cambio (no solo en el registro)", () => {
  const probadoRes = res("probado", { memory: { estimatedMB: 30000, measuredMB: null } });
  const otro = res("otro", { capabilities: ["piel-realista"] });
  const wf = { workflow: { id: "w", nombre: "mi flujo", descripcion: "", etiquetas: [], origen: "privado", procedencia: null, ownerId: "ana", visibilidad: "privado", activo: true, herramienta: null, tipo: "imagen", formato: "api", versionActual: 1, hashActual: "h", nodos: [], modelos: ["probado"], validacion: { valido: true, requiereConversion: false, errores: 0, advertencias: 0, nodosFaltantes: [], validadoConEsquema: true }, createdAt: "2026-12-01", updatedAt: "2026-12-01" }, stats: { ejecuciones: 5, exitos: 5, tasaExito: 1, valoraciones: 5, valoracionMedia: 5, duracionMedianaMs: null, vramPicoMaxMb: null } };
  const plan = planificarSeleccion(peticion({ recursos: [probadoRes, otro], workflows: [wf as never] }));
  assert.equal(plan.modelo?.resource.id, "otro");
  assert.ok(plan.avisos.some((a) => /workflow probado «mi flujo»/.test(a)), "falta aviso");
});

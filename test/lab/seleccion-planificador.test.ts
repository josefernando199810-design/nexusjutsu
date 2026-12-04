// Pruebas SIMULADAS (biblioteca y memoria inventadas, sin GPU ni modelos) del planificador conjunto modelo/LoRA/workflow.
import test from "node:test";
import assert from "node:assert/strict";
import type { Resource } from "../../lib/lab/biblioteca/recurso.ts";
import type { Candidato } from "../../lib/lab/workflows/aprendizaje.ts";
import type { WorkflowFila } from "../../lib/lab/workflows/biblioteca.ts";
import { planificarSeleccion, type PeticionPlan } from "../../lib/lab/seleccion/planificador.ts";

const lic = () => ({ name: "Apache-2.0", url: "https://example.org/lic", kind: "open" as const, personalUse: true, commercialUse: "yes" as const, commercialNote: null, excludedRegions: [] as ("US" | "EU" | "UK" | "KR" | "OTHER")[], verifiedAt: "2026-12-01" });
const res = (id: string, over: Partial<Resource> = {}): Resource => ({
  id, name: id, kind: "checkpoint", architecture: "sdxl", baseModel: "sdxl-1.0", format: "safetensors", version: "1.0",
  source: { origin: "local", url: null, retrievedAt: null }, license: lic(), sizeBytes: 100, sha256: "a".repeat(64),
  dependencies: [], capabilities: [], conflictsWith: [], memory: { estimatedMB: 7000, measuredMB: null }, tests: [],
  physicalPath: `/m/${id}.safetensors`, references: [], inventory: "verificado", usage: "activado-automatico", ...over,
});
const bien = (n: number) => Array.from({ length: n }, () => ({ at: "2026-12-01", kind: "valoracion" as const, passed: true, rating: 5 }));
const wf = (id: string, over: Partial<WorkflowFila> = {}): WorkflowFila => ({
  id, nombre: id, descripcion: "", etiquetas: [], origen: "privado", procedencia: null, ownerId: "ana", visibilidad: "privado", activo: true,
  herramienta: null, tipo: "imagen", formato: "api", versionActual: 1, hashActual: "h", nodos: ["KSampler"], modelos: [],
  validacion: { valido: true, requiereConversion: false, errores: 0, advertencias: 0, nodosFaltantes: [], validadoConEsquema: true },
  createdAt: "2026-12-01", updatedAt: "2026-12-01", ...over,
});
const stats = (exitos: number, valoracion: number | null) => ({ ejecuciones: exitos, exitos, tasaExito: exitos ? 1 : 0, valoraciones: valoracion === null ? 0 : exitos, valoracionMedia: valoracion, duracionMedianaMs: null, vramPicoMaxMb: null });
const cand = (w: WorkflowFila, exitos = 0, valoracion: number | null = null): Candidato => ({ workflow: w, stats: stats(exitos, valoracion) });

const peticion = (over: Partial<PeticionPlan> = {}): PeticionPlan => ({
  tarea: { tipo: "imagen", capacidades: ["piel realista"], estilo: "Live Action", etapa: "base", texto: "retrato realista" },
  recursos: [], workflows: [],
  memoria: { vramLibreMB: 14000, ramLibreMB: 24000, permitirDescargaParcial: false },
  entorno: { acceptedFormats: ["safetensors", "gguf"], installedNodes: {}, installedResourceIds: [], license: { region: "EU", purpose: "personal", authorizations: [], now: new Date("2026-12-03") } },
  ...over,
});

test("elige el modelo que cabe y cubre lo pedido; los LoRA se ajustan a SU arquitectura y a la VRAM restante", () => {
  const recursos = [
    res("enorme", { capabilities: ["piel-realista", "estilo:live-action"], memory: { estimatedMB: 20000, measuredMB: null } }),
    res("realista", { capabilities: ["piel-realista", "estilo:live-action"], memory: { estimatedMB: 7000, measuredMB: 6900 }, tests: bien(3) }),
    res("anime", { capabilities: ["estilo:anime-2.5d"] }),
    res("flux", { architecture: "flux", baseModel: "flux-dev", capabilities: ["piel-realista"] }),
    res("lora-piel", { kind: "lora", capabilities: ["piel-realista"], memory: { estimatedMB: 400, measuredMB: null } }),
    res("lora-flux", { kind: "lora", architecture: "flux", baseModel: "flux-dev", capabilities: ["piel-realista"], memory: { estimatedMB: 400, measuredMB: null } }),
    res("lora-gorda", { kind: "lora", capabilities: ["piel-realista", "detalle"], memory: { estimatedMB: 9000, measuredMB: null } }),
  ];
  const plan = planificarSeleccion(peticion({ recursos, tarea: { tipo: "imagen", capacidades: ["piel realista", "detalle"], estilo: "Live Action", etapa: "base" } }));
  assert.equal(plan.ok, true, plan.bloqueos.join(" | "));
  assert.equal(plan.modelo?.resource.id, "realista");
  assert.equal(plan.modelo?.modo, "vram");
  assert.deepEqual(plan.loras.map((l) => l.resource.id), ["lora-piel"]);
  const texto = plan.registro.join("\n");
  assert.match(texto, /enorme descartado: necesita 20000 MB/);
  assert.match(texto, /anime descartado: es de otro estilo/);
  assert.match(texto, /lora-flux porque no es compatible/);
  assert.match(texto, /lora-gorda porque .*9000 MB/);
  assert.equal(plan.workflow?.estrategia, "construir_nuevo");
});

test("un workflow privado probado impone su modelo aunque otro puntúe más", () => {
  const recursos = [
    res("mejor", { capabilities: ["piel-realista", "estilo:live-action"], tests: bien(4) }),
    res("probado", { capabilities: [] }),
  ];
  const w = wf("retratos", { modelos: ["probado.safetensors"], etiquetas: ["piel-realista"] });
  const plan = planificarSeleccion(peticion({ recursos, workflows: [cand(w, 5, 4.6)] }));
  assert.equal(plan.modelo?.resource.id, "probado");
  assert.match(plan.modelo!.motivo, /workflow probado «retratos»/);
  assert.equal(plan.workflow?.estrategia, "reutilizar_privado");
  assert.equal(plan.workflow?.workflowId, "retratos");
});

test("un workflow probado cuyo modelo no cabe se descarta y se elige otro modelo", () => {
  const recursos = [res("grande", { memory: { estimatedMB: 30000, measuredMB: null } }), res("normal", { capabilities: ["piel-realista"] })];
  const w = wf("pesado", { modelos: ["grande.safetensors"], etiquetas: ["piel-realista"] });
  const plan = planificarSeleccion(peticion({ recursos, workflows: [cand(w, 9, 5)] }));
  assert.equal(plan.modelo?.resource.id, "normal");
  assert.match(plan.registro.join("\n"), /«pesado» descartado: su modelo grande necesita 30000 MB/);
  assert.notEqual(plan.workflow?.workflowId, "pesado");
});

test("workflow que pide un modelo no instalado se descarta con el motivo", () => {
  const recursos = [res("base", { capabilities: ["piel-realista"] }), res("falta", { inventory: "faltante" })];
  const w = wf("necesita-falta", { modelos: ["falta.safetensors"] });
  const plan = planificarSeleccion(peticion({ recursos, workflows: [cand(w, 9, 5)] }));
  assert.match(plan.registro.join("\n"), /usa falta\.safetensors, que no está instalado/);
  assert.equal(plan.workflow?.estrategia, "construir_nuevo");
});

test("descarga parcial solo si el perfil la permite, y avisa; si no, bloquea sin inventar", () => {
  const recursos = [res("flux-grande", { architecture: "flux", capabilities: ["piel-realista"], memory: { estimatedMB: 22000, measuredMB: null } })];
  const permitido = planificarSeleccion(peticion({ recursos, memoria: { vramLibreMB: 14000, ramLibreMB: 24000, permitirDescargaParcial: true } }));
  assert.equal(permitido.ok, true);
  assert.equal(permitido.modelo?.modo, "descarga-parcial");
  assert.match(permitido.avisos.join(" "), /más lento/);
  const prohibido = planificarSeleccion(peticion({ recursos }));
  assert.equal(prohibido.ok, false);
  assert.equal(prohibido.modelo, null);
  assert.match(prohibido.bloqueos.join(" "), /No hay ningún modelo/);
  assert.match(prohibido.registro.join(" "), /el perfil no permite descarga parcial/);
});

test("fijado a mano: se respeta aunque sea solo manual; si es incompatible bloquea y no sustituye", () => {
  const recursos = [res("manual", { usage: "solo-manual" }), res("auto", { capabilities: ["piel-realista"] }), res("nc", { license: { ...lic(), excludedRegions: ["EU"] } })];
  const a = planificarSeleccion(peticion({ recursos, fijado: { modeloId: "manual" } }));
  assert.equal(a.modelo?.resource.id, "manual");
  assert.match(a.modelo!.motivo, /lo elegiste tú/);
  const sinFijar = planificarSeleccion(peticion({ recursos }));
  assert.equal(sinFijar.modelo?.resource.id, "auto");
  assert.match(sinFijar.registro.join(" "), /manual descartado: está en «solo-manual»/);
  const b = planificarSeleccion(peticion({ recursos, fijado: { modeloId: "nc" } }));
  assert.equal(b.ok, false);
  assert.equal(b.modelo, null);
  assert.match(b.bloqueos[0], /no se puede usar: no es compatible.*No se sustituye/);
});

test("LoRA fijado: incompatible bloquea; compatible cuenta para el máximo y excluye a los que chocan con él", () => {
  const recursos = [
    res("base", { capabilities: ["piel-realista"] }),
    res("mio", { kind: "lora", usage: "solo-manual", conflictsWith: ["choca"], memory: { estimatedMB: 300, measuredMB: null } }),
    res("choca", { kind: "lora", capabilities: ["piel-realista"], memory: { estimatedMB: 300, measuredMB: null } }),
    res("otro", { kind: "lora", capabilities: ["piel-realista"], memory: { estimatedMB: 300, measuredMB: null } }),
    res("flux-l", { kind: "lora", architecture: "flux", baseModel: "flux-dev", memory: { estimatedMB: 300, measuredMB: null } }),
  ];
  const ok = planificarSeleccion(peticion({ recursos, fijado: { loraIds: ["mio"] }, maxLoras: 2 }));
  assert.deepEqual(ok.loras.map((l) => l.resource.id), ["mio", "otro"], ok.registro.join("\n"));
  assert.match(ok.registro.join(" "), /choca porque no se puede combinar con mio, que elegiste tú/);
  const mal = planificarSeleccion(peticion({ recursos, fijado: { loraIds: ["flux-l"] } }));
  assert.equal(mal.ok, false);
  assert.match(mal.bloqueos.join(" "), /flux-l\) no es compatible con base/);
});

test("vídeo solo considera modelos de vídeo; sin ellos bloquea", () => {
  const recursos = [res("img", { capabilities: ["piel-realista"] }), res("wan", { kind: "diffusion-video", architecture: "wan2.2", baseModel: "wan2.2", capabilities: ["piel-realista"] })];
  const v = planificarSeleccion(peticion({ recursos, tarea: { tipo: "video", capacidades: ["piel realista"], estilo: "Auto", etapa: "base" } }));
  assert.equal(v.modelo?.resource.id, "wan");
  const sinVideo = planificarSeleccion(peticion({ recursos: [recursos[0]], tarea: { tipo: "video", capacidades: [], estilo: "Auto", etapa: "base" } }));
  assert.equal(sinVideo.ok, false);
});

test("determinista: el orden de entrada no cambia el plan", () => {
  const recursos = [res("a", { capabilities: ["piel-realista"] }), res("b", { capabilities: ["piel-realista"] }), res("l1", { kind: "lora", capabilities: ["piel-realista"] }), res("l2", { kind: "lora", capabilities: ["piel-realista"] })];
  const p1 = planificarSeleccion(peticion({ recursos }));
  const p2 = planificarSeleccion(peticion({ recursos: [...recursos].reverse() }));
  assert.equal(p1.modelo?.resource.id, p2.modelo?.resource.id);
  assert.deepEqual(p1.loras.map((l) => l.resource.id), p2.loras.map((l) => l.resource.id));
  assert.equal(p1.modelo?.resource.id, "a");
});

test("memoria desconocida: no inventa cifras, avisa y deja la comprobación para la carga", () => {
  const recursos = [res("x", { capabilities: ["piel-realista"], memory: { estimatedMB: null, measuredMB: null } })];
  const p = planificarSeleccion(peticion({ recursos, memoria: { vramLibreMB: null, ramLibreMB: null, permitirDescargaParcial: false } }));
  assert.equal(p.ok, true);
  assert.equal(p.modelo?.modo, "desconocida");
  assert.match(p.avisos.join(" "), /se comprobará al cargar/);
});

// Selección automática conjunta de modelo base, LoRA y workflow para una tarea (prioridad 2, fases 5/6).
// Qué hace: una función PURA y determinista que, con la biblioteca de recursos, los workflows con su historial y la
// memoria disponible, decide en este orden y explica cada paso en español:
//   1. Workflows utilizables: descarta los que piden modelos que no están instalados o que no caben en la memoria.
//   2. Si hay un workflow privado PROBADO (chooseStrategy = reutilizar_privado), su modelo manda: lo probado gana.
//   3. Si no, elige el modelo base: instalado/verificado, uso automático, compatible (licencia, formato, nodos), del
//      tipo que pide la tarea, que cabe en VRAM (o, si el perfil lo permite, con descarga parcial a RAM, avisando de
//      que será más lento), y con más capacidades pedidas y más evidencia registrada.
//   4. LoRA con selectLoras() contra la arquitectura/modelo base ELEGIDOS y la VRAM que queda tras el modelo.
//   5. Workflow con chooseStrategy() incluyendo el modelo y los LoRA elegidos como términos del objetivo.
// Lo fijado a mano por el usuario (modelo o LoRA) se respeta aunque esté en "solo manual", pero nunca si es
// incompatible: en ese caso se BLOQUEA con el motivo y no se sustituye en silencio.
// Integración: `recursos` sale de la biblioteca central (lib/lab/biblioteca), `workflows` de armarCandidatos()
// (lib/lab/workflows/aprendizaje.ts), la memoria de lib/lab/recursos/snapshot.ts + perfiles.ts (perfil elegido), y el
// contexto de licencia/nodos de lib/lab/biblioteca/compatibilidad.ts. El planificador de etapas consume el plan.
// Sin verificar: cifras de memoria reales (las estimadas se marcan), vocabulario real de capacidades, GPU.
import { checkCompatibility, type CompatTarget } from "../biblioteca/compatibilidad.ts";
import { effectiveMemoryMB, type Resource, type ResourceKind } from "../biblioteca/recurso.ts";
import { normalizeTag, selectLoras, type Chosen, type Stage, type Style, type WeightPolicy } from "../biblioteca/seleccion.ts";
import { chooseStrategy, type Candidato, type Decision } from "../workflows/aprendizaje.ts";
import type { TipoWorkflow } from "../workflows/biblioteca.ts";

export type Tarea = {
  tipo: TipoWorkflow;
  herramienta?: string;
  capacidades: string[]; // lo que se pide: "piel-realista", "pocos-pasos"…
  estilo: Style;
  etapa: Stage;
  texto?: string; // descripción libre (ayuda a elegir workflow parecido)
};

export type Memoria = {
  vramLibreMB: number | null; // VRAM utilizable ya descontado el margen del perfil; null = desconocida
  ramLibreMB: number | null; // RAM utilizable para descarga parcial
  permitirDescargaParcial: boolean; // lo decide el perfil (económico/equilibrado sí; máxima calidad segura no)
};

export type Entorno = Omit<CompatTarget, "architecture" | "baseModel" | "availableMemoryMB">;

export type PeticionPlan = {
  tarea: Tarea;
  recursos: Resource[];
  workflows: Candidato[];
  memoria: Memoria;
  entorno: Entorno;
  fijado?: { modeloId?: string; loraIds?: string[] };
  maxLoras?: number;
  pesos?: Partial<WeightPolicy>;
};

export type ModoMemoria = "vram" | "descarga-parcial" | "desconocida";
export type ModeloElegido = { resource: Resource; modo: ModoMemoria; motivo: string };
export type PlanSeleccion = {
  ok: boolean;
  modelo: ModeloElegido | null;
  loras: Chosen[];
  workflow: Decision | null;
  registro: string[]; // explicación paso a paso, en español
  bloqueos: string[]; // por qué no se puede ejecutar (vacío si ok)
  avisos: string[];
};

const TIPOS_MODELO: Record<TipoWorkflow, ResourceKind[]> = {
  imagen: ["checkpoint", "diffusion-image"],
  edicion: ["checkpoint", "diffusion-image"],
  video: ["diffusion-video"],
  utilidad: ["checkpoint", "diffusion-image", "diffusion-video"],
};
const instalado = (r: Resource) => r.inventory === "instalado" || r.inventory === "verificado";
const nombreArchivo = (r: Resource): string[] => {
  const nombres = [r.name.toLowerCase()];
  if (r.physicalPath) nombres.push(r.physicalPath.split(/[\\/]/).pop()!.toLowerCase());
  return nombres;
};

function evidencia(r: Resource): number {
  return r.tests.filter((t) => t.passed && (t.rating ?? 0) >= 4).length;
}

function encaje(mem: number | null, m: Memoria): { modo: ModoMemoria; cabe: boolean; texto: string } {
  if (mem === null || m.vramLibreMB === null) return { modo: "desconocida", cabe: true, texto: "sin cifra de memoria fiable: se comprobará al cargar" };
  if (mem <= m.vramLibreMB) return { modo: "vram", cabe: true, texto: `cabe en VRAM (${mem} de ${m.vramLibreMB} MB)` };
  if (m.permitirDescargaParcial && m.ramLibreMB !== null && mem <= m.vramLibreMB + m.ramLibreMB) {
    return { modo: "descarga-parcial", cabe: true, texto: `no cabe entero en VRAM (${mem} > ${m.vramLibreMB} MB); se usará descarga parcial a RAM, más lento` };
  }
  return { modo: "vram", cabe: false, texto: `necesita ${mem} MB y solo hay ${m.vramLibreMB} MB de VRAM${m.permitirDescargaParcial ? ` + ${m.ramLibreMB ?? 0} MB de RAM` : " y el perfil no permite descarga parcial"}` };
}

export function planificarSeleccion(p: PeticionPlan): PlanSeleccion {
  const registro: string[] = [];
  const bloqueos: string[] = [];
  const avisos: string[] = [];
  const tipos = TIPOS_MODELO[p.tarea.tipo];
  const caps = p.tarea.capacidades.map(normalizeTag);
  const estiloTag = p.tarea.estilo === "Auto" ? null : `estilo:${normalizeTag(p.tarea.estilo)}`;
  const instaladosPorNombre = new Map<string, Resource>();
  for (const r of p.recursos) if (instalado(r)) for (const n of nombreArchivo(r)) instaladosPorNombre.set(n, r);
  const objetivoBase = (modelos: string[]) => ({ tipo: p.tarea.tipo, herramienta: p.tarea.herramienta, texto: p.tarea.texto, etiquetas: caps, modelos });
  const compatModelo = (r: Resource) => checkCompatibility(r, { ...p.entorno, architecture: r.architecture ?? "", baseModel: null, availableMemoryMB: null });

  const evaluarModelo = (r: Resource, manual: boolean): { ok: boolean; motivo: string; modo: ModoMemoria } => {
    if (!tipos.includes(r.kind)) return { ok: false, motivo: `es de tipo ${r.kind} y la tarea necesita ${tipos.join(" o ")}`, modo: "vram" };
    if (!instalado(r)) return { ok: false, motivo: r.inventory === "faltante" ? "falta en el disco" : "no hay evidencia de que esté instalado", modo: "vram" };
    if (!manual && r.usage !== "activado-automatico") return { ok: false, motivo: `está en «${r.usage}» y no se elige automáticamente`, modo: "vram" };
    if (r.usage === "incompatible" || r.usage === "desactivado") return { ok: false, motivo: `está «${r.usage}»`, modo: "vram" };
    const c = compatModelo(r);
    if (!c.compatible) return { ok: false, motivo: `no es compatible: ${c.explanations.map((e) => e.motivo).join(" ") || "no se pudo verificar"}`, modo: "vram" };
    const e = encaje(effectiveMemoryMB(r), p.memoria);
    if (!e.cabe) return { ok: false, motivo: e.texto, modo: e.modo };
    const estimada = r.memory.measuredMB === null && r.memory.estimatedMB !== null ? " (cifra estimada, no medida)" : "";
    return { ok: true, motivo: e.texto + estimada, modo: e.modo };
  };

  // 1. Workflows utilizables (sus modelos están instalados y el principal cabe).
  const utilizables: Candidato[] = [];
  // Un workflow privado con ejecuciones correctas que se descarta se AVISA (no solo se anota en el registro).
  const avisarDescarte = (c: Candidato, motivo: string) => {
    if (c.workflow.origen === "privado" && c.stats.exitos > 0) avisos.push(`Tu workflow probado «${c.workflow.nombre}» no se puede usar (${motivo}); el plan usa otra opción: revisa el plan antes de ejecutar.`);
  };
  for (const c of p.workflows) {
    const faltan = c.workflow.modelos.filter((m) => !instaladosPorNombre.has(m.toLowerCase()));
    if (faltan.length) { registro.push(`Workflow «${c.workflow.nombre}» descartado: usa ${faltan.join(", ")}, que no está instalado.`); avisarDescarte(c, `usa ${faltan.join(", ")}, que no está instalado`); continue; }
    const principal = c.workflow.modelos.map((m) => instaladosPorNombre.get(m.toLowerCase())!).find((r) => tipos.includes(r.kind));
    if (principal) {
      const e = encaje(effectiveMemoryMB(principal), p.memoria);
      if (!e.cabe) { registro.push(`Workflow «${c.workflow.nombre}» descartado: su modelo ${principal.name} ${e.texto}.`); avisarDescarte(c, `su modelo ${principal.name} ${e.texto}`); continue; }
    }
    utilizables.push(c);
  }

  // 2/3. Modelo base.
  let modelo: ModeloElegido | null = null;
  const fijadoModelo = p.fijado?.modeloId ? p.recursos.find((r) => r.id === p.fijado!.modeloId) : undefined;
  if (p.fijado?.modeloId) {
    if (!fijadoModelo) bloqueos.push("El modelo que elegiste ya no está en la biblioteca.");
    else {
      const ev = evaluarModelo(fijadoModelo, true);
      if (ev.ok) { modelo = { resource: fijadoModelo, modo: ev.modo, motivo: `lo elegiste tú; ${ev.motivo}` }; registro.push(`Modelo ${fijadoModelo.name}: elegido por ti (${ev.motivo}).`); }
      else bloqueos.push(`El modelo que elegiste (${fijadoModelo.name}) no se puede usar: ${ev.motivo}. No se sustituye automáticamente.`);
    }
  } else {
    const previa = chooseStrategy(objetivoBase([]), utilizables);
    const probado = previa.estrategia === "reutilizar_privado" ? utilizables.find((c) => c.workflow.id === previa.workflowId) : undefined;
    const delProbado = probado?.workflow.modelos.map((m) => instaladosPorNombre.get(m.toLowerCase())!).find((r) => tipos.includes(r.kind));
    if (delProbado) {
      const ev = evaluarModelo(delProbado, true);
      if (ev.ok) { modelo = { resource: delProbado, modo: ev.modo, motivo: `lo usa tu workflow probado «${probado!.workflow.nombre}»; ${ev.motivo}` }; registro.push(`Modelo ${delProbado.name}: lo usa el workflow probado «${probado!.workflow.nombre}» (${ev.motivo}).`); }
      else {
        registro.push(`El workflow probado «${probado!.workflow.nombre}» usa ${delProbado.name}, pero ${ev.motivo}; se busca otro modelo.`);
        avisos.push(`Tu workflow probado «${probado!.workflow.nombre}» usa ${delProbado.name}, que no se puede usar (${ev.motivo}); se propone otro modelo distinto: revisa el plan antes de ejecutar.`);
      }
    }
    if (!modelo) {
      type Punt = { r: Resource; s: number; modo: ModoMemoria; motivo: string };
      const opciones: Punt[] = [];
      for (const r of p.recursos.filter((x) => tipos.includes(x.kind))) {
        const ev = evaluarModelo(r, false);
        if (!ev.ok) { registro.push(`Modelo ${r.name} descartado: ${ev.motivo}.`); continue; }
        const rc = r.capabilities.map(normalizeTag);
        const estilos = rc.filter((c) => c.startsWith("estilo:"));
        if (estiloTag && estilos.length > 0 && !estilos.includes(estiloTag)) { registro.push(`Modelo ${r.name} descartado: es de otro estilo distinto de ${p.tarea.estilo}.`); continue; }
        const aciertos = caps.filter((c) => rc.includes(c)).length;
        const s = aciertos * 2 + (estiloTag && estilos.includes(estiloTag) ? 1 : 0) + (r.inventory === "verificado" ? 0.5 : 0) + Math.min(evidencia(r), 4) * 0.5 + (r.memory.measuredMB !== null ? 0.25 : 0); // el rendimiento (descarga parcial) NO resta puntos de calidad: solo desempata
        opciones.push({ r, s, modo: ev.modo, motivo: `${aciertos} de ${caps.length} capacidades pedidas, ${evidencia(r)} pruebas bien valoradas; ${ev.motivo}` });
      }
      opciones.sort((a, b) => b.s - a.s || Number(a.modo === "descarga-parcial") - Number(b.modo === "descarga-parcial") || a.r.id.localeCompare(b.r.id));
      if (opciones.length) {
        const o = opciones[0];
        modelo = { resource: o.r, modo: o.modo, motivo: o.motivo };
        registro.push(`Modelo ${o.r.name}: elegido (${o.motivo}).`);
      } else bloqueos.push(`No hay ningún modelo de ${tipos.join(" o ")} instalado, activado y compatible que quepa en la memoria disponible.`);
    }
  }
  if (modelo?.modo === "descarga-parcial") avisos.push(`El modelo ${modelo.resource.name} no cabe entero en VRAM: irá más lento (descarga parcial a RAM).`);
  if (modelo?.modo === "desconocida") avisos.push(`No hay cifra de memoria fiable para ${modelo.resource.name}: se comprobará al cargar.`);

  // 4. LoRA contra el modelo elegido.
  let loras: Chosen[] = [];
  if (modelo) {
    const memModelo = effectiveMemoryMB(modelo.resource);
    const restante = p.memoria.vramLibreMB === null || memModelo === null ? null : Math.max(0, p.memoria.vramLibreMB - memModelo);
    const objetivo: CompatTarget = { ...p.entorno, architecture: modelo.resource.architecture ?? "", baseModel: modelo.resource.baseModel, availableMemoryMB: restante };
    const fijados = (p.fijado?.loraIds ?? []).map((id) => p.recursos.find((r) => r.id === id));
    let usado = 0;
    for (const [i, r] of fijados.entries()) {
      if (!r) { bloqueos.push(`El LoRA que elegiste (${p.fijado!.loraIds![i]}) ya no está en la biblioteca.`); continue; }
      const c = checkCompatibility(r, { ...objetivo, availableMemoryMB: restante === null ? null : restante - usado });
      if (!instalado(r)) bloqueos.push(`El LoRA que elegiste (${r.name}) no está instalado.`);
      else if (r.usage === "incompatible" || r.usage === "desactivado") bloqueos.push(`El LoRA que elegiste (${r.name}) está «${r.usage}» y no se aplica. No se sustituye ni se ignora en silencio.`);
      else if (!c.compatible) bloqueos.push(`El LoRA que elegiste (${r.name}) no es compatible con ${modelo.resource.name}: ${c.explanations.map((e) => e.motivo).join(" ") || c.warnings.join(" ") || "no se pudo verificar su compatibilidad"}`);
      else { usado += effectiveMemoryMB(r) ?? 0; loras.push({ resource: r, weight: 0.8, reason: "lo elegiste tú" }); registro.push(`LoRA ${r.name}: elegido por ti.`); }
    }
    const max = Math.max(0, (p.maxLoras ?? 3) - loras.length);
    const resto: Resource[] = [];
    for (const r of p.recursos.filter((x) => x.kind === "lora" && !(p.fijado?.loraIds ?? []).includes(x.id))) {
      const choque = loras.find((l) => l.resource.conflictsWith.includes(r.id) || r.conflictsWith.includes(l.resource.id));
      if (choque) registro.push(`Se descartó ${r.name} porque no se puede combinar con ${choque.resource.name}, que elegiste tú.`);
      else resto.push(r);
    }
    const auto = selectLoras(resto, { ...objetivo, availableMemoryMB: restante === null ? null : restante - usado }, { goals: caps, style: p.tarea.estilo, stage: p.tarea.etapa, maxCombine: max, weights: p.pesos });
    loras = [...loras, ...auto.selected];
    registro.push(...auto.log);
  }

  // 5. Workflow con el modelo y los LoRA elegidos.
  let workflow: Decision | null = null;
  if (modelo) {
    const usables = utilizables.filter((c) => {
      const principal = c.workflow.modelos.map((m) => instaladosPorNombre.get(m.toLowerCase())!).find((r) => tipos.includes(r.kind));
      return !principal || principal.id === modelo!.resource.id;
    });
    workflow = chooseStrategy(objetivoBase([...nombreArchivo(modelo.resource), ...loras.flatMap((l) => nombreArchivo(l.resource))]), usables);
    registro.push(`Workflow: ${workflow.motivo}`);
  }

  return { ok: bloqueos.length === 0 && modelo !== null, modelo, loras, workflow, registro, bloqueos, avisos };
}

// CLASIFICACIÓN de modelos con reglas EXPLÍCITAS (documentadas en docs/lab/auditoria/AUDITORIA_MODELOS.md):
//  Principal · Calidad superior · Complementario · Redundante · Duplicado · Incompatible · Sin utilidad · Incompleto · Pendiente de evaluación.
// Reglas de fondo: (1) no se descarta nunca por TAMAÑO; (2) lento pero con mejor calidad → se CONSERVA (Calidad superior);
// (3) antes de «Incompatible» se exigen las optimizaciones razonables para 16 GB VRAM / 32 GB RAM (fp8, GGUF, offload, tiling de VAE,
// atención optimizada) PROBADAS y registradas en los resultados, y se listan en el informe; (4) todos los LoRA de imagen y sus bases
// compatibles se CONSERVAN siempre (incluidos duplicados de LoRA): llevan `protegido` y nunca se mueven; (5) sin evidencia suficiente
// → «Pendiente de evaluación». La evaluación visual (puntuaciones) viene de evaluaciones.json; sin ella, con varios modelos que
// cumplen la misma función, todos quedan Pendientes (las métricas objetivas no bastan para decidir calidad).
import { esBase, type VistaDependencias } from "./dependencias.ts";
import type { RegistroResultado } from "./motor.ts";
import { funcionesDe } from "./modelos-auditables.ts";
import type { Categoria, Elemento, GrupoDuplicado, Hardware, UbicacionAuditoria } from "./tipos.ts";

export const OPTIMIZACIONES = ["fp8", "gguf", "offload", "tiling-vae", "atencion-optimizada"] as const;
export type Optimizacion = (typeof OPTIMIZACIONES)[number];
export const MARGEN_CALIDAD = 0.5;

/** Optimizaciones razonables aplicables a un modelo en este hardware (las que aún no tiene ya «de serie»). */
export function optimizacionesAplicables(e: Elemento, _hw: Hardware): Optimizacion[] {
  if (!esBase(e) && e.clase !== "restaurador") return [];
  const l: Optimizacion[] = [];
  if (!/fp8|int8|nvfp4|cuantizado-gguf/.test(e.precision) && e.formato !== "gguf") l.push("fp8");
  if (e.formato !== "gguf" && e.clase !== "restaurador") l.push("gguf");
  l.push("offload");
  if (e.clase !== "restaurador") l.push("tiling-vae");
  l.push("atencion-optimizada");
  return l;
}

export type ClasificacionModelo = {
  id: string; nombre: string; ruta: string; categoria: Categoria; razones: string[];
  protegido: string | null; usoActivo: string[];
  duplicadoDe: string | null;
  optimizacionesProbadas: string[]; optimizacionesFaltantes: string[];
  avisos: string[];
};

export type EntradaClasificacion = {
  elementos: readonly Elemento[];
  duplicados: readonly GrupoDuplicado[];
  dependencias: ReadonlyMap<string, VistaDependencias>;
  protegidos: ReadonlyMap<string, string>;
  resultados: ReadonlyMap<string, RegistroResultado>;
  puntuaciones: ReadonlyMap<string, number>;
  /** nombre de archivo (minúsculas) → quién lo usa (motor/preset/workflow). */
  referencias: ReadonlyMap<string, string[]>;
  hardware: Hardware;
  ubicaciones: readonly UbicacionAuditoria[];
  desconectadas: ReadonlySet<string>;
  funcionesExplicitas?: Readonly<Record<string, string[]>>;
};

const ORDEN_CAT: Categoria[] = ["Principal", "Calidad superior", "Complementario", "Redundante"];
const AUX = new Set(["vae", "codificador-texto", "controlnet"]);

export function clasificarModelos(en: EntradaClasificacion): ClasificacionModelo[] {
  const porId = new Map(en.elementos.map((e) => [e.id, e]));
  const prio = new Map(en.ubicaciones.map((u) => [u.id, u.prioridad]));
  const uso = (e: Elemento): string[] => en.referencias.get(e.nombre.toLowerCase()) ?? [];

  // Copia que se queda por grupo: la usada por motores/workflows, luego la de ubicación preferida, luego la ruta más corta.
  const conservada = new Map<string, string>();
  const dupDe = new Map<string, string>();
  for (const g of en.duplicados) {
    const miembros = g.ids.map((i) => porId.get(i)).filter((x): x is Elemento => !!x && x.integridad === "completo");
    if (miembros.length < 2) continue;
    miembros.sort((a, b) => (uso(b).length - uso(a).length) || ((prio.get(a.ubicacionId) ?? 99) - (prio.get(b.ubicacionId) ?? 99)) || (a.ruta.length - b.ruta.length) || a.id.localeCompare(b.id));
    conservada.set(g.sha256, miembros[0].id);
    for (const m of miembros.slice(1)) dupDe.set(m.id, miembros[0].id);
  }

  // Resultados por modelo.
  const resPor = new Map<string, RegistroResultado[]>();
  for (const r of en.resultados.values()) resPor.set(r.modeloId, [...(resPor.get(r.modeloId) ?? []), r]);

  const salida = new Map<string, ClasificacionModelo>();
  const base = (e: Elemento, categoria: Categoria, razones: string[], extra: Partial<ClasificacionModelo> = {}): ClasificacionModelo => ({
    id: e.id, nombre: e.nombre, ruta: e.ruta, categoria, razones, protegido: en.protegidos.get(e.id) ?? null, usoActivo: uso(e), duplicadoDe: null,
    optimizacionesProbadas: [], optimizacionesFaltantes: [], avisos: [], ...extra,
  });
  const candidatosPorFuncion = new Map<string, Elemento[]>();

  for (const e of en.elementos) {
    const dep = en.dependencias.get(e.id);
    if (e.integridad === "incompleto" || e.integridad === "danado") { salida.set(e.id, base(e, "Incompleto", [`${e.integridad === "danado" ? "Dañado" : "Incompleto"}: ${e.problemas[0] ?? "estructura inválida"}`, "Si existe otra copia completa, esta sobra; si no, vuelve a descargar o restaura."])); continue; }
    if (e.integridad === "inseguro") { salida.set(e.id, base(e, "Pendiente de evaluación", ["Formato pickle/PyTorch: no se abre. Busca una versión safetensors antes de decidir."])); continue; }
    if (e.integridad === "desconocido") { salida.set(e.id, base(e, "Pendiente de evaluación", ["Formato no reconocido por su cabecera: sin evidencia para decidir."])); continue; }
    const d = dupDe.get(e.id);
    if (d) { salida.set(e.id, base(e, "Duplicado", [`Contenido idéntico (SHA-256) a ${porId.get(d)?.ruta}; se conserva esa copia.`], { duplicadoDe: d })); continue; }

    if (e.clase === "lora") {
      const rs = resPor.get(e.id) ?? [];
      const ok = rs.some((r) => r.estado === "ok");
      salida.set(e.id, base(e, ok ? "Complementario" : "Pendiente de evaluación", [ok ? "LoRA verificado sobre una base compatible; los LoRA de imagen se conservan siempre." : "LoRA sin prueba aún; los LoRA de imagen se conservan siempre.", ...(dep?.avisos ?? [])]));
      continue;
    }
    if (AUX.has(e.clase) || e.tipo === "clip-vision" || e.tipo === "ipadapter") {
      const consumidores = (dep?.requeridoPor ?? []).length + uso(e).length;
      if (consumidores) salida.set(e.id, base(e, "Complementario", [`Lo necesita ${dep?.requeridoPor.length ?? 0} modelo(s)${uso(e).length ? " y está en uso activo" : ""}.`]));
      else if (!e.familia) salida.set(e.id, base(e, "Pendiente de evaluación", ["Familia no detectada: no se puede saber qué modelo lo usa."]));
      else if (en.desconectadas.size) salida.set(e.id, base(e, "Pendiente de evaluación", ["Ningún modelo inventariado lo usa, pero hay ubicaciones desconectadas: puede que su base esté ahí."]));
      else salida.set(e.id, base(e, "Sin utilidad", [`Ningún modelo base de la familia «${e.familia}» lo usa y ningún motor/workflow lo referencia (heurística de familias: sin verificar con todos los archivos reales).`]));
      continue;
    }
    // Modelos «principales»: se deciden por evidencia de pruebas.
    const rs = resPor.get(e.id) ?? [];
    const funciones = funcionesDe(e, en.funcionesExplicitas ?? {});
    if (!rs.length) { salida.set(e.id, base(e, "Pendiente de evaluación", [funciones.length ? "Aún sin pruebas (ejecuta `probar`)." : "Sin función conocida para este archivo: configúrala o pruébalo a mano."])); continue; }
    const rapidasOk = rs.filter((r) => r.fase === "rapida" && r.estado === "ok");
    if (!rapidasOk.length) {
      const fallos = rs.filter((r) => r.estado === "fallo");
      const hard = fallos.filter((r) => r.error && (r.error.tipo === "oom" || r.error.tipo === "incompatible"));
      if (hard.length) {
        const aplicables = optimizacionesAplicables(e, en.hardware);
        const probadas = [...new Set(rs.flatMap((r) => r.optimizaciones))];
        const faltan = aplicables.filter((o) => !probadas.includes(o));
        if (!faltan.length) { salida.set(e.id, base(e, "Incompatible", [`Falla (${hard[0].error!.tipo}) incluso con todas las optimizaciones razonables para ${en.hardware.vramGB} GB VRAM / ${en.hardware.ramGB} GB RAM: ${probadas.join(", ") || "ninguna aplicable"}.`, hard[0].error!.mensaje.slice(0, 200)], { optimizacionesProbadas: probadas })); }
        else salida.set(e.id, base(e, "Pendiente de evaluación", [`Falló (${hard[0].error!.tipo}) pero faltan optimizaciones por probar antes de declararlo incompatible: ${faltan.join(", ")}.`], { optimizacionesProbadas: probadas, optimizacionesFaltantes: faltan }));
      } else if (rs.every((r) => r.estado === "no-aplicable" || r.estado === "omitido")) salida.set(e.id, base(e, "Pendiente de evaluación", ["Sin workflow comparable para sus funciones: aporta los workflows de la carpeta de casos."]));
      else salida.set(e.id, base(e, "Pendiente de evaluación", [`Fallo no concluyente (${fallos[0]?.error?.tipo ?? "?"}): ${fallos[0]?.error?.mensaje.slice(0, 160) ?? ""}. Repite la prueba.`]));
      continue;
    }
    for (const f of new Set(rapidasOk.map((r) => r.funcion))) candidatosPorFuncion.set(f, [...(candidatosPorFuncion.get(f) ?? []), e]);
  }

  // Comparación dentro de cada función.
  const veredictos = new Map<string, Map<string, { cat: Categoria; razon: string }>>();
  const tiempo = (e: Elemento, f: string): number | null => {
    const r = (resPor.get(e.id) ?? []).filter((x) => x.funcion === f && x.estado === "ok").sort((a) => (a.fase === "calidad" ? -1 : 1))[0];
    return r?.metricas?.tiempoGeneracionMs ?? null;
  };
  const vram = (e: Elemento, f: string): number | null => (resPor.get(e.id) ?? []).filter((x) => x.funcion === f && x.estado === "ok").map((x) => x.metricas?.recursos.vramMaxMB ?? null).find((x) => x !== null) ?? null;
  for (const [f, cands] of candidatosPorFuncion) {
    const v = new Map<string, { cat: Categoria; razon: string }>();
    veredictos.set(f, v);
    if (cands.length === 1) { v.set(cands[0].id, { cat: "Principal", razon: `Único modelo inventariado que cumple «${f}» con la prueba rápida superada.` }); continue; }
    const conNota = cands.filter((e) => en.puntuaciones.has(`${e.id}|${f}`));
    for (const e of cands) if (!en.puntuaciones.has(`${e.id}|${f}`)) v.set(e.id, { cat: "Pendiente de evaluación", razon: `Hay ${cands.length} modelos para «${f}» y este no tiene evaluación visual (evaluaciones.json).` });
    if (!conNota.length) continue;
    const s = (e: Elemento): number => en.puntuaciones.get(`${e.id}|${f}`)!;
    const mejor = Math.max(...conNota.map(s));
    const cercanos = conNota.filter((e) => s(e) >= mejor - MARGEN_CALIDAD);
    const medido = cercanos.filter((e) => tiempo(e, f) !== null).sort((a, b) => tiempo(a, f)! - tiempo(b, f)!);
    const principal = medido[0] ?? cercanos.sort((a, b) => s(b) - s(a))[0];
    v.set(principal.id, { cat: "Principal", razon: `Mejor equilibrio en «${f}»: calidad ${s(principal).toFixed(1)} (máx. ${mejor.toFixed(1)})${tiempo(principal, f) !== null ? ` y el más rápido entre los de calidad equivalente (${tiempo(principal, f)} ms)` : ""}.` });
    for (const e of conNota) {
      if (e.id === principal.id) continue;
      if (s(e) > s(principal) + 1e-9) v.set(e.id, { cat: "Calidad superior", razon: `Mejor calidad que el Principal en «${f}» (${s(e).toFixed(1)} vs ${s(principal).toFixed(1)}); más lento o pesado, pero se CONSERVA.` });
      else if (s(e) >= s(principal) - 2 && ((tiempo(e, f) ?? Infinity) < (tiempo(principal, f) ?? Infinity) || (vram(e, f) ?? Infinity) < (vram(principal, f) ?? Infinity))) v.set(e.id, { cat: "Complementario", razon: `Calidad cercana y aporta velocidad o menor VRAM que el Principal en «${f}».` });
      else v.set(e.id, { cat: "Redundante", razon: `En «${f}» tiene menor calidad (${s(e).toFixed(1)} vs ${s(principal).toFixed(1)}) y no es más rápido ni más ligero que el Principal.` });
    }
  }
  for (const e of en.elementos) {
    if (salida.has(e.id)) continue;
    const vs = [...veredictos.values()].map((m) => m.get(e.id)).filter((x): x is { cat: Categoria; razon: string } => !!x);
    if (!vs.length) { salida.set(e.id, base(e, "Pendiente de evaluación", ["Sin veredicto."])); continue; }
    let cat: Categoria;
    const mejores = vs.filter((x) => ORDEN_CAT.includes(x.cat));
    if (mejores.length) cat = mejores.sort((a, b) => ORDEN_CAT.indexOf(a.cat) - ORDEN_CAT.indexOf(b.cat))[0].cat; else cat = "Pendiente de evaluación";
    // Redundante solo si lo es en TODAS sus funciones (si sirve en otra, se conserva).
    if (cat === "Redundante" && vs.some((x) => x.cat !== "Redundante")) cat = vs.find((x) => x.cat !== "Redundante")!.cat;
    salida.set(e.id, base(e, cat, vs.map((x) => x.razon)));
  }
  // Un modelo en uso activo nunca se declara prescindible aquí: se avisa.
  for (const c of salida.values()) if (c.usoActivo.length && ["Redundante", "Sin utilidad", "Duplicado"].includes(c.categoria)) c.avisos.push(`En uso activo (${c.usoActivo.join(", ")}): no se moverá sin quitar antes esa referencia.`);
  return en.elementos.map((e) => salida.get(e.id)!);
}


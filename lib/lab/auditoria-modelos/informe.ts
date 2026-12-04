// Informe de la auditoría en Markdown + JSON. Separa lo medido (métricas objetivas) de lo evaluado visualmente, e indica qué NO está
// verificado (todo lo que dependa de GPU/Windows/archivos reales) para no presentar un resultado simulado como real.
import type { ClasificacionModelo } from "./clasificacion.ts";
import { CATEGORIAS } from "./tipos.ts";
import type { RegistroResultado } from "./motor.ts";
import type { PlanNoUtil } from "./no-util.ts";
import type { PlanConsolidacion } from "./consolidar.ts";
import type { ContextoAuditoria } from "./servicio.ts";

export type DatosInforme = { ctx: ContextoAuditoria; clasificaciones: ClasificacionModelo[]; resultados: ReadonlyMap<string, RegistroResultado>; planNoUtil?: PlanNoUtil; planConsolidacion?: PlanConsolidacion; generado?: string };
const fila = (...c: (string | number | null | undefined)[]): string => `| ${c.map((x) => String(x ?? "—").replace(/\|/g, "/").replace(/\n/g, " ")).join(" | ")} |`;
const GB = (b: number): string => (b / 1024 ** 3).toFixed(2);

export function construirInforme(d: DatosInforme): { json: unknown; markdown: string } {
  const { ctx, clasificaciones, resultados } = d;
  const porCat = new Map<string, ClasificacionModelo[]>();
  for (const c of clasificaciones) porCat.set(c.categoria, [...(porCat.get(c.categoria) ?? []), c]);
  const res = [...resultados.values()];
  const json = {
    version: 1, generado: d.generado ?? new Date().toISOString(), hardware: ctx.config.hardware,
    ubicaciones: ctx.inv.ubicaciones, archivos: ctx.inv.elementos.length, parciales: ctx.inv.parciales, desconectadas: ctx.inv.desconectadas,
    integridad: ctx.inv.elementos.filter((e) => e.integridad !== "completo").map((e) => ({ ruta: e.ruta, estado: e.integridad, problemas: e.problemas })),
    duplicados: { grupos: ctx.dup.grupos, etapas: ctx.dup.etapas, cache: ctx.cache.estadisticas },
    cambiosDeUbicacion: ctx.reconciliacion.cambios, dependencias: [...ctx.dep].filter(([, v]) => v.avisos.length).map(([id, v]) => ({ id, avisos: v.avisos })),
    clasificacion: clasificaciones, pruebas: res.map((r) => ({ clave: r.clave, estado: r.estado, fase: r.fase, funcion: r.funcion, error: r.error, metricas: r.metricas, optimizaciones: r.optimizaciones })),
    noUtil: d.planNoUtil ?? null, consolidacion: d.planConsolidacion ?? null,
  };
  const L: string[] = ["# Auditoría de modelos", "", `Generado: ${json.generado} · Hardware de referencia: ${ctx.config.hardware.vramGB} GB VRAM / ${ctx.config.hardware.ramGB} GB RAM`, ""];
  L.push("## Ubicaciones", "", "| Ubicación | Ruta | Estado | Modelos |", "| --- | --- | --- | --- |", ...ctx.inv.ubicaciones.map((u) => fila(u.etiqueta, u.ruta, u.estado, u.archivos)), "");
  L.push("## Resumen por categoría", "", "| Categoría | Modelos |", "| --- | --- |", ...CATEGORIAS.map((c) => fila(c, porCat.get(c)?.length ?? 0)), "");
  for (const cat of CATEGORIAS) {
    const l = porCat.get(cat); if (!l?.length) continue;
    L.push(`### ${cat}`, "", "| Modelo | Ruta | Razón | Protegido |", "| --- | --- | --- | --- |", ...l.map((c) => fila(c.nombre, c.ruta, c.razones.join(" "), c.protegido ? "sí" : "")), "");
  }
  const inc = ctx.inv.elementos.filter((e) => e.integridad !== "completo");
  L.push("## Integridad (incompletos, dañados, inseguros)", "", inc.length ? "| Ruta | Estado | Detalle |\n| --- | --- | --- |" : "Sin hallazgos.", ...inc.map((e) => fila(e.ruta, e.integridad, e.problemas.join(" "))), "");
  if (ctx.inv.parciales.length) L.push("### Descargas parciales (.part…)", "", ...ctx.inv.parciales.map((p) => `- ${p.ruta} (${GB(p.tamano)} GB)${p.finalExiste ? " — ya existe el archivo final" : ""}`), "");
  L.push("## Duplicados", "", ctx.dup.grupos.length ? "| SHA-256 | Tamaño GB | Copias |\n| --- | --- | --- |" : "Sin duplicados confirmados.", ...ctx.dup.grupos.map((g) => fila(g.sha256.slice(0, 16), GB(g.tamano), g.ids.join("<br>"))), "",
    `Etapas: ${ctx.dup.etapas.porTamano} tamaños distintos; ${ctx.dup.etapas.candidatosTamano} archivos con tamaño repetido; ${ctx.dup.etapas.candidatosParcial} coinciden también en hash parcial. SHA-256 calculados: ${ctx.cache.estadisticas.sha256Calculados} (de caché: ${ctx.cache.estadisticas.sha256DeCache}).`, "");
  if (ctx.reconciliacion.cambios.length) L.push("## Cambios de ubicación (sin re-descargar)", "", ...ctx.reconciliacion.cambios.map((c) => `- ${c.de} → ${c.a} (${c.certeza})`), "");
  const faltan = clasificaciones.filter((c) => c.optimizacionesFaltantes.length || c.optimizacionesProbadas.length);
  if (faltan.length) L.push("## Optimizaciones para 16 GB VRAM / 32 GB RAM", "", "| Modelo | Probadas | Faltan por probar |", "| --- | --- | --- |", ...faltan.map((c) => fila(c.nombre, c.optimizacionesProbadas.join(", "), c.optimizacionesFaltantes.join(", "))), "");
  L.push("## Pruebas (métricas objetivas)", "");
  if (res.length) {
    L.push("| Modelo | Caso | Fase | Estado | Total ms | Carga ms | VRAM máx MB | RAM proc. MB | Resolución | fps | Estable |", "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |");
    for (const r of res) { const m = r.metricas; L.push(fila(r.modeloNombre, r.casoId, r.fase, r.estado === "fallo" ? `fallo (${r.error?.tipo})` : r.estado, m?.estabilidad?.mediaMs, m?.tiempoCargaMs, m?.recursos?.vramMaxMB, m?.recursos?.ramProcesoMaxMB, m?.resolucion ? `${m.resolucion.ancho}×${m.resolucion.alto}` : null, m?.fps, m?.estabilidad ? `${m.estabilidad.exitos}/${m.estabilidad.intentos}` : null)); }
  } else L.push("Sin pruebas ejecutadas todavía (`probar`).");
  L.push("");
  if (d.planNoUtil) L.push("## Plan NO_UTIL_NEXUSJUTSU", "", `${d.planNoUtil.movimientos.length} movimientos (${GB(d.planNoUtil.bytes)} GB) · ${d.planNoUtil.bloqueados.length} bloqueados.`, "", ...d.planNoUtil.movimientos.map((m) => `- [${m.carpeta}] ${m.rutaOriginal} → ${m.rutaNueva}`), "", ...d.planNoUtil.bloqueados.map((b) => `- BLOQUEADO ${b.ruta}: ${b.motivos.join(" ")}`), "");
  if (d.planConsolidacion) L.push("## Plan de consolidación", "", `Destino ${d.planConsolidacion.destino.ruta}: ${d.planConsolidacion.mover.length} a copiar (${GB(d.planConsolidacion.espacio.necesarioBytes)} GB) · ${d.planConsolidacion.seQuedan.length} se quedan.`, "", ...d.planConsolidacion.seQuedan.map((s) => `- SE QUEDA ${s.ruta}: ${s.motivo}`), "");
  L.push("## Qué NO está verificado", "", "- Las pruebas con GPU, ComfyUI/Ollama reales, nvidia-smi y rutas/unidades de Windows están pendientes de ejecutarse en el PC del usuario.",
    "- La evaluación visual la hace una persona o Codex (evaluaciones.json); sin ella, los modelos que compiten en una función quedan «Pendiente de evaluación».",
    "- Los casos sin workflow comparable figuran como «no aplicable»: no se inventan grafos.", "");
  return { json, markdown: L.join("\n") };
}

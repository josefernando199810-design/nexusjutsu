// CLI de la auditoría de modelos (lógica; el ejecutable es scripts/auditoria/modelos.mjs). Subcomandos:
//   ubicaciones [--anadir RUTA [--etiqueta T] [--prioridad N] [--raiz-unidad R]] [--sugeridas USUARIO]
//   inventario | duplicados | rutas [--escribir-en CARPETA_COMFY --confirmo]
//   probar [--fase rapida|calidad|ambas] [--solo ID|NOMBRE] [--reanudar] [--ollama | --ollama-modelos a,b] [--comfy-url U] [--ollama-url U]
//   clasificar | no-util (--plan | --aplicar [--confirmo]) | consolidar (--plan | --aplicar [--confirmo] [--apartar-originales [--yaml-apunta-al-destino]]) --destino RUTA | restaurar <manifiesto> | informe
// Opciones comunes: --salida DIR (por defecto D:\NexusjutsuData\auditoria; en Linux un directorio temporal), --ubicacion RUTA (repetible, solo esta ejecución).
// Código de salida: 0 correcto · 1 con fallos · 2 argumentos inválidos.
import { mkdir, writeFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import { basename, isAbsolute, join, resolve } from "node:path";
import { escribirExtraModelPaths } from "../modelos/compartir-motores.ts";
import { clasificarContexto, prepararContexto, type ContextoAuditoria } from "./servicio.ts";
import { anadirUbicacion, cargarConfiguracion, guardarConfiguracion, idDeRuta, salidaPorDefecto, ubicacionesSugeridas } from "./configuracion.ts";
import { aplicarConsolidacion, planificarConsolidacion, revalidarWorkflows } from "./consolidar.ts";
import { cargarCasos, carpetaCasosPorDefecto } from "./casos.ts";
import { crearEjecutorComfy } from "./ejecutor-comfy.ts";
import { crearEjecutorOllama, listarModelosOllama } from "./ejecutor-ollama.ts";
import type { EjecutorCaso, ModeloAuditable } from "./ejecutores.ts";
import { generarHojaEvaluacion } from "./evaluacion.ts";
import { escribirJsonAtomico } from "./fsutil.ts";
import { construirInforme } from "./informe.ts";
import { sensorMemoriaProceso, sensorMemoriaSistema, sensorNvidiaSmi, type Sensor } from "./metricas.ts";
import { modelosAuditables } from "./modelos-auditables.ts";
import { cargarResultados, crearMotor } from "./motor.ts";
import { aplicarNoUtil, planificarNoUtil } from "./no-util.ts";
import { generarReferencias } from "./referencias.ts";
import { restaurar } from "./restaurar.ts";
import { rutasParaMotores } from "./rutas-motores.ts";
import { CATEGORIAS, type UbicacionAuditoria } from "./tipos.ts";
import type { Fase } from "./casos.ts";

const BOOLEANAS = new Set(["reanudar", "plan", "aplicar", "confirmo", "json", "ollama", "reintentar-fallos", "sin-sensores", "sin-hash", "ayuda", "sin-calidad"]);
export type EntradaSalida = { out: (t: string) => void; err: (t: string) => void; confirmar?: (pregunta: string) => Promise<boolean>; plataforma?: NodeJS.Platform };
export type Args = { cmd: string | null; pos: string[]; op: Map<string, string[]> };

export function parsearArgs(argv: readonly string[]): Args {
  const a: Args = { cmd: null, pos: [], op: new Map() };
  for (let i = 0; i < argv.length; i++) {
    const x = argv[i];
    if (x.startsWith("--")) {
      const k = x.slice(2); const eq = k.indexOf("=");
      if (eq > 0) { a.op.set(k.slice(0, eq), [...(a.op.get(k.slice(0, eq)) ?? []), k.slice(eq + 1)]); continue; }
      if (BOOLEANAS.has(k)) a.op.set(k, ["true"]); else { a.op.set(k, [...(a.op.get(k) ?? []), argv[++i] ?? ""]); }
    } else if (a.cmd === null) a.cmd = x; else a.pos.push(x);
  }
  return a;
}
const uno = (a: Args, k: string): string | undefined => a.op.get(k)?.[a.op.get(k)!.length - 1];
const flag = (a: Args, k: string): boolean => a.op.has(k);

const AYUDA = `Auditoría de modelos de Nexusjutsu
Uso: node --experimental-strip-types scripts/auditoria/modelos.mjs <subcomando> [opciones]
Subcomandos: ubicaciones, inventario, duplicados, rutas, probar, clasificar, no-util, consolidar, restaurar, informe
Opciones comunes: --salida DIR  --ubicacion RUTA (repetible)  --json
Detalle en docs/lab/auditoria/AUDITORIA_MODELOS.md`;

async function confirmarPorTeclado(pregunta: string): Promise<boolean> {
  if (!process.stdin.isTTY) return false;
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const r = await new Promise<string>((ok) => rl.question(`${pregunta} Escribe SI para continuar: `, ok));
  rl.close();
  return r.trim() === "SI";
}

export async function ejecutarCli(argv: readonly string[], io: EntradaSalida): Promise<number> {
  const a = parsearArgs(argv);
  if (!a.cmd || flag(a, "ayuda")) { io.out(AYUDA); return a.cmd ? 0 : 2; }
  const plataforma = io.plataforma ?? process.platform;
  const salida = resolve(uno(a, "salida") ?? salidaPorDefecto(plataforma));
  await mkdir(salida, { recursive: true });
  const extra: UbicacionAuditoria[] = (a.op.get("ubicacion") ?? []).map((r, i) => ({ id: idDeRuta(r), ruta: resolve(r), etiqueta: r, prioridad: 100 + i }));
  const confirmar = async (p: string): Promise<boolean> => flag(a, "confirmo") || ((await (io.confirmar ?? confirmarPorTeclado)(p)) === true);
  const progreso = (m: string): void => io.err(`· ${m}`);
  const escribir = async (nombre: string, datos: unknown): Promise<string> => { const r = join(salida, nombre); await escribirJsonAtomico(r, datos); return r; };
  const contexto = (): Promise<ContextoAuditoria> => prepararContexto({ salida, ubicacionesExtra: extra, onProgreso: progreso });

  try {
    switch (a.cmd) {
      case "ubicaciones": {
        const cfg = await cargarConfiguracion(salida);
        const nueva = uno(a, "anadir");
        if (nueva) {
          const r = await anadirUbicacion(cfg, { ruta: nueva, ...(uno(a, "etiqueta") ? { etiqueta: uno(a, "etiqueta")! } : {}), ...(uno(a, "prioridad") ? { prioridad: Number(uno(a, "prioridad")) } : {}), ...(uno(a, "raiz-unidad") ? { raizUnidad: uno(a, "raiz-unidad")! } : {}) }, plataforma);
          if (!r.ok) { io.err(`No se añadió: ${r.motivo}`); return 2; }
          await guardarConfiguracion(salida, cfg); io.out(`Añadida: ${r.ubicacion.id} → ${r.ubicacion.ruta}`);
        }
        const sug = uno(a, "sugeridas");
        if (sug) io.out(`Plantillas SIN verificar en el PC (confírmalas y añádelas con --anadir):\n${ubicacionesSugeridas(sug).map((u) => `  ${u.ruta}`).join("\n")}`);
        io.out(cfg.ubicaciones.length ? cfg.ubicaciones.map((u) => `${u.id}\t${u.prioridad}\t${u.ruta}${u.raizUnidad ? `\t(unidad ${u.raizUnidad})` : ""}`).join("\n") : "Sin ubicaciones configuradas. Usa --anadir RUTA.");
        return 0;
      }
      case "inventario": {
        const ctx = await contexto();
        const r = await escribir("inventario.json", { generado: ctx.inv.generado, ubicaciones: ctx.inv.ubicaciones, elementos: ctx.inv.elementos, parciales: ctx.inv.parciales, workflows: ctx.inv.workflows, avisos: ctx.inv.avisos, cambiosDeUbicacion: ctx.reconciliacion.cambios });
        if (flag(a, "json")) io.out(JSON.stringify(ctx.inv.elementos)); else {
          const malos = ctx.inv.elementos.filter((e) => e.integridad !== "completo");
          io.out(`Ubicaciones: ${ctx.inv.ubicaciones.map((u) => `${u.etiqueta} [${u.estado}] ${u.archivos}`).join(" · ")}\nModelos: ${ctx.inv.elementos.length} · incompletos/dañados/inseguros: ${malos.length} · parciales (.part): ${ctx.inv.parciales.length} · workflows con modelos: ${ctx.inv.workflows.length} · cambios de ubicación: ${ctx.reconciliacion.cambios.length}\n→ ${r}`);
          for (const m of malos) io.out(`  ${m.integridad.toUpperCase()}: ${m.ruta} — ${m.problemas.join(" ")}`);
        }
        return 0;
      }
      case "duplicados": {
        const ctx = await contexto();
        await escribir("duplicados.json", { grupos: ctx.dup.grupos, etapas: ctx.dup.etapas, hash: ctx.cache.estadisticas });
        io.out(ctx.dup.grupos.length ? ctx.dup.grupos.map((g) => `${g.sha256.slice(0, 12)}… ${g.tamano} B\n${g.ids.map((i) => `   ${ctx.inv.elementos.find((e) => e.id === i)?.ruta}`).join("\n")}`).join("\n") : "Sin duplicados confirmados.");
        io.out(`Etapas: ${ctx.dup.etapas.candidatosTamano} con tamaño repetido → ${ctx.dup.etapas.candidatosParcial} con hash parcial igual → SHA-256 calculados ${ctx.cache.estadisticas.sha256Calculados} (caché ${ctx.cache.estadisticas.sha256DeCache}).`);
        return 0;
      }
      case "rutas": {
        const ctx = await contexto();
        const r = rutasParaMotores(ctx.config.ubicaciones, ctx.inv.elementos, ctx.desconectadas, plataforma);
        await writeFile(join(salida, "extra_model_paths.yaml"), r.yamlComfy);
        await writeFile(join(salida, "forge-neo-argumentos.txt"), `${r.forge.lineaComandos}\n`);
        io.out(`extra_model_paths.yaml y forge-neo-argumentos.txt generados en ${salida}\n${r.plan.avisos.concat(r.forge.avisos).map((x) => `  aviso: ${x}`).join("\n")}`);
        const destino = uno(a, "escribir-en");
        if (destino) {
          const w = await escribirExtraModelPaths({ carpetaComfy: destino, contenido: r.yamlComfy, confirmado: flag(a, "confirmo"), plataforma });
          io.out(w.ok ? `Escrito ${w.ruta}${w.copia ? ` (copia ${w.copia})` : ""}` : `No se escribió: ${w.motivo}`);
          if (!w.ok) return 1;
        }
        return 0;
      }
      case "probar": return await probar(a, salida, extra, io, progreso);
      case "clasificar": {
        const ctx = await contexto(); const cl = await clasificarContexto(ctx);
        await escribir("clasificacion.json", cl);
        io.out(CATEGORIAS.map((c) => `${c}: ${cl.filter((x) => x.categoria === c).length}`).join("\n"));
        return 0;
      }
      case "no-util": {
        if (!flag(a, "plan") && !flag(a, "aplicar")) { io.err("Indica --plan o --aplicar."); return 2; }
        const ctx = await contexto(); const cl = await clasificarContexto(ctx);
        const plan = planificarNoUtil({ elementos: ctx.inv.elementos, clasificaciones: cl, ubicaciones: ctx.config.ubicaciones, desconectadas: ctx.desconectadas, dependencias: ctx.dep, protegidos: ctx.protegidos, referencias: ctx.referencias, plataforma });
        await escribir("no-util-plan.json", plan);
        io.out(`Plan NO_UTIL: ${plan.movimientos.length} movimientos · ${plan.bloqueados.length} bloqueados\n${plan.movimientos.map((m) => `  [${m.carpeta}] ${m.rutaOriginal} → ${m.rutaNueva}`).join("\n")}${plan.bloqueados.map((b) => `\n  BLOQUEADO ${b.ruta}: ${b.motivos.join(" ")}`).join("")}`);
        if (flag(a, "plan") && !flag(a, "aplicar")) return 0;
        if (!plan.movimientos.length) { io.out("Nada que mover."); return 0; }
        if (!(await confirmar(`Se moverán (rename en su misma unidad, sin borrar) ${plan.movimientos.length} archivos.`))) { io.err("Sin confirmación: no se movió nada (usa --confirmo)."); return 1; }
        const r = await aplicarNoUtil(plan, { salida, confirmado: true, cache: ctx.cache, plataforma });
        io.out(`Movidos ${r.movidos}. Manifiesto: ${r.manifiesto}\nRestaurar: node ${r.scripts.node} ${r.manifiesto}   |   PowerShell: ${r.scripts.powershell} -Manifiesto ${r.manifiesto}`);
        for (const f of r.fallos) io.err(`  FALLO ${f.ruta}: ${f.motivo}`);
        return r.fallos.length ? 1 : 0;
      }
      case "consolidar": {
        if (!flag(a, "plan") && !flag(a, "aplicar")) { io.err("Indica --plan o --aplicar."); return 2; }
        const cfg = await cargarConfiguracion(salida);
        const destino = uno(a, "destino") ?? cfg.destinoConsolidacion;
        if (!destino) { io.err("Falta --destino (p. ej. D:\\Modelos) o configuracion.destinoConsolidacion."); return 2; }
        if (!isAbsolute(destino) && !/^[A-Za-z]:[\\/]/.test(destino)) { io.err("El destino debe ser una ruta absoluta."); return 2; }
        const ctx = await contexto(); const cl = await clasificarContexto(ctx);
        const libreSim = uno(a, "espacio-libre-bytes");
        const plan = await planificarConsolidacion({ elementos: ctx.inv.elementos, clasificaciones: cl, ubicaciones: ctx.config.ubicaciones, desconectadas: ctx.desconectadas, dependencias: ctx.dep, workflows: ctx.inv.workflows, referencias: ctx.referencias, ...(flag(a, "yaml-apunta-al-destino") ? { destinoEnRutas: true } : {}),
          destino: { ruta: destino, ...(uno(a, "raiz-unidad") ? { raizUnidad: uno(a, "raiz-unidad")! } : {}) }, plataforma,
          ...(uno(a, "reserva-gb") !== undefined ? { reservaBytes: Math.round(Number(uno(a, "reserva-gb")) * 1024 ** 3) } : {}), ...(libreSim !== undefined ? { espacioLibre: async () => Number(libreSim) } : {}) });
        await escribir("consolidacion-plan.json", plan);
        io.out(`Consolidación en ${destino}: ${plan.mover.length} a copiar y verificar · ${plan.seQuedan.length} se quedan · ${plan.yaEnDestino.length} ya en la unidad destino\n${plan.avisos.map((x) => `  aviso: ${x}`).join("\n")}${plan.seQuedan.map((s) => `\n  SE QUEDA ${s.ruta}: ${s.motivo}`).join("")}`);
        if (!flag(a, "aplicar")) return 0;
        if (!plan.mover.length) { io.out("Nada que consolidar."); return 0; }
        if (!(await confirmar(`Se copiarán y verificarán ${plan.mover.length} modelos en ${destino}. Los originales se QUEDAN en su sitio (no se borra ni se aparta nada).`))) { io.err("Sin confirmación: no se hizo nada."); return 1; }
        const apartar = flag(a, "apartar-originales");
        if (apartar) {
          const n = plan.mover.filter((x) => x.apartable).length;
          if (!(await confirmar(`SEGUNDA CONFIRMACIÓN: se apartarán a NO_UTIL (rename en su unidad, sin borrar) los originales de hasta ${n} modelos ya copiados; los LoRA y los que tienen referencias activas se conservan.`))) { io.err("Sin confirmación para apartar originales: se copia pero no se aparta ninguno."); return 1; }
        }
        const r = await aplicarConsolidacion(plan, { salida, confirmado: true, cache: ctx.cache, plataforma, ...(apartar ? { apartarOriginales: true, confirmadoApartar: true } : {}) });
        io.out(`Copiados y verificados ${r.movidos} · ya consolidados ${r.yaConsolidados} · originales apartados ${r.apartados} · originales conservados ${r.conservados.length}. Manifiesto: ${r.manifiesto}`);
        for (const c of r.conservados) io.out(`  CONSERVADO ${c.origen}: ${c.motivo}`);
        for (const f of r.fallos) io.err(`  FALLO ${f.id}: ${f.motivo}`);
        if (r.movidos + r.yaConsolidados) {
          if (!cfg.ubicaciones.some((u) => u.id === idDeRuta(destino))) { const w = await anadirUbicacion(cfg, { ruta: destino, etiqueta: "Consolidado", prioridad: 5, ...(uno(a, "raiz-unidad") ? { raizUnidad: uno(a, "raiz-unidad")! } : {}) }, plataforma); if (w.ok) { cfg.destinoConsolidacion = destino; await guardarConfiguracion(salida, cfg); } }
          const despues = await prepararContexto({ salida, ubicacionesExtra: extra });
          for (const v of revalidarWorkflows(plan.workflowsAfectados.map((w) => despues.inv.workflows.find((x) => x.ruta === w.ruta)).filter((x) => !!x), despues.inv.elementos)) io.out(`  workflow ${v.ruta}: ${v.rotos.length ? `ROTO (faltan ${v.rotos.join(", ")})` : "sigue resolviendo sus modelos"}`);
          const y = rutasParaMotores(despues.config.ubicaciones, despues.inv.elementos, despues.desconectadas, plataforma);
          await writeFile(join(salida, "extra_model_paths.yaml"), y.yamlComfy); io.out(`extra_model_paths.yaml regenerado en ${salida}`);
        }
        return r.fallos.length ? 1 : 0;
      }
      case "restaurar": {
        const m = a.pos[0]; if (!m) { io.err("Uso: restaurar <manifiesto.json> [--id X] [--sin-hash]"); return 2; }
        const r = await restaurar(resolve(m), { ...(a.op.has("id") ? { ids: a.op.get("id")! } : {}), verificarHash: !flag(a, "sin-hash") });
        io.out(`Restaurados ${r.restaurados.length} · conflictos ${r.conflictos.length} · fallos ${r.fallos.length}`);
        for (const x of [...r.conflictos, ...r.fallos]) io.err(`  ${x.id}: ${x.motivo}`);
        for (const x of r.avisos) io.out(`  aviso: ${x}`);
        return r.conflictos.length || r.fallos.length ? 1 : 0;
      }
      case "informe": {
        const ctx = await contexto(); const cl = await clasificarContexto(ctx); const resultados = await cargarResultados(salida);
        const inf = construirInforme({ ctx, clasificaciones: cl, resultados });
        await writeFile(join(salida, "informe.md"), inf.markdown); await escribirJsonAtomico(join(salida, "informe.json"), inf.json);
        await generarHojaEvaluacion(salida, resultados);
        io.out(`Informe: ${join(salida, "informe.md")} y ${join(salida, "informe.json")}`);
        return 0;
      }
      default: io.err(`Subcomando desconocido: ${a.cmd}\n${AYUDA}`); return 2;
    }
  } catch (e) { io.err(`Error: ${(e as Error).message}`); return 1; }
}

async function probar(a: Args, salida: string, extra: UbicacionAuditoria[], io: EntradaSalida, progreso: (m: string) => void): Promise<number> {
  const ctx = await prepararContexto({ salida, ubicacionesExtra: extra, onProgreso: progreso });
  const { casos, errores } = await cargarCasos(uno(a, "carpeta-casos") ?? carpetaCasosPorDefecto());
  for (const e of errores) io.err(`Caso no válido: ${e}`);
  const plataforma = io.plataforma ?? process.platform;
  const fase = (uno(a, "fase") ?? "ambas") as Fase | "ambas";
  if (!["rapida", "calidad", "ambas"].includes(fase)) { io.err("--fase debe ser rapida, calidad o ambas."); return 2; }
  if (flag(a, "listar")) { io.out(casos.map((c) => `${c.id}\t${c.funcion}\t${c.motor}`).join("\n")); return 0; }
  const auditables: ModeloAuditable[] = modelosAuditables(ctx.inv.elementos, ctx.dep, ctx.config.funciones, plataforma);
  const urlOllama = uno(a, "ollama-url") ?? ctx.config.motores.ollama;
  if (flag(a, "ollama") || uno(a, "ollama-modelos")) {
    try {
      const lista = await listarModelosOllama({ url: urlOllama });
      const pedidos = uno(a, "ollama-modelos")?.split(",").map((s) => s.trim()).filter(Boolean);
      for (const m of lista.filter((x) => !pedidos || pedidos.includes(x.nombre))) {
        const n = m.nombre.toLowerCase();
        const funciones = (ctx.config.funciones[m.nombre] ?? (/rerank/.test(n) ? ["reranker"] : /embed|bge|nomic|minilm|e5/.test(n) ? ["embeddings"] : /vl|vision|llava|moondream|minicpm-v/.test(n) ? ["asistente", "vision"] : ["asistente"])) as ModeloAuditable["funciones"];
        auditables.push({ id: `ollama:${m.nombre}`, nombre: m.nombre, ruta: null, identidad: m.digest, motor: "ollama", funciones, nombreMotor: m.nombre });
      }
    } catch (e) { io.err(`Ollama no disponible: ${(e as Error).message}`); }
  }
  const ejecutores: Partial<Record<"comfyui" | "ollama", EjecutorCaso>> = {
    comfyui: crearEjecutorComfy({ url: uno(a, "comfy-url") ?? ctx.config.motores.comfyui, ...(uno(a, "poll-ms") ? { pollMs: Number(uno(a, "poll-ms")) } : {}) }),
    ollama: crearEjecutorOllama({ url: urlOllama }),
  };
  const sensores: Sensor[] = flag(a, "sin-sensores") ? [] : [sensorNvidiaSmi, sensorMemoriaSistema, ...(uno(a, "pid-motor") ? [sensorMemoriaProceso(Number(uno(a, "pid-motor")))] : [])];
  const idsRef = [...new Set(casos.flatMap((c) => c.referencias))];
  const refs = await generarReferencias(join(salida, "referencias"), idsRef);
  for (const e of refs.errores) io.err(e);
  const motor = crearMotor({ salida, ejecutores, referencias: refs.rutas, sensores, ...(uno(a, "intervalo-muestreo-ms") ? { intervaloMuestreoMs: Number(uno(a, "intervalo-muestreo-ms")) } : {}),
    ...(uno(a, "carpeta-workflows") ? { carpetaWorkflows: resolve(uno(a, "carpeta-workflows")!) } : {}), reintentarFallos: flag(a, "reintentar-fallos"), configRelevante: { hw: ctx.config.hardware },
    onEvento: (e) => { if (e.tipo === "inicio") io.err(`▶ ${e.modelo} · ${e.caso} · ${e.fase}`); else if (e.tipo === "fin") io.err(`■ ${e.clave} → ${e.estado}`); } });
  let tareas = motor.planificar(auditables, casos, { fase, ...(uno(a, "solo") ? { solo: uno(a, "solo")! } : {}) });
  // La huella exige el SHA-256 del modelo: solo se calcula (con caché) para los que van a probarse.
  for (const m of new Set(tareas.map((t) => t.modelo))) if (m.motor === "comfyui" && !m.identidad && m.ruta) { const e = ctx.inv.elementos.find((x) => x.id === m.id)!; m.identidad = e.sha256 ?? (await ctx.cache.sha256(e.ruta, e.tamano, e.mtimeMs)); }
  tareas = tareas.filter((t) => t.modelo.identidad !== undefined);
  const ctl = new AbortController();
  const parar = (): void => ctl.abort();
  process.once("SIGINT", parar);
  io.out(`Casos planificados: ${tareas.length} (${new Set(tareas.map((t) => t.modelo.id)).size} modelos)`);
  const r = await motor.ejecutar(tareas, { reanudar: flag(a, "reanudar"), signal: ctl.signal });
  process.off("SIGINT", parar);
  const resultados = await cargarResultados(salida);
  const hoja = await generarHojaEvaluacion(salida, resultados);
  io.out(`Ejecutados ${r.ejecutados} · reutilizados ${r.reutilizados} · fallidos ${r.fallidos} · no aplicables ${r.noAplicables} · omitidos ${r.omitidos}\nResultados: ${motor.rutas.jsonl}\nHoja de evaluación visual: ${hoja.json} (${hoja.filas} filas)`);
  return r.fallidos ? 1 : 0;
}

export const nombreScript = (): string => basename(import.meta.url);

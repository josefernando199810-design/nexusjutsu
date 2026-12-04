/*
 * Las 17 FASES de la auditoría local (orquestador.ts las ejecuta; scripts/auditoria/auditar.mjs cablea la E/S real). Cada fase es una lista de
 * CASOS reanudables. Reutiliza lo existente en vez de duplicarlo:
 *   1-2  ./fases.ts (faseEntorno, tomarMuestra, motorComfy…) y ./nucleo.ts; dependencias según el catálogo (lib/lab/genjutsu/workflows/nodos.ts).
 *   3,5,6,16  la CLI de lib/lab/auditoria-modelos (ubicaciones, inventario, duplicados, rutas, probar, clasificar, no-util --plan, informe),
 *             inyectada como `ctx.cli` (nunca se usa --aplicar: lo destructivo queda preparado con su comando exacto).
 *   4    detección de motores (ComfyUI /system_stats, LightX2V /health, Ollama /api/tags). NO arranca ni para nada.
 *   7-15 pruebas `test/lab/pc/*.test.ts` (y las del laboratorio) con `node --test`; las que dependen de un motor se OMITEN con motivo si no está
 *        (y el caso queda «pendiente»: nunca «correcto»).
 *   17   informe final agregado (orquestador.escribirInformeAud).
 * Clasificación: correcto · fallo · pendiente · bloqueado · omitido · no-aplicable. Sin motor/GPU/Windows nada se da por bueno.
 */
import { copyFile, mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { carpetaCasosPorDefecto } from "../auditoria-modelos/casos.ts";
import { escribirWorkflows } from "../auditoria-modelos/generar-casos.ts";
import { leerJson } from "../auditoria-modelos/fsutil.ts";
import { cargarResultados } from "../auditoria-modelos/motor.ts";
import { MODELO_OLLAMA_POR_DEFECTO } from "../asistente/ollama.ts";
import { umbralesPara } from "../recursos/sensores.ts";
import { esHostLoopback } from "../motores/lightx2v-cliente.ts";
import { faseEntorno, motorComfy, motorLightx2v, motorOllama, NODOS_COMFY_PRUEBA, sondear, tomarMuestra, type ContextoPC } from "./fases.ts";
import { analizarNodeTest, recortarEvidencia, type Comprobacion } from "./nucleo.ts";
import { escribirInformeAud, rutasAud, type DefCasoAud, type DefFaseAud, type ItemAud, type EstadoItem, type ResultadoCasoAud } from "./orquestador.ts";

export interface ConfigAud {
  salida: string; ubicaciones: string[]; comfyUrl: string; ollamaUrl: string; lightx2vUrl: string; soloRapida: boolean; fasesPedidas: number[]; huellaRepo: string; sufijo: string;
}
export interface ContextoAud extends ContextoPC {
  aud: ConfigAud;
  /** CLI de la auditoría de modelos en el mismo proceso (salida capturada). Código 0 correcto · 1 fallos · 2 argumentos. */
  cli(argv: string[]): Promise<{ codigo: number; out: string; err: string }>;
}

const item = (id: string, titulo: string, estado: EstadoItem, motivo: string, evidencia?: string, medidas?: ItemAud["medidas"]): ItemAud => ({ id, titulo, estado, motivo, ...(evidencia ? { evidencia } : {}), ...(medidas ? { medidas } : {}) });
const deComp = (cs: Comprobacion[]): ItemAud[] => cs.map((c) => item(c.id, c.titulo, c.estado, c.motivo, c.evidencia, c.medidas));
const ev = (c: ContextoPC, t: string, maxLineas = 25): string => recortarEvidencia(t, { home: c.home, maxLineas });
const existe = (ruta: string): Promise<boolean> => stat(ruta).then(() => true, () => false);

// ---------- Utilidades de red (solo 127.0.0.1) ----------
async function vivo(c: ContextoAud, url: string, ruta: string): Promise<boolean> { const s = await sondear(c, url, ruta); return s.estado === "ok" && s.status === 200; }
async function objectInfo(c: ContextoAud): Promise<Record<string, unknown> | null> {
  let u: URL;
  try { u = new URL("/object_info", c.aud.comfyUrl); } catch { return null; }
  if (u.protocol !== "http:" || !esHostLoopback(u.hostname)) return null;
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 90_000);
  try { const r = await c.fetch(u.toString(), { signal: ctl.signal }); return r.status === 200 ? (JSON.parse(await r.text()) as Record<string, unknown>) : null; } catch { return null; } finally { clearTimeout(t); }
}
async function postLocal(c: ContextoAud, base: string, ruta: string, cuerpo: unknown): Promise<boolean> {
  let u: URL;
  try { u = new URL(ruta, base); } catch { return false; }
  if (u.protocol !== "http:" || !esHostLoopback(u.hostname)) return false;
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 15_000);
  try { const r = await c.fetch(u.toString(), { signal: ctl.signal, method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(cuerpo) }); return r.status >= 200 && r.status < 300; } catch { return false; } finally { clearTimeout(t); }
}

/** Libera los motores entre pruebas: ComfyUI POST /free {unload_models, free_memory} y Ollama keep_alive 0 en cada modelo cargado (/api/ps). Nunca lanza. */
export async function liberarRecursos(c: ContextoAud): Promise<{ comfy: boolean; ollama: number }> {
  const comfy = await postLocal(c, c.aud.comfyUrl, "/free", { unload_models: true, free_memory: true });
  let n = 0;
  const ps = await sondear(c, c.aud.ollamaUrl, "/api/ps");
  if (ps.estado === "ok" && ps.status === 200) {
    try { for (const m of ((JSON.parse(ps.cuerpo ?? "{}") as { models?: { name?: string }[] }).models ?? [])) if (m.name && (await postLocal(c, c.aud.ollamaUrl, "/api/generate", { model: m.name, keep_alive: 0 }))) n++; } catch { /* sin modelos */ }
  }
  return { comfy, ollama: n };
}

/** Sensores para los críticos (disco de la carpeta de salida y temperatura de la GPU). */
export async function sensoresAud(c: ContextoAud): Promise<{ discoLibreMb: number | null; tempC: number | null }> {
  const [libre, m] = await Promise.all([c.espacioLibreMb(c.aud.salida), tomarMuestra(c).catch(() => null)]);
  return { discoLibreMb: libre, tempC: m?.tempC ?? null };
}
/** Umbral de bloqueo de GPU del panel de recursos (lib/lab/recursos/sensores.ts umbralesPara): 88 °C, 85 °C en portátiles. */
export const tempMaxDelPanel = (gpuNombre?: string | null): number => umbralesPara({ gpuNombre: gpuNombre ?? null }).umbrales.gpuBloqueoC;

export const MOTORES_POR_FASE: Record<number, ("comfyui" | "ollama")[]> = { 5: ["comfyui", "ollama"], 6: ["comfyui"], 7: ["ollama"], 8: ["comfyui"], 9: ["comfyui"], 10: ["comfyui"], 11: ["comfyui"], 12: ["comfyui"], 13: ["comfyui"] };
/** Motor que respondía en esta ejecución y dejó de hacerlo tras 3 reintentos (2 s): parada segura. null = todo bien. */
export function crearVigia(c: ContextoAud, motores: ("comfyui" | "ollama")[]): () => Promise<string | null> {
  const R = rutasAud(c.aud.salida);
  return async () => {
    const vistos = new Set(await leerJson<string[]>(R.motoresVistos, []));
    const antes = vistos.size;
    for (const m of motores) {
      const [url, ruta] = m === "comfyui" ? [c.aud.comfyUrl, "/system_stats"] : [c.aud.ollamaUrl, "/api/tags"];
      let ok = await vivo(c, url, ruta);
      if (ok) { vistos.add(m); continue; }
      if (!vistos.has(m)) continue;
      for (let i = 0; i < 3 && !ok; i++) { await c.esperar(2000); ok = await vivo(c, url, ruta); }
      if (!ok) return `El motor ${m} respondía y dejó de hacerlo (3 reintentos sin éxito): caído sin recuperación. Arráncalo de nuevo y relanza el mismo comando para reanudar.`;
    }
    if (vistos.size !== antes) { await mkdir(R.estado, { recursive: true }); await writeFile(R.motoresVistos, JSON.stringify([...vistos])); }
    return null;
  };
}

// ---------- Casos de prueba con `node --test` ----------
const RE_OOM = /out of memory|\boom\b|CUDA error|OutOfMemory|cannot allocate/gi;
export function envMotores(c: ContextoAud): Record<string, string> {
  return { NX_COMFY_URL: c.aud.comfyUrl, NX_OLLAMA_URL: c.aud.ollamaUrl, NX_LIGHTX2V_URL: c.aud.lightx2vUrl, NX_AUDITORIA_SALIDA: c.aud.salida, NX_OLLAMA_MODELO: MODELO_OLLAMA_POR_DEFECTO };
}
export interface OpcionesTest { id: string; titulo: string; archivos: string[]; timeoutMs?: number; motor?: boolean; env?: Record<string, string> }
export function casoNodeTest(c: ContextoAud, o: OpcionesTest): DefCasoAud {
  return {
    id: o.id, titulo: o.titulo, usaRepo: true, liberar: !!o.motor,
    async ejecutar(): Promise<ResultadoCasoAud> {
      const faltan: string[] = [];
      for (const a of o.archivos) if (!a.includes("*") && !(await existe(join(c.repo, a)))) faltan.push(a);
      if (faltan.length) return { items: [item(`${o.id}.archivo`, o.titulo, "no-aplicable", `Falta ${faltan.join(", ")} en este repositorio (archivo ausente → no aplicable); no se inventa su resultado.`)] };
      const r = await c.ejecutar("node", ["--test", "--experimental-strip-types", "--no-warnings", ...o.archivos], { cwd: c.repo, timeoutMs: o.timeoutMs ?? 40 * 60_000, env: { ...envMotores(c), ...(o.env ?? {}) }, eco: true });
      const texto = `${r.stdout}\n${r.stderr}`;
      const oom = (texto.match(RE_OOM) ?? []).length;
      if (r.noEncontrado) return { items: [item(`${o.id}.node`, o.titulo, "bloqueado", "No se encontró «node» en el PATH.")] };
      if (r.agotado) return { items: [item(`${o.id}.tiempo`, o.titulo, "fallo", `Tiempo máximo agotado (${Math.round((o.timeoutMs ?? 40 * 60_000) / 60_000)} min).`, ev(c, texto))], oom };
      const t = analizarNodeTest(texto);
      if (!t) return { items: [item(`${o.id}.salida`, o.titulo, r.codigo === 0 ? "pendiente" : "fallo", r.codigo === 0 ? "Terminó con código 0 pero no se pudo leer el resumen de `node --test`." : `Terminó con código ${r.codigo ?? "?"} y sin resumen legible.`, ev(c, texto))], oom };
      const omitidasTxt = texto.split("\n").filter((l) => /SKIP|skipped|omitid/i.test(l) && !/^\s*[ℹ#]\s*skipped/i.test(l)).slice(0, 6).join("\n");
      const medidas = { pruebas: t.pruebas, ok: t.ok, fallos: t.fallos, omitidas: t.omitidas };
      if (r.codigo !== 0 || t.fallos > 0) return { items: [item(`${o.id}.fallos`, o.titulo, "fallo", `${t.fallos} prueba(s) fallida(s) de ${t.pruebas} (código ${r.codigo ?? "?"}).`, ev(c, texto, 40), medidas)], oom };
      if (t.pruebas > 0 && t.omitidas >= t.pruebas) return { items: [item(`${o.id}.omitidas`, o.titulo, "pendiente", `Todas las pruebas (${t.pruebas}) se omitieron: falta un motor o recurso (ver evidencia). Arranca el motor y repite esta fase.`, ev(c, omitidasTxt || texto), medidas)], oom };
      const out: ItemAud[] = [item(`${o.id}.ok`, o.titulo, "correcto", `${t.ok}/${t.pruebas} pruebas correctas.`, ev(c, texto, 12), medidas)];
      if (t.omitidas > 0) out.push(item(`${o.id}.parcial`, `${o.titulo} (omitidas)`, "pendiente", `${t.omitidas} prueba(s) omitida(s) por falta de motor o recurso.`, ev(c, omitidasTxt)));
      return { items: out, oom };
    },
  };
}

// ---------- Fase 1 ----------
const fase1 = (c: ContextoAud): DefFaseAud => ({ num: 1, id: "entorno-hardware", titulo: "Entorno y hardware", casos: () => [
  { id: "entorno", titulo: "SO, Node, ffmpeg, nvidia-smi, RAM, módulos de RAM, disco", ejecutar: async () => ({ items: deComp(await faseEntorno(c)) }) },
  { id: "sensores", titulo: "Muestra de RAM, VRAM, temperatura y disco", siempre: true, ejecutar: async () => {
    const m = await tomarMuestra(c), libre = await c.espacioLibreMb(c.aud.salida);
    const items = [
      item("sensores.ram", "RAM", "correcto", `RAM libre ${m.ramLibreMb} MB de ${m.ramTotalMb} MB.`, undefined, { ramLibreMb: m.ramLibreMb, ramTotalMb: m.ramTotalMb }),
      m.vramTotalMb === null ? item("sensores.vram", "VRAM y temperatura", "bloqueado", "Sin GPU NVIDIA legible con nvidia-smi: no se mide VRAM ni temperatura.") : item("sensores.vram", "VRAM y temperatura", "correcto", `VRAM usada ${m.vramUsadaMb ?? "?"} de ${m.vramTotalMb} MB; GPU a ${m.tempC ?? "?"} °C.`, undefined, { vramUsadaMb: m.vramUsadaMb, vramTotalMb: m.vramTotalMb, tempC: m.tempC }),
      item("sensores.disco", "Disco de la carpeta de salida", libre === null ? "pendiente" : "correcto", libre === null ? "No se pudo leer el espacio libre." : `${libre} MB libres en la carpeta de salida.`, undefined, { libreMb: libre }),
    ];
    return { items };
  } },
] });

// ---------- Fase 2 ----------
export function analizarFiltrosFfmpeg(texto: string): Set<string> {
  const s = new Set<string>();
  for (const linea of (texto ?? "").split("\n")) {
    const filtro = /^\s*[T.][S.][C.]?\s+(\w+)\s+\S+->\S+(?:\s|$)/.exec(linea);
    if (filtro) s.add(filtro[1]);
  }
  return s;
}
const NODOS_EXTRA_GGUF = ["UnetLoaderGGUF", "CLIPLoaderGGUF", "DualCLIPLoaderGGUF"];
async function nodosCatalogo(): Promise<{ paquete: string; repo: string; clases: string[]; opcional?: boolean }[]> {
  const mapa = new Map<string, { paquete: string; repo: string; clases: string[]; opcional?: boolean }>();
  try {
    const m = (await import("../genjutsu/workflows/nodos.ts")) as { NODOS: readonly { clase: string; paquete: string; repo: string }[] };
    for (const n of m.NODOS) { const g = mapa.get(n.paquete) ?? { paquete: n.paquete, repo: n.repo, clases: [] }; if (!g.clases.includes(n.clase)) g.clases.push(n.clase); mapa.set(n.paquete, g); }
  } catch { /* GENJUTSU aún sin nodos: solo el resto del catálogo */ }
  const base = mapa.get("ComfyUI (núcleo)") ?? { paquete: "ComfyUI (núcleo)", repo: "comfyanonymous/ComfyUI", clases: [] };
  for (const n of NODOS_COMFY_PRUEBA) if (!base.clases.includes(n) && n === "VAEDecodeTiled") base.clases.push(n);
  mapa.set(base.paquete, base);
  const extras = NODOS_COMFY_PRUEBA.filter((n) => n !== "VAEDecodeTiled" && ![...mapa.values()].some((g) => g.clases.includes(n)));
  if (extras.length) mapa.set("Nodos de motores (catálogo: RIFE/FILM/SeedVR2)", { paquete: "Nodos de motores (catálogo: RIFE/FILM/SeedVR2)", repo: "docs/lab/motores/CATALOGO_MOTORES_NODOS.md", clases: extras });
  mapa.set("ComfyUI-GGUF (city96)", { paquete: "ComfyUI-GGUF (city96)", repo: "city96/ComfyUI-GGUF", clases: NODOS_EXTRA_GGUF, opcional: true });
  return [...mapa.values()];
}
const fase2 = (c: ContextoAud): DefFaseAud => ({ num: 2, id: "instalacion-dependencias", titulo: "Instalación y dependencias", casos: () => [
  { id: "node-npm-git", titulo: "Node (≥ 22.6), npm y git", ejecutar: async () => {
    const [maj, min] = c.versionNode.replace(/^v/, "").split(".").map(Number);
    const out: ItemAud[] = [item("deps.node", "Node.js", maj > 22 || (maj === 22 && min >= 6) ? "correcto" : "fallo", maj > 22 || (maj === 22 && min >= 6) ? `Node ${c.versionNode}.` : `Node ${c.versionNode} < 22.6: instala Node 22 LTS o superior.`)];
    for (const [cmd, args, id] of [["npm", ["-v"], "npm"], ["git", ["--version"], "git"]] as const) {
      const r = await c.ejecutar(cmd, [...args], { timeoutMs: 20_000 });
      out.push(r.noEncontrado || r.codigo !== 0 ? item(`deps.${id}`, id, id === "npm" ? "fallo" : "bloqueado", `${id} no responde en el PATH.`) : item(`deps.${id}`, id, "correcto", `${id} ${r.stdout.trim().split("\n")[0]}`));
    }
    return { items: out };
  } },
  { id: "ffmpeg-filtros", titulo: "ffmpeg -filters: libass, librsvg, xfade, zoompan", ejecutar: async () => {
    const f = await c.ejecutar("ffmpeg", ["-hide_banner", "-filters"], { timeoutMs: 30_000 });
    if (f.noEncontrado) return { items: [item("deps.ffmpeg", "ffmpeg", "fallo", "ffmpeg no está en el PATH (instala una compilación «full» de ffmpeg).")] };
    const filtros = analizarFiltrosFfmpeg(f.stdout);
    const conf = await c.ejecutar("ffmpeg", ["-hide_banner", "-buildconf"], { timeoutMs: 30_000 });
    const dec = await c.ejecutar("ffmpeg", ["-hide_banner", "-decoders"], { timeoutMs: 30_000 });
    const items: ItemAud[] = [];
    const req = (id: string, ok: boolean, titulo: string, quitar: string) => items.push(item(`deps.ffmpeg.${id}`, titulo, ok ? "correcto" : "fallo", ok ? "Disponible." : `Falta: ${quitar}`));
    req("xfade", filtros.has("xfade"), "Filtro xfade (transiciones)", "tu ffmpeg no incluye el filtro xfade (necesita ffmpeg ≥ 4.3).");
    req("zoompan", filtros.has("zoompan"), "Filtro zoompan (movimiento de cámara)", "tu ffmpeg no incluye zoompan.");
    req("libass", filtros.has("ass") && filtros.has("subtitles") || /--enable-libass/.test(conf.stdout), "libass (subtítulos: filtros ass/subtitles)", "tu ffmpeg se compiló sin libass (usa una compilación «full»).");
    req("librsvg", /--enable-librsvg/.test(conf.stdout) || /\blibrsvg\b/.test(dec.stdout), "librsvg (decodificador SVG)", "tu ffmpeg se compiló sin librsvg (usa una compilación «full» o ffmpeg con --enable-librsvg).");
    items[0].evidencia = ev(c, `filtros detectados: ${filtros.size}`, 3);
    return { items };
  } },
  { id: "comfyui-paquetes", titulo: "ComfyUI: nodos del catálogo (/object_info)", ejecutar: async () => {
    if (!(await vivo(c, c.aud.comfyUrl, "/system_stats"))) return { items: [item("deps.comfyui", "ComfyUI", "pendiente", "ComfyUI no responde en 127.0.0.1: arráncalo (la auditoría no lo arranca) y repite esta fase.")] };
    const info = await objectInfo(c);
    if (!info) return { items: [item("deps.comfyui.object_info", "ComfyUI /object_info", "fallo", "ComfyUI responde pero /object_info no devolvió un JSON válido.")] };
    const items: ItemAud[] = [];
    for (const p of await nodosCatalogo()) {
      const faltan = p.clases.filter((k) => !(k in info));
      const id = `deps.comfyui.${p.paquete.replace(/[^\w]+/g, "-").toLowerCase()}`;
      if (!faltan.length) items.push(item(id, p.paquete, "correcto", `${p.clases.length} nodo(s) instalados.`));
      else items.push(item(id, p.paquete, p.opcional ? "pendiente" : p.paquete.startsWith("ComfyUI (n") ? "fallo" : "bloqueado", `Faltan nodos: ${faltan.join(", ")}. ${p.opcional ? "Solo hace falta con modelos GGUF. " : ""}Instala el paquete ${p.paquete} (${p.repo}) con el gestor de nodos de ComfyUI o en custom_nodes.`));
    }
    return { items };
  } },
  { id: "ollama-modelos", titulo: `Ollama: /api/tags y modelo ${MODELO_OLLAMA_POR_DEFECTO}`, ejecutar: async () => {
    const s = await sondear(c, c.aud.ollamaUrl, "/api/tags");
    if (s.estado !== "ok") return { items: [item("deps.ollama", "Ollama", "pendiente", "Ollama no responde en 127.0.0.1: arráncalo (la auditoría no lo arranca) y repite esta fase.")] };
    let nombres: string[] = [];
    try { nombres = ((JSON.parse(s.cuerpo ?? "{}") as { models?: { name?: string }[] }).models ?? []).map((m) => m.name ?? "").filter(Boolean); } catch { return { items: [item("deps.ollama", "Ollama", "fallo", "Respuesta de /api/tags no interpretable.")] }; }
    return { items: [item("deps.ollama", "Ollama /api/tags", "correcto", `${nombres.length} modelo(s) local(es).`, nombres.join("\n")), item("deps.ollama.modelo", `Modelo ${MODELO_OLLAMA_POR_DEFECTO}`, nombres.includes(MODELO_OLLAMA_POR_DEFECTO) ? "correcto" : "pendiente", nombres.includes(MODELO_OLLAMA_POR_DEFECTO) ? "Descargado." : `Falta: ejecuta «ollama pull ${MODELO_OLLAMA_POR_DEFECTO}» (la auditoría nunca descarga modelos).`)] };
  } },
  { id: "herramientas", titulo: "whisper-cli, pdftotext y Remotion", ejecutar: async () => {
    const items: ItemAud[] = [];
    const w = await c.ejecutar("whisper-cli", ["-h"], { timeoutMs: 20_000 });
    items.push(w.noEncontrado ? item("deps.whisper", "whisper-cli", "bloqueado", "whisper-cli no está en el PATH (compila whisper.cpp o añade su carpeta al PATH; hace falta para transcribir audio/vídeo).") : item("deps.whisper", "whisper-cli", "correcto", "whisper-cli responde."));
    const p = await c.ejecutar("pdftotext", ["-v"], { timeoutMs: 20_000 });
    items.push(p.noEncontrado ? item("deps.pdftotext", "pdftotext", "bloqueado", "pdftotext no está en el PATH (instala Poppler para Windows y añade su carpeta bin al PATH).") : item("deps.pdftotext", "pdftotext", "correcto", `pdftotext responde: ${ev(c, p.stderr + p.stdout, 2)}`));
    const rem = await existe(join(c.repo, "node_modules", "remotion", "package.json"));
    items.push(rem ? item("deps.remotion", "Remotion", "correcto", "Paquete remotion instalado en node_modules.") : item("deps.remotion", "Remotion", "bloqueado", "Falta el paquete remotion en node_modules: ejecuta «npm install» en la raíz del repositorio (revisa su licencia, decisión D8)."));
    return { items };
  } },
] });

// ---------- Fase 3 ----------
const ubic = (c: ContextoAud): string[] => c.aud.ubicaciones.flatMap((u) => ["--ubicacion", u]);
async function casoCli(c: ContextoAud, id: string, titulo: string, argv: string[], extra?: (r: { codigo: number; out: string; err: string }) => ItemAud[] | null): Promise<ResultadoCasoAud> {
  const r = await c.cli(argv);
  const prop = extra?.(r);
  if (prop) return { items: prop };
  const txt = `${r.out}\n${r.err}`;
  return { items: [item(`${id}`, titulo, r.codigo === 0 ? "correcto" : "fallo", r.codigo === 0 ? "Terminó con código 0." : `Terminó con código ${r.codigo} (${r.codigo === 2 ? "argumentos inválidos" : "hubo fallos"}).`, ev(c, txt, 30))] };
}
const fase3 = (c: ContextoAud): DefFaseAud => ({ num: 3, id: "inventario-multidisco", titulo: "Inventario multidisco", casos: () => {
  const S = ["--salida", c.aud.salida];
  const h = { huella: c.aud.ubicaciones };
  return [
    { id: "ubicaciones", titulo: "Ubicaciones configuradas", ...h, ejecutar: async () => {
      const cfg = await leerJson<{ ubicaciones?: unknown[] }>(join(c.aud.salida, "configuracion.json"), {});
      if (!c.aud.ubicaciones.length && !(cfg.ubicaciones?.length)) return { items: [item("ubicaciones", "Ubicaciones", "pendiente", "No hay ubicaciones de modelos: pasa -Ubicaciones \"D:\\modelos,C:\\ComfyUI\\models\" o añádelas con `modelos.mjs ubicaciones --anadir RUTA`.")] };
      return casoCli(c, "ubicaciones", "Ubicaciones", ["ubicaciones", ...S, ...ubic(c)]);
    } },
    { id: "inventario", titulo: "Inventario sin copiar (incompletos, dañados, workflows)", ...h, ejecutar: async () => {
      const r = await c.cli(["inventario", ...S, ...ubic(c)]);
      const m = /Modelos: (\d+) · incompletos\/dañados\/inseguros: (\d+)/.exec(r.out);
      if (r.codigo !== 0) return { items: [item("inventario", "Inventario", "fallo", `Código ${r.codigo}.`, ev(c, `${r.out}\n${r.err}`, 30))] };
      if (!m || Number(m[1]) === 0) return { items: [item("inventario", "Inventario", "pendiente", "El inventario no encontró ningún modelo: revisa -Ubicaciones y que las unidades estén conectadas.", ev(c, r.out))] };
      return { items: [item("inventario", "Inventario", "correcto", `${m[1]} modelos; ${m[2]} incompletos/dañados/inseguros (ver evidencia; se clasifican en la fase 16).`, ev(c, r.out, 30), { modelos: Number(m[1]), incompletos: Number(m[2]) })] };
    } },
    { id: "duplicados", titulo: "Duplicados por tamaño → hash parcial → SHA-256", ...h, ejecutar: () => casoCli(c, "duplicados", "Duplicados", ["duplicados", ...S, ...ubic(c)]) },
    { id: "rutas", titulo: "extra_model_paths.yaml y argumentos de Forge Neo (solo se generan)", ...h, ejecutar: () => casoCli(c, "rutas", "Rutas de motores", ["rutas", ...S, ...ubic(c)]) },
  ];
} });

// ---------- Fase 4 ----------
const fase4 = (c: ContextoAud): DefFaseAud => ({ num: 4, id: "motores", titulo: "Motores (detección; no se arrancan ni se paran)", casos: () => {
  const h = { huella: [c.aud.comfyUrl, c.aud.lightx2vUrl, c.aud.ollamaUrl] };
  return [
    { id: "comfyui", titulo: "ComfyUI /system_stats y nodos de motores", ...h, ejecutar: async () => ({ items: deComp(await motorComfy(c)) }) },
    { id: "lightx2v", titulo: "LightX2V /health", ...h, ejecutar: async () => ({ items: deComp(await motorLightx2v(c)) }) },
    { id: "ollama", titulo: "Ollama /api/tags y modelo del asistente", ...h, ejecutar: async () => ({ items: deComp(await motorOllama(c)) }) },
  ];
} });

// ---------- Fases 5 y 6 ----------
const CASOS_LORA = new Set(["lora-sobre-base"]);
async function prepararCasos(c: ContextoAud, sub: "general" | "lora"): Promise<string> {
  const cfg = await leerJson<{ funciones?: Record<string, unknown> }>(join(c.aud.salida, "configuracion.json"), {});
  const seedvr = Object.keys(cfg.funciones ?? {}).some((k) => /seedvr/i.test(k));
  const origen = carpetaCasosPorDefecto(), destino = join(c.aud.salida, "casos-auditoria", sub);
  await rm(destino, { recursive: true, force: true });
  await mkdir(destino, { recursive: true });
  for (const n of await readdir(origen)) {
    if (!n.endsWith(".json")) continue;
    const id = n.replace(/\.json$/, "");
    const esLora = CASOS_LORA.has(id), esSeed = id === "escalado-video-seedvr2";
    const va = sub === "lora" ? esLora || (esSeed && seedvr) : !esLora && !esSeed;
    if (va) await copyFile(join(origen, n), join(destino, n));
  }
  return destino;
}
async function casoProbar(c: ContextoAud, o: { id: string; titulo: string; fase: "rapida" | "calidad" | "ambas"; sub: "general" | "lora" }): Promise<ResultadoCasoAud> {
  const inicio = new Date().toISOString();
  const comfy = await vivo(c, c.aud.comfyUrl, "/system_stats"), ollama = await vivo(c, c.aud.ollamaUrl, "/api/tags");
  if (!comfy && !ollama) return { items: [item(`${o.id}.motores`, o.titulo, "pendiente", "Ni ComfyUI ni Ollama responden en 127.0.0.1: arráncalos (la auditoría no lo hace) y repite esta fase.")] };
  const wf = join(c.aud.salida, "workflows");
  const gen = await escribirWorkflows(wf);
  const casos = await prepararCasos(c, o.sub);
  const r = await c.cli(["probar", "--fase", o.fase, "--reanudar", "--salida", c.aud.salida, "--comfy-url", c.aud.comfyUrl, "--ollama-url", c.aud.ollamaUrl, "--carpeta-casos", casos, "--carpeta-workflows", wf, ...(ollama ? ["--ollama"] : []), ...ubic(c)]);
  const plan = /Casos planificados: (\d+)/.exec(r.out), cuenta = /Ejecutados (\d+) · reutilizados (\d+) · fallidos (\d+) · no aplicables (\d+) · omitidos (\d+)/.exec(r.out);
  const nuevos = [...(await cargarResultados(c.aud.salida)).values()].filter((x) => x.fin >= inicio);
  const oom = nuevos.filter((x) => x.error?.tipo === "oom").length;
  const detalle = [...(await cargarResultados(c.aud.salida)).values()].filter((x) => x.estado === "fallo" && casos).slice(0, 12).map((x) => `${x.modeloNombre} | ${x.casoId} | ${x.fase} | ${x.error?.tipo ?? "?"}: ${(x.motivo ?? x.error?.mensaje ?? "").slice(0, 160)}`).join("\n");
  const nota = `Generados ${gen.escritos.length} workflows; ${gen.noAplicables.length} casos «no aplicables» sin plantilla (workflows/no-aplicables.json).`;
  if (r.codigo === 2) return { items: [item(`${o.id}.args`, o.titulo, "fallo", "La CLI rechazó los argumentos.", ev(c, `${r.out}\n${r.err}`))], oom };
  if (plan && Number(plan[1]) === 0) return { items: [item(`${o.id}.sin-modelos`, o.titulo, "pendiente", `Sin modelos auditables para estos casos: añade -Ubicaciones y ejecuta la fase 3 (o asocia funciones en configuracion.json). ${nota}`, ev(c, r.out))], oom };
  const medidas = cuenta ? { ejecutados: Number(cuenta[1]), reutilizados: Number(cuenta[2]), fallidos: Number(cuenta[3]), noAplicables: Number(cuenta[4]), omitidos: Number(cuenta[5]) } : undefined;
  if (r.codigo !== 0 || (cuenta && Number(cuenta[3]) > 0)) return { items: [item(`${o.id}.fallos`, o.titulo, "fallo", `${cuenta ? `${cuenta[3]} caso(s) fallaron` : `Código ${r.codigo}`}: ver probar/resultados.jsonl y la evidencia. ${nota}`, ev(c, `${detalle}\n${r.out}\n${r.err}`, 40), medidas)], oom };
  return { items: [item(`${o.id}.ok`, o.titulo, "correcto", `Sin fallos. ${nota}`, ev(c, r.out, 20), medidas)], oom };
}
const fase5 = (c: ContextoAud): DefFaseAud => ({ num: 5, id: "modelos", titulo: "Pruebas de modelos (modelos.mjs probar)", casos: () => {
  const h = { huella: [c.aud.comfyUrl, c.aud.ollamaUrl, c.aud.ubicaciones, c.aud.soloRapida], siempre: true, liberar: true };
  const out: DefCasoAud[] = [{ id: "workflows", titulo: "Generar workflows <id>.api.json por arquitectura y GENJUTSU", ejecutar: async () => {
    const r = await escribirWorkflows(join(c.aud.salida, "workflows"));
    return { items: [item("workflows", "Workflows generados", r.escritos.length ? "correcto" : "fallo", `${r.escritos.length} generados (${r.escritos.join(", ")}); ${r.noAplicables.length} no aplicables con motivo.`, r.noAplicables.map((x) => `${x.casoId}: ${x.motivo}`).join("\n"))] };
  } }, { id: "probar-rapida", titulo: "probar --fase rapida (carga + 1 inferencia mínima)", ...h, ejecutar: () => casoProbar(c, { id: "probar-rapida", titulo: "Pruebas rápidas de modelos", fase: "rapida", sub: "general" }) }];
  if (!c.aud.soloRapida) out.push({ id: "probar-calidad", titulo: "probar --fase calidad (si la rápida pasó)", ...h, ejecutar: () => casoProbar(c, { id: "probar-calidad", titulo: "Pruebas de calidad de modelos", fase: "calidad", sub: "general" }) });
  else out.push({ id: "probar-calidad", titulo: "probar --fase calidad", ejecutar: async () => ({ items: [item("probar-calidad", "Fase de calidad", "omitido", "-SoloRapida: no se ejecuta la fase de calidad.")] }) });
  return out;
} });
const fase6 = (c: ContextoAud): DefFaseAud => ({ num: 6, id: "lora-workflows", titulo: "LoRA y workflows", casos: () => [
  { id: "validar-workflows", titulo: "Workflows generados frente a /object_info (nodos instalados)", huella: [c.aud.comfyUrl], ejecutar: async () => {
    const wf = join(c.aud.salida, "workflows");
    await escribirWorkflows(wf);
    if (!(await vivo(c, c.aud.comfyUrl, "/system_stats"))) return { items: [item("workflows.validar", "Validación contra ComfyUI", "pendiente", "ComfyUI no responde: no se pudieron comprobar los nodos de los workflows generados.")] };
    const info = await objectInfo(c);
    if (!info) return { items: [item("workflows.validar", "Validación contra ComfyUI", "fallo", "/object_info no devolvió un JSON válido.")] };
    const items: ItemAud[] = [];
    for (const n of (await readdir(wf)).filter((x) => x.endsWith(".api.json")).sort()) {
      const g = JSON.parse(await readFile(join(wf, n), "utf8")) as Record<string, { class_type: string }>;
      const faltan = [...new Set(Object.values(g).map((x) => x.class_type))].filter((k) => !(k in info));
      items.push(item(`workflows.${n.replace(/\.api\.json$/, "")}`, n, faltan.length ? "bloqueado" : "correcto", faltan.length ? `Faltan nodos en ComfyUI: ${faltan.join(", ")} (instala el paquete correspondiente: ver fase 2).` : "Todos los nodos del grafo están instalados."));
    }
    return { items };
  } },
  { id: "probar-lora", titulo: "probar casos de LoRA (y SeedVR2 si está asociado)", huella: [c.aud.comfyUrl, c.aud.ollamaUrl, c.aud.ubicaciones, c.aud.soloRapida], siempre: true, liberar: true, ejecutar: () => casoProbar(c, { id: "probar-lora", titulo: "Pruebas de LoRA sobre base compatible", fase: c.aud.soloRapida ? "rapida" : "ambas", sub: "lora" }) },
] });

// ---------- Fases 7-15 (node --test) ----------
const fase7 = (c: ContextoAud): DefFaseAud => ({ num: 7, id: "asistente", titulo: "Asistente", casos: () => [
  casoNodeTest(c, { id: "asistente-real", titulo: "Asistente con Ollama real (NX_OLLAMA_URL)", archivos: ["test/lab/pc/asistente-real.test.ts"], motor: true }),
  casoNodeTest(c, { id: "asistente-lab", titulo: "Pruebas del laboratorio del asistente", archivos: ["test/lab/asistente-*.test.ts"] }),
] });
const fase8 = (c: ContextoAud): DefFaseAud => ({ num: 8, id: "imagen", titulo: "Imagen por arquitectura", casos: () => [casoNodeTest(c, { id: "imagen-arquitecturas", titulo: "Plantillas por arquitectura + validarGrafoAntesDeEnviar contra /object_info real", archivos: ["test/lab/pc/imagen-arquitecturas.test.ts"], motor: true })] });
const fase9 = (c: ContextoAud): DefFaseAud => ({ num: 9, id: "secuencia", titulo: "Secuencia cinematográfica", casos: () => [casoNodeTest(c, { id: "secuencia-real", titulo: "7 imágenes + mejora a Ultra + secuencia-video (app real en 127.0.0.1)", archivos: ["test/lab/pc/secuencia-real.test.ts"], motor: true, timeoutMs: 120 * 60_000 })] });
const fase10 = (c: ContextoAud): DefFaseAud => ({ num: 10, id: "video", titulo: "Vídeo", casos: () => [casoNodeTest(c, { id: "video-real", titulo: "Vídeo por la app real (datos de prueba generados con ffmpeg)", archivos: ["test/lab/pc/video-real.test.ts"], motor: true, timeoutMs: 120 * 60_000 })] });
const fase11 = (c: ContextoAud): DefFaseAud => ({ num: 11, id: "genjutsu", titulo: "GENJUTSU", casos: () => [
  casoNodeTest(c, { id: "genjutsu-workflows", titulo: "Workflows de lib/lab/genjutsu/workflows frente a /object_info real", archivos: ["test/lab/pc/genjutsu-workflows.test.ts"], motor: true }),
  casoNodeTest(c, { id: "genjutsu-real", titulo: "GENJUTSU extremo a extremo (test/lab/pc/genjutsu-real.test.ts)", archivos: ["test/lab/pc/genjutsu-real.test.ts"], motor: true, timeoutMs: 180 * 60_000 }),
] });
const fase12 = (c: ContextoAud): DefFaseAud => ({ num: 12, id: "motion", titulo: "Motion / Doodle", casos: () => [casoNodeTest(c, { id: "motion-real", titulo: "Motion graphics y Doodle por la app real", archivos: ["test/lab/pc/motion-real.test.ts"], motor: true, timeoutMs: 90 * 60_000 })] });
const fase13 = (c: ContextoAud): DefFaseAud => ({ num: 13, id: "recursos-estabilidad", titulo: "Recursos y estabilidad", casos: () => [casoNodeTest(c, { id: "recursos-real", titulo: "Liberación real de VRAM medida con nvidia-smi y gestor con inactividad corta", archivos: ["test/lab/pc/recursos-real.test.ts"], motor: true })] });
const fase14 = (c: ContextoAud): DefFaseAud => ({ num: 14, id: "interfaz", titulo: "Interfaz (PC, tablet, teléfono)", casos: () => [
  { id: "recorrido", titulo: "scripts/demo/recorrido.ts contra la app real (PC y teléfono)", usaRepo: true, ejecutar: async () => {
    const dir = join(c.aud.salida, "interfaz", "demo");
    await mkdir(dir, { recursive: true });
    const r = await c.ejecutar("node", ["--experimental-strip-types", "--no-warnings", "scripts/demo/recorrido.ts", "--salida", dir], { cwd: c.repo, timeoutMs: 30 * 60_000, eco: true });
    const t = `${r.stdout}\n${r.stderr}`;
    if (r.noEncontrado) return { items: [item("interfaz.recorrido", "Recorrido visual", "bloqueado", "No se encontró node.")] };
    if (/Cannot find (module|package) 'playwright'|ERR_MODULE_NOT_FOUND.*playwright|playwright.*not (found|installed)|Executable doesn't exist/i.test(t)) return { items: [item("interfaz.recorrido", "Recorrido visual", "bloqueado", "Falta Playwright o su Chromium: `npm install --no-save playwright` y `npx playwright install chromium` (nunca dentro de datos descargados).", ev(c, t))] };
    return { items: [item("interfaz.recorrido", "Recorrido visual", r.codigo === 0 && !r.agotado ? "correcto" : "fallo", r.codigo === 0 ? `Recorrido terminado; capturas e indice.json en ${dir}.` : `Terminó con código ${r.codigo ?? "?"}${r.agotado ? " (tiempo agotado)" : ""}.`, ev(c, t, 30))] };
  } },
  casoNodeTest(c, { id: "interfaz-viewports", titulo: "Pantallas clave en PC, tablet y teléfono (sin desbordes ni errores de consola)", archivos: ["test/lab/pc/interfaz-real.test.ts"], timeoutMs: 30 * 60_000 }),
] });
const fase15 = (c: ContextoAud): DefFaseAud => ({ num: 15, id: "seguridad-recuperacion", titulo: "Seguridad y recuperación", casos: () => [
  casoNodeTest(c, { id: "lab-completo", titulo: "Batería completa del laboratorio (test/lab/*.test.ts)", archivos: ["test/lab/*.test.ts"], timeoutMs: 120 * 60_000 }),
  casoNodeTest(c, { id: "recuperacion-real", titulo: "Reinicio de la app a mitad de un trabajo y ubicación ausente (unidad desconectada simulada)", archivos: ["test/lab/pc/recuperacion-real.test.ts"] }),
] });

// ---------- Fase 16 ----------
const fase16 = (c: ContextoAud): DefFaseAud => ({ num: 16, id: "clasificacion-modelos", titulo: "Clasificación de modelos (nada se mueve)", casos: () => {
  const S = ["--salida", c.aud.salida];
  return [
    { id: "clasificar", titulo: "modelos.mjs clasificar", huella: c.aud.ubicaciones, siempre: true, ejecutar: () => casoCli(c, "clasificar", "Clasificación", ["clasificar", ...S, ...ubic(c)]) },
    { id: "no-util-plan", titulo: "modelos.mjs no-util --plan (NUNCA --aplicar aquí)", huella: c.aud.ubicaciones, siempre: true, ejecutar: () => casoCli(c, "no-util-plan", "Plan de NO_UTIL_NEXUSJUTSU", ["no-util", "--plan", ...S, ...ubic(c)]) },
    { id: "informe-modelos", titulo: "modelos.mjs informe", huella: c.aud.ubicaciones, siempre: true, ejecutar: () => casoCli(c, "informe-modelos", "Informe de modelos", ["informe", ...S, ...ubic(c)]) },
    { id: "comandos-pendientes", titulo: "Comandos exactos preparados (no se ejecutan)", siempre: true, ejecutar: async () => {
      const base = `node --experimental-strip-types --no-warnings scripts/auditoria/modelos.mjs`;
      const u = c.aud.ubicaciones.map((x) => `--ubicacion "${x}"`).join(" ");
      const lineas = [
        "# Comandos PREPARADOS por la auditoría. NINGUNO se ejecutó. Revisa primero los planes (no-util-plan.json, consolidacion-plan.json).",
        `# 1) Apartar lo clasificado como no útil (mueve a NO_UTIL_NEXUSJUTSU en la misma unidad; nunca borra). Pide confirmación escribiendo SI:`,
        `${base} no-util --aplicar --salida "${c.aud.salida}" ${u}`.trim(),
        `# 2) Plan de consolidación en una sola unidad (solo plan):`,
        `${base} consolidar --plan --destino D:\\Modelos --salida "${c.aud.salida}" ${u}`.trim(),
        `# 3) Aplicar la consolidación (copia verificada por SHA-256; el original se aparta, no se borra). Confirmación escribiendo SI:`,
        `${base} consolidar --aplicar --destino D:\\Modelos --salida "${c.aud.salida}" ${u}`.trim(),
        `# 4) Deshacer un movimiento: ${base} restaurar <manifiesto.json>`,
      ];
      await writeFile(join(c.aud.salida, "COMANDOS_PENDIENTES.txt"), `${lineas.join("\n")}\n`);
      return { items: [item("comandos-pendientes", "Comandos preparados", "correcto", `Escritos en COMANDOS_PENDIENTES.txt: no-util --aplicar y consolidar --aplicar quedan PENDIENTES de tu confirmación (la auditoría nunca los ejecuta).`, lineas.join("\n"))] };
    } },
  ];
} });

// ---------- Fase 17 ----------
const fase17 = (c: ContextoAud): DefFaseAud => ({ num: 17, id: "informe-final", titulo: "Informe final", casos: () => [{ id: "informe", titulo: "Informe agregado (JSON, Markdown y resumen de una pantalla)", siempre: true, ejecutar: async () => {
  const inf = await escribirInformeAud({ salida: c.aud.salida, fasesPedidas: c.aud.fasesPedidas, sufijo: c.aud.sufijo });
  const resumen = await readFile(rutasAud(c.aud.salida).resumen, "utf8");
  return { items: [item("informe", "Informe final", "correcto", `Veredicto: ${inf.veredicto}. Escritos informe-final.json, informe-final.md y RESUMEN.txt en la carpeta de salida.`, resumen)] };
} }] });

export function crearFasesAud(c: ContextoAud): DefFaseAud[] {
  return [fase1, fase2, fase3, fase4, fase5, fase6, fase7, fase8, fase9, fase10, fase11, fase12, fase13, fase14, fase15, fase16, fase17].map((f) => f(c));
}

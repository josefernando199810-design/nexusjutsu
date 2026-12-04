// Pantalla «Modelos y LoRA» (/modelos, solo administración) y registro de la biblioteca de workflows (workflows-lab.ts).
// Catálogo REAL en la tabla «recursos» (<datos>/tablas/recursos.json; este módulo es su único escritor): escanea la carpeta de
// modelos de los ajustes leyendo SOLO cabeceras safetensors/GGUF, calcula SHA-256 en segundo plano con progreso, clasifica,
// detecta duplicados por hash y rechaza formatos inseguros (.ckpt/.pt/pickle: nunca se abren). Nada se descarga de internet.
// Al integrarse en Codex: la tabla pasa a lib/store; el resto (importador, biblioteca/*) se conserva tal cual.
// La ficha añade el «Análisis detallado» de lib/lab/modelos/clasificar.ts (familia Wan 2.1/2.2 14B/5B T2V/I2V, FLUX.2,
// Qwen-Image, Z-Image, HiDream, HunyuanVideo, codificadores; precisión fp8/int8/nvfp4/GGUF) leyendo de nuevo SOLO la cabecera.
// Sin verificar: archivos de varios GB, Windows, y que ComfyUI use los modelos (eso depende de GPU/motor).
import { createHash } from "node:crypto";
import { access, stat } from "node:fs/promises";
import { basename, extname, join, relative } from "node:path";
import { checkCompatibility, checkLicense, type CompatTarget } from "../../biblioteca/compatibilidad.ts";
import { USAGE_STATES, transition, type UsageState } from "../../biblioteca/estados.ts";
import { RESOURCE_KINDS, deriveInventory, effectiveMemoryMB, fromIdentified, type Resource, type ResourceFormat, type ResourceKind } from "../../biblioteca/recurso.ts";
import { clasificarArchivo, ETIQUETAS_ARQUITECTURA, type Clasificacion, type ArquitecturaId } from "../../importador/clasificar.ts";
import { ImportadorError } from "../../importador/errores.ts";
import { calcularSha256, escanearCarpeta } from "../../importador/escanear.ts";
import { validarRutaServidor } from "../../importador/rutas.ts";
import { leerCabecera } from "../../modelos/cabeceras.ts";
import { clasificar, type ResultadoClasificacion } from "../../modelos/clasificar.ts";
import { crearAlmacenArchivo, type Almacen } from "../nucleo/almacen.ts";
import { ErrorHttp, esc, json, type Peticion, type Respuesta } from "../nucleo/http.ts";
import { botonAccion, fecha, formulario, insignia, pagina, pendiente, tarjeta } from "../nucleo/plantilla.ts";
import { volver, type Ctx, type Rutas } from "../servidor.ts";
import type { Servicios } from "../servicios.ts";
import { registrarWorkflows } from "./workflows-lab.ts";

type Region = "US" | "EU" | "UK" | "KR" | "OTHER";
const REGIONES: Region[] = ["US", "EU", "UK", "KR", "OTHER"];

export type Recurso = Resource & {
  nombreArchivo: string; rutaRelativa: string; mtimeMs: number;
  confianza: string; motivos: string[]; detalle: string | null; aviso: string | null; requiereRevision: boolean;
  lora: { rango: number | null; alfa: number | null; variante: string | null } | null; cuantizacion: string | null;
  rechazado: string | null; sha256Calculado: string | null; hashEn: string | null; errorHash: string | null;
  inventarioMotivo: string; escaneadoEn: string;
};

const tablas = new WeakMap<Servicios, Almacen<Recurso>>();
export function tablaRecursos(s: Servicios): Almacen<Recurso> {
  let t = tablas.get(s);
  if (!t) { t = crearAlmacenArchivo<Recurso>(join(s.datos, "tablas"), "recursos"); tablas.set(s, t); }
  return t;
}

// ---------- Hash en segundo plano ----------
type EstadoHash = { activo: boolean; cola: string[]; actual: { id: string; nombre: string; leidos: number; total: number } | null; hechos: number; errores: number };
const trabajos = new WeakMap<Servicios, EstadoHash>();
const estadoHash = (s: Servicios): EstadoHash => { let e = trabajos.get(s); if (!e) { e = { activo: false, cola: [], actual: null, hechos: 0, errores: 0 }; trabajos.set(s, e); } return e; };

function lanzarHash(s: Servicios, ids: string[]) {
  const e = estadoHash(s);
  for (const id of ids) if (!e.cola.includes(id) && e.actual?.id !== id) e.cola.push(id);
  if (e.activo || !e.cola.length) return;
  e.activo = true; e.hechos = 0; e.errores = 0;
  const t = tablaRecursos(s);
  void (async () => {
    try {
      while (e.cola.length) {
        const id = e.cola.shift()!;
        const r = await t.get(id).catch(() => null);
        if (!r || r.rechazado || !r.physicalPath) continue;
        e.actual = { id, nombre: r.name, leidos: 0, total: r.sizeBytes };
        try {
          const h = await calcularSha256(r.physicalPath, (l, tot) => { if (e.actual) { e.actual.leidos = l; e.actual.total = tot; } });
          const inv = deriveInventory(r.sha256, { pathExists: true, everSeen: true, computedSha256: h });
          await t.update(id, { sha256Calculado: h, hashEn: new Date().toISOString(), errorHash: null, inventory: inv.state, inventarioMotivo: inv.reason });
          e.hechos++;
        } catch (err) {
          e.errores++;
          await t.update(id, { errorHash: (err as Error).message.slice(0, 300) }).catch(() => null);
        }
      }
    } finally { e.actual = null; e.activo = false; }
  })();
}

// ---------- Utilidades ----------
const tam = (b: number) => (b >= 2 ** 30 ? `${(b / 2 ** 30).toFixed(2)} GB` : b >= 2 ** 20 ? `${(b / 2 ** 20).toFixed(1)} MB` : b >= 1024 ? `${(b / 1024).toFixed(1)} KB` : `${b} B`);
const USO: Record<UsageState, [string, "ok" | "aviso" | "error" | "info"]> = {
  "activado-automatico": ["Automático", "ok"], "solo-manual": ["Solo manual", "info"], "en-evaluacion": ["En evaluación", "aviso"], desactivado: ["Desactivado", "info"], incompatible: ["Incompatible", "error"],
};
const INV: Record<string, [string, "ok" | "aviso" | "error" | "info"]> = { instalado: ["Instalado", "info"], verificado: ["Verificado", "ok"], faltante: ["Faltante", "error"], desconocido: ["Sin comprobar", "aviso"] };
const KIND_ES: Record<string, string> = { checkpoint: "Checkpoint", "diffusion-image": "Difusión (imagen)", "diffusion-video": "Difusión (vídeo)", audio: "Audio", lora: "LoRA", vae: "VAE", "text-encoder": "Codificador de texto", controlnet: "ControlNet", upscaler: "Ampliador", "clip-vision": "CLIP visión", "custom-node": "Nodo personalizado", workflow: "Workflow" };
const idDe = (ruta: string) => `rec-${createHash("sha1").update(ruta).digest("hex").slice(0, 16)}`;

/** No-administración (o invitado) = «no encontrado», también en POST (devuelve 404 directo, no redirección). */
function noEncontrado(c: Ctx, p: Peticion): Respuesta {
  if (p.ruta.startsWith("/api/")) return json({ error: "No encontrado." }, 404);
  return pagina(c.v, { titulo: "No encontrado", activa: "", cuerpo: `<p>Esta página no existe. <a href="/">Volver al inicio</a>.</p>`, estado: 404 });
}
const esAdmin = (c: Ctx) => c.v.usuario?.rol === "admin";

function kindDe(cl: Clasificacion): ResourceKind {
  switch (cl.tipo) {
    case "lora": return "lora"; case "vae": return "vae"; case "text_encoder": return "text-encoder"; case "controlnet": return "controlnet";
    case "upscaler": return "upscaler"; case "clip_vision": return "clip-vision";
    case "diffusion_model": return cl.arquitectura === "wan" ? "diffusion-video" : "diffusion-image";
    default: return "checkpoint";
  }
}
function formatoDe(ext: string, cl: Clasificacion): ResourceFormat {
  if (ext === ".safetensors") return "safetensors"; if (ext === ".gguf") return "gguf"; if (ext === ".ckpt") return "ckpt"; if (ext === ".pt" || ext === ".pth") return "pt";
  return cl.formato === "pickle" ? "pickle" : "otro";
}

async function escanear(c: Ctx): Promise<{ nuevos: number; actualizados: number; rechazados: number; faltantes: number; omitidos: number; truncado: boolean }> {
  const a = await c.s.ajustes();
  if (!a.carpetaModelos) throw new ErrorHttp(400, "No hay carpeta de modelos configurada. Indícala en Configuración.");
  const t = tablaRecursos(c.s);
  let base: string; let res;
  try {
    base = await validarRutaServidor(a.carpetaModelos, { raices: [a.carpetaModelos] });
    res = await escanearCarpeta(base, { raices: [a.carpetaModelos] });
  } catch (e) {
    if (e instanceof ImportadorError) throw new ErrorHttp(400, e.message);
    throw e;
  }
  const ahora = new Date().toISOString();
  const previos = new Map((await t.list()).map((r) => [r.id, r]));
  const vistos = new Set<string>();
  const out = { nuevos: 0, actualizados: 0, rechazados: 0, faltantes: 0, omitidos: res.omitidos.length, truncado: res.truncado };
  const parahash: string[] = [];
  for (const f of res.archivos) {
    const id = idDe(f.rutaReal);
    if (vistos.has(id)) continue;
    vistos.add(id);
    const mtimeMs = (await stat(f.rutaReal)).mtimeMs;
    const prev = previos.get(id);
    if (prev && prev.mtimeMs === mtimeMs && prev.sizeBytes === f.tamano) {
      if (prev.inventory === "faltante") await t.update(id, { inventory: "instalado", inventarioMotivo: "El archivo volvió a aparecer en la carpeta." });
      if (!prev.rechazado && !prev.sha256Calculado) parahash.push(id);
      continue;
    }
    const cl = await clasificarArchivo(f.rutaReal);
    const ext = extname(f.ruta).toLowerCase();
    const rechazado = !cl.seguro ? (cl.formato === "pickle" ? `Formato inseguro (${ext}): puede ejecutar código al cargarse; no se abre. Convierte el modelo a safetensors desde una fuente de confianza.` : `Cabecera no válida: ${cl.aviso ?? "no se puede leer"}`) : null;
    const memoria = rechazado ? null : Math.ceil(f.tamano / 2 ** 20);
    const extras = {
      nombreArchivo: basename(f.ruta), rutaRelativa: relative(base, f.ruta), mtimeMs, confianza: cl.confianza, motivos: cl.motivos, detalle: cl.detalle, aviso: cl.aviso,
      requiereRevision: cl.requiereRevision || cl.tipo === "desconocido", lora: cl.lora, cuantizacion: cl.cuantizacion, rechazado,
      sha256Calculado: null, hashEn: null, errorHash: null, inventarioMotivo: "El archivo existe; el hash aún no se ha calculado.", escaneadoEn: ahora,
    };
    if (prev) {
      // Contenido cambiado: se reclasifica, se invalida el hash y lo activado vuelve a evaluación.
      await t.update(id, { ...extras, kind: kindDe(cl), architecture: cl.arquitectura === "desconocida" ? null : cl.arquitectura, format: formatoDe(ext, cl), sizeBytes: f.tamano,
        memory: { estimatedMB: memoria, measuredMB: null }, inventory: "instalado", usage: rechazado ? "incompatible" : prev.usage === "activado-automatico" ? "en-evaluacion" : prev.usage });
      out.actualizados++;
    } else {
      const base0 = fromIdentified({ kind: kindDe(cl), architecture: cl.arquitectura === "desconocida" ? null : cl.arquitectura, baseModel: null, format: formatoDe(ext, cl), sha256: null, sizeBytes: f.tamano, paths: [f.rutaReal], confidence: cl.confianza === "alto" ? 0.9 : cl.confianza === "medio" ? 0.6 : 0.3 },
        { id, name: basename(f.ruta, extname(f.ruta)), version: "1", source: { origin: "carpeta-local", url: null, retrievedAt: ahora }, license: null });
      await t.insert({ ...base0, ...extras, memory: { estimatedMB: memoria, measuredMB: null }, inventory: "instalado", usage: rechazado ? "incompatible" : "en-evaluacion" });
      out.nuevos++;
    }
    if (rechazado) out.rechazados++; else parahash.push(id);
  }
  for (const r of previos.values()) {
    if (vistos.has(r.id) || !r.physicalPath) continue;
    const existe = await access(r.physicalPath).then(() => true, () => false);
    if (!existe && r.inventory !== "faltante") {
      const inv = deriveInventory(r.sha256, { pathExists: false, everSeen: true, computedSha256: null });
      await t.update(r.id, { inventory: inv.state, inventarioMotivo: inv.reason, usage: r.usage === "activado-automatico" ? "desactivado" : r.usage });
      out.faltantes++;
    }
  }
  lanzarHash(c.s, parahash);
  return out;
}

function duplicados(rows: Recurso[]): Map<string, Recurso[]> {
  const m = new Map<string, Recurso[]>();
  for (const r of rows) if (r.sha256Calculado && !r.rechazado) m.set(r.sha256Calculado, [...(m.get(r.sha256Calculado) ?? []), r]);
  for (const [k, v] of m) if (v.length < 2) m.delete(k);
  return m;
}
const gruposDe = (r: Recurso, d: Map<string, Recurso[]>) => (r.sha256Calculado ? (d.get(r.sha256Calculado) ?? []).filter((x) => x.id !== r.id) : []);

function motivoNoActivar(r: Recurso, a: UsageState): string | null {
  if (a !== "activado-automatico" && a !== "solo-manual") return null;
  if (r.rechazado) return `No se puede activar: ${r.rechazado}`;
  if (r.inventory === "faltante") return "El archivo ya no está en disco.";
  if (r.requiereRevision) return "El tipo no se identificó con seguridad: revisa y fija el tipo en «Datos» antes de activarlo.";
  if (a === "activado-automatico") {
    if (!r.sha256Calculado) return "Falta calcular el hash SHA-256 (se hace en segundo plano tras escanear o con «Calcular hash»).";
    if (!r.license) return "Registra primero la licencia: la selección automática no usa recursos sin licencia conocida.";
    const lic = checkLicense(r, { region: null, purpose: "personal", authorizations: [], now: new Date() });
    if (lic.verdict === "incompatible") return "La licencia registrada no permite el uso personal.";
  }
  return null;
}

const guardarYVolver = (ruta: string, texto: string) => volver(ruta, "ok", texto);
async function cargarRecurso(c: Ctx, p: Peticion): Promise<Recurso | null> { return tablaRecursos(c.s).get(p.params.id); }

function celdaEstado(r: Recurso, dup: boolean) {
  const [u, tu] = USO[r.usage]; const [i, ti] = INV[r.inventory] ?? INV.desconocido;
  return `${insignia(u, tu)} ${insignia(i, ti)}${r.rechazado ? " " + insignia("Rechazado", "error") : ""}${dup ? " " + insignia("Duplicado", "aviso") : ""}${r.requiereRevision && !r.rechazado ? " " + insignia("Revisar tipo", "aviso") : ""}`;
}

async function paginaLista(c: Ctx, p: Peticion): Promise<Respuesta> {
  const a = await c.s.ajustes();
  const rows = (await tablaRecursos(c.s).list()).sort((x, y) => x.name.localeCompare(y.name));
  const dup = duplicados(rows);
  const q = (p.query.get("q") ?? "").trim().toLowerCase().slice(0, 80);
  const tipo = p.query.get("tipo") ?? "";
  const filtradas = rows.filter((r) => (!q || r.name.toLowerCase().includes(q) || r.rutaRelativa.toLowerCase().includes(q)) && (!tipo || r.kind === tipo));
  const e = estadoHash(c.s);
  const motor = await c.s.motor.estado().catch(() => null);
  const pend = !motor || !motor.comfy.ok ? pendiente("ComfyUI no está disponible: aquí solo se cataloga y verifica lo que hay en disco.", "Que ComfyUI cargue estos modelos y que las pruebas de generación funcionen queda pendiente de validación en el PC con GPU.") : "";
  const carpeta = a.carpetaModelos
    ? `<p>Carpeta de modelos: <code>${esc(a.carpetaModelos)}</code></p>${formulario(c.v, "/modelos/escanear", `<button class="nx-boton nx-boton--primario" type="submit">Escanear e importar la carpeta</button>`)}<p class="nx-pequeno">Lee solo las cabeceras; no carga pesos ni descarga nada. Los formatos .ckpt/.pt/pickle se rechazan y no se abren.</p>`
    : `<p>No hay carpeta de modelos configurada. Indícala en <a href="/configuracion">Configuración</a> y vuelve aquí.</p>`;
  const fila = (r: Recurso) => `<tr><td><a href="/modelos/${esc(r.id)}">${esc(r.name)}</a><div class="nx-pequeno">${esc(r.rutaRelativa)}</div></td><td>${esc(KIND_ES[r.kind] ?? r.kind)}</td><td>${esc(r.architecture ? ETIQUETAS_ARQUITECTURA[r.architecture as ArquitecturaId] ?? r.architecture : "—")}</td><td>${esc(r.format)}</td><td>${tam(r.sizeBytes)}</td><td>${celdaEstado(r, gruposDe(r, dup).length > 0)}</td></tr>`;
  const cuerpo = `<link rel="stylesheet" href="/estatico/modelos.css"><script src="/estatico/modelos.js" defer></script>
${pend}
${tarjeta("Carpeta de modelos", carpeta)}
<section class="nx-tarjeta" id="hash-panel" data-hash-panel ${e.activo ? 'data-activo="1"' : ""}><h2>Cálculo de hash (SHA-256)</h2><p data-hash-texto role="status">${e.activo ? "Calculando…" : "Sin cálculos en curso."}</p><progress data-hash-barra max="100" value="0" aria-label="Progreso del hash"></progress></section>
${tarjeta(`Catálogo (${filtradas.length} de ${rows.length})`, `<form method="get" action="/modelos" class="nx-fila"><label>Buscar <input name="q" value="${esc(q)}" maxlength="80"></label>
<label>Tipo <select name="tipo"><option value="">Todos</option>${RESOURCE_KINDS.map((k) => `<option value="${k}"${k === tipo ? " selected" : ""}>${esc(KIND_ES[k])}</option>`).join("")}</select></label><div><button class="nx-boton" type="submit">Filtrar</button></div></form>
${filtradas.length ? `<div class="nx-tabla-envoltura"><table class="nx-tabla"><thead><tr><th>Nombre</th><th>Tipo</th><th>Arquitectura</th><th>Formato</th><th>Tamaño</th><th>Estado</th></tr></thead><tbody>${filtradas.map(fila).join("")}</tbody></table></div>` : `<div class="nx-vacio-grande">Todavía no hay recursos en el catálogo. Escanea la carpeta de modelos para importarlos.</div>`}`)}`;
  return pagina(c.v, { titulo: "Modelos y LoRA", activa: "modelos", cuerpo });
}

const CONF: Record<string, "ok" | "aviso"> = { alta: "ok", media: "aviso", baja: "aviso" };
/** Relee la cabecera del archivo (dentro de la carpeta de modelos) y la clasifica con lib/lab/modelos. Nunca abre pickle. */
async function analisisDetallado(c: Ctx, rutaRelativa: string): Promise<string | null> {
  const a = await c.s.ajustes();
  if (!a.carpetaModelos) return null;
  let r: ResultadoClasificacion;
  try {
    const ruta = await validarRutaServidor(join(a.carpetaModelos, rutaRelativa), { raices: [a.carpetaModelos] });
    r = clasificar(await leerCabecera(ruta));
  } catch (e) {
    return `<p class="nx-texto-2">No se pudo releer la cabecera: ${esc((e as Error).message)}</p>`;
  }
  const fila = (t: string, v: string, conf: string, ev: string[], cand?: string[]) => `<dt>${esc(t)}</dt><dd>${esc(v === "pendiente" ? "pendiente (sin evidencia suficiente)" : v)} ${insignia(`confianza ${conf}`, CONF[conf] ?? "aviso")}${cand?.length ? `<div class="nx-pequeno">Candidatas: ${esc(cand.join(", "))}</div>` : ""}${ev.length ? `<div class="nx-pequeno">${esc(ev.slice(0, 4).join("; "))}</div>` : ""}</dd>`;
  return `<dl class="nx-datos">${fila("Tipo", r.tipo.valor, r.tipo.confianza, r.tipo.evidencia, r.tipo.candidatas)}${fila("Familia", r.familia.valor, r.familia.confianza, r.familia.evidencia, r.familia.candidatas)}${fila("Precisión", r.precision.etiqueta, r.precision.confianza, r.precision.evidencia)}
<dt>Parámetros</dt><dd>${r.parametros.valor === null ? "sin estimar" : `${(r.parametros.valor / 1e9).toFixed(2)} miles de millones`} <span class="nx-pequeno">(${esc(r.parametros.nota)})</span></dd></dl>${r.avisos.length ? `<ul class="nx-pequeno">${r.avisos.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}<p class="nx-pequeno">Firmas heurísticas por nombres y formas de tensores: verificadas solo con cabeceras sintéticas, no con modelos reales.</p>`;
}

async function paginaFicha(c: Ctx, p: Peticion): Promise<Respuesta> {
  const r = await cargarRecurso(c, p);
  if (!r) return noEncontrado(c, p);
  const todas = await tablaRecursos(c.s).list();
  const dup = gruposDe(r, duplicados(todas));
  const id = esc(r.id); const ruta = `/modelos/${r.id}`;
  const arqSel = (p.query.get("arq") ?? r.architecture ?? "sdxl");
  const regionSel = (REGIONES.includes(p.query.get("region") as Region) ? p.query.get("region") : null) as Region | null;
  const uso = p.query.get("uso") === "commercial" ? "commercial" : "personal";
  const motor = await c.s.motor.estado().catch(() => null);
  const vram = motor && Array.isArray(motor.gpu) ? (motor.gpu[0]?.vramLibreMB ?? null) : null;
  const target: CompatTarget = { architecture: arqSel, baseModel: null, acceptedFormats: [], installedNodes: {}, installedResourceIds: todas.map((x) => x.id), availableMemoryMB: vram, license: { region: regionSel, purpose: uso, authorizations: [], now: new Date() } };
  const comp = checkCompatibility(r, target);
  const compHtml = `<p>${insignia(comp.verdict === "compatible" ? "Compatible" : comp.verdict === "incompatible" ? "Incompatible" : "No verificable", comp.verdict === "compatible" ? "ok" : comp.verdict === "incompatible" ? "error" : "aviso")}</p>
${comp.explanations.length ? `<ul>${comp.explanations.map((x) => `<li><strong>${esc(x.motivo)}</strong> ${esc(x.remedio)}</li>`).join("")}</ul>` : ""}${comp.warnings.length ? `<ul class="nx-pequeno">${comp.warnings.map((w) => `<li>${esc(w)}</li>`).join("")}</ul>` : ""}${vram === null ? `<p class="nx-pequeno">Sin GPU detectada: la memoria disponible no se ha comprobado (pendiente de validación en el PC).</p>` : ""}`;
  const l = r.license;
  const conflictos = todas.filter((x) => r.conflictsWith.includes(x.id) || x.conflictsWith.includes(r.id));
  const otros = todas.filter((x) => x.id !== r.id && !conflictos.some((y) => y.id === x.id));
  const mem = effectiveMemoryMB(r);
  const btnUso = (a: UsageState, t: string) => r.usage === a ? "" : botonAccion(c.v, `${ruta}/uso`, t, { campos: { destino: a } });
  const datos = `<dl class="nx-datos"><dt>Archivo</dt><dd><code>${esc(r.rutaRelativa)}</code></dd><dt>Tamaño</dt><dd>${tam(r.sizeBytes)}</dd><dt>Formato</dt><dd>${esc(r.format)}${r.cuantizacion ? ` · ${esc(r.cuantizacion)}` : ""}</dd>
<dt>Arquitectura</dt><dd>${esc(r.architecture ? ETIQUETAS_ARQUITECTURA[r.architecture as ArquitecturaId] ?? r.architecture : "desconocida")} (confianza ${esc(r.confianza)})</dd>
${r.lora ? `<dt>LoRA</dt><dd>rango ${esc(r.lora.rango ?? "?")}, alfa ${esc(r.lora.alfa ?? "?")}${r.lora.variante ? ` · ${esc(r.lora.variante)}` : ""}</dd>` : ""}
<dt>Por qué esta clasificación</dt><dd>${esc(r.motivos.join("; ") || "—")}</dd>
<dt>Inventario</dt><dd>${celdaEstado(r, dup.length > 0)}<div class="nx-pequeno">${esc(r.inventarioMotivo)}</div></dd>
<dt>SHA-256</dt><dd><code class="nx-hash">${esc(r.sha256Calculado ?? "sin calcular")}</code>${r.errorHash ? `<div class="nx-pequeno">Error: ${esc(r.errorHash)}</div>` : ""}</dd>
<dt>Memoria</dt><dd>${mem === null ? "sin estimación" : `${mem} MB (${r.memory.measuredMB !== null ? "medida" : "estimada por el tamaño del archivo; no medida"})`}</dd></dl>`;
  const analisis = r.rechazado ? null : await analisisDetallado(c, r.rutaRelativa);
  const rech = r.rechazado ? `<div class="nx-flash nx-flash--error" role="alert">${esc(r.rechazado)}</div>` : "";
  const dupHtml = dup.length ? `<div class="nx-flash nx-flash--aviso" role="status">Mismo contenido (hash) que: ${dup.map((x) => `<a href="/modelos/${esc(x.id)}">${esc(x.rutaRelativa)}</a>`).join(", ")}. Conviene conservar una sola copia física.</div>` : "";
  const cuerpo = `<link rel="stylesheet" href="/estatico/modelos.css"><script src="/estatico/modelos.js" defer></script>
<p><a href="/modelos">← Volver al catálogo</a></p>${rech}${dupHtml}
${tarjeta("Ficha", datos + `<div class="nx-acciones">${botonAccion(c.v, `${ruta}/hash`, "Calcular hash", { desactivado: r.rechazado ? "No se hashea un formato rechazado." : null })}${botonAccion(c.v, `${ruta}/quitar`, "Quitar del catálogo", { clase: "nx-boton--peligro", confirmar: "¿Quitar del catálogo? El archivo en disco no se borra." })}</div>`)}
${analisis ? tarjeta("Análisis detallado (cabecera)", analisis) : ""}
${tarjeta("Uso en la selección automática", `<p>${insignia(USO[r.usage][0], USO[r.usage][1])}</p><div class="nx-acciones">${btnUso("activado-automatico", "Activar (automático)")}${btnUso("solo-manual", "Solo manual")}${btnUso("en-evaluacion", "En evaluación")}${btnUso("desactivado", "Desactivar")}</div><p class="nx-pequeno">Automático exige: hash calculado, licencia registrada, archivo presente y tipo identificado.</p>`)}
${tarjeta("Datos", formulario(c.v, `${ruta}/datos`, `<div class="nx-form"><label>Nombre <input name="nombre" value="${esc(r.name)}" maxlength="120" required></label><label>Versión <input name="version" value="${esc(r.version)}" maxlength="40"></label>
<label>Tipo <select name="kind">${RESOURCE_KINDS.map((k) => `<option value="${k}"${k === r.kind ? " selected" : ""}>${esc(KIND_ES[k])}</option>`).join("")}</select></label>
<label>Capacidades / etiquetas (separadas por comas) <input name="capacidades" value="${esc(r.capabilities.join(", "))}" maxlength="400"></label>
<label>Memoria medida (MB, opcional) <input name="memoria" type="number" min="1" max="1000000" value="${esc(r.memory.measuredMB ?? "")}"></label>
<button class="nx-boton nx-boton--primario" type="submit">Guardar datos</button></div>`))}
${tarjeta("Licencia", `${l ? `<p><strong>${esc(l.name)}</strong> · ${l.personalUse ? "uso personal sí" : "uso personal no"} · comercial: ${esc(l.commercialUse)}${l.commercialNote ? ` (${esc(l.commercialNote)})` : ""}${l.excludedRegions.length ? ` · excluye: ${esc(l.excludedRegions.join(", "))}` : ""}${/^https?:\/\//.test(l.url) ? ` · <a href="${esc(l.url)}" rel="noreferrer noopener">texto</a>` : ""}</p><p class="nx-pequeno">Registrada a mano el ${esc(fecha(l.verifiedAt))}; Nexusjutsu no verifica el texto oficial.</p>` : `<p>${insignia("Sin licencia registrada", "aviso")}</p>`}
${formulario(c.v, `${ruta}/licencia`, `<div class="nx-form"><label>Nombre de la licencia <input name="nombre" value="${esc(l?.name ?? "")}" maxlength="120" required></label><label>Enlace al texto oficial (http/https, opcional) <input name="url" value="${esc(l?.url ?? "")}" maxlength="400"></label>
<label>Clase <select name="clase">${["open", "community", "non-commercial", "proprietary"].map((k) => `<option${l?.kind === k ? " selected" : ""}>${k}</option>`).join("")}</select></label>
<label><input type="checkbox" name="personal" value="1"${!l || l.personalUse ? " checked" : ""}> Permite uso personal</label>
<label>Uso comercial <select name="comercial">${["yes", "conditional", "no"].map((k) => `<option${l?.commercialUse === k ? " selected" : ""}>${k}</option>`).join("")}</select></label>
<label>Nota comercial <input name="nota" value="${esc(l?.commercialNote ?? "")}" maxlength="300"></label>
<fieldset><legend>Regiones excluidas</legend>${REGIONES.map((g) => `<label><input type="checkbox" name="excluida" value="${g}"${l?.excludedRegions.includes(g) ? " checked" : ""}> ${g}</label>`).join(" ")}</fieldset>
<button class="nx-boton nx-boton--primario" type="submit">Guardar licencia</button></div>`)}`)}
${tarjeta("Compatibilidad y licencia por región", `<form method="get" action="${ruta}" class="nx-fila"><label>Modelo base (arquitectura) <select name="arq">${(Object.keys(ETIQUETAS_ARQUITECTURA) as ArquitecturaId[]).filter((k) => k !== "desconocida").map((k) => `<option value="${k}"${k === arqSel ? " selected" : ""}>${esc(ETIQUETAS_ARQUITECTURA[k])}</option>`).join("")}</select></label>
<label>Región de uso <select name="region"><option value="">Sin configurar</option>${REGIONES.map((g) => `<option${g === regionSel ? " selected" : ""}>${g}</option>`).join("")}</select></label>
<label>Uso <select name="uso"><option value="personal"${uso === "personal" ? " selected" : ""}>Personal</option><option value="commercial"${uso === "commercial" ? " selected" : ""}>Comercial</option></select></label><div><button class="nx-boton" type="submit">Comprobar</button></div></form>${compHtml}`)}
${tarjeta("Conflictos", `${conflictos.length ? `<ul>${conflictos.map((x) => `<li><a href="/modelos/${esc(x.id)}">${esc(x.name)}</a> ${r.conflictsWith.includes(x.id) ? botonAccion(c.v, `${ruta}/conflicto`, "Quitar", { campos: { otro: x.id, accion: "quitar" }, clase: "nx-boton--pequeno" }) : '<span class="nx-pequeno">(lo declara el otro recurso)</span>'}</li>`).join("")}</ul>` : "<p>Sin conflictos declarados.</p>"}
${otros.length ? formulario(c.v, `${ruta}/conflicto`, `<input type="hidden" name="accion" value="añadir"><div class="nx-fila"><label>No combinar con <select name="otro">${otros.map((x) => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join("")}</select></label><div><button class="nx-boton" type="submit">Declarar conflicto</button></div></div>`) : ""}`)}
${tarjeta("Pruebas y valoraciones (registro manual)", `${r.tests.length ? `<ul>${r.tests.map((t) => `<li>${esc(fecha(t.at))} · ${esc(t.kind)} · ${t.passed ? "superada" : "fallida"}${t.rating ? ` · ${t.rating}/5` : ""}${t.weight !== undefined ? ` · peso ${t.weight}` : ""}${t.note ? ` · ${esc(t.note)}` : ""}</li>`).join("")}</ul>` : "<p>Sin pruebas registradas.</p>"}
<p class="nx-pequeno">Son anotaciones tuyas; este equipo no ejecuta generaciones de prueba sin ComfyUI y GPU.</p>
${formulario(c.v, `${ruta}/prueba`, `<div class="nx-form"><label>Resultado <select name="paso"><option value="1">Superada</option><option value="0">Fallida</option></select></label><label>Valoración (1–5, opcional) <input name="valoracion" type="number" min="1" max="5"></label><label>Peso probado (0–2, opcional) <input name="peso" type="number" min="0" max="2" step="0.05"></label><label>Nota <input name="nota" maxlength="300"></label><button class="nx-boton" type="submit">Registrar prueba</button></div>`)}`)}
${tarjeta("Hash esperado (verificación)", `<p class="nx-pequeno">Pega el SHA-256 publicado por el autor para comprobar que el archivo es el original.</p>${formulario(c.v, `${ruta}/esperado`, `<div class="nx-fila"><label>SHA-256 esperado <input name="sha" value="${esc(r.sha256 ?? "")}" maxlength="64" pattern="[0-9a-fA-F]{64}" required></label><div><button class="nx-boton" type="submit">Verificar</button></div></div>`)}`)}`;
  return pagina(c.v, { titulo: r.name, activa: "modelos", cuerpo });
}

type Form = URLSearchParams;
function accionRecurso(r: Rutas, sufijo: string, f: (c: Ctx, rec: Recurso, form: Form) => Promise<string>) {
  r.post(`/modelos/:id/${sufijo}`, async (p, c) => {
    if (!esAdmin(c)) return noEncontrado(c, p);
    const rec = await cargarRecurso(c, p);
    if (!rec) return noEncontrado(c, p);
    const texto = await f(c, rec, await p.formulario());
    return guardarYVolver(`/modelos/${rec.id}`, texto);
  });
}

export function registrar(r: Rutas) {
  registrarWorkflows(r);
  r.get("/modelos", (p, c) => (esAdmin(c) ? paginaLista(c, p) : noEncontrado(c, p)));
  r.get("/modelos/:id", (p, c) => (esAdmin(c) ? paginaFicha(c, p) : noEncontrado(c, p)));
  r.get("/api/modelos/estado", (p, c) => {
    if (!esAdmin(c)) return noEncontrado(c, p);
    const e = estadoHash(c.s);
    return json({ activo: e.activo, pendientes: e.cola.length, hechos: e.hechos, errores: e.errores, actual: e.actual });
  });
  r.post("/modelos/escanear", async (p, c) => {
    if (!esAdmin(c)) return noEncontrado(c, p);
    const o = await escanear(c);
    return volver("/modelos", o.rechazados || o.truncado ? "aviso" : "ok", `Escaneo terminado: ${o.nuevos} nuevos, ${o.actualizados} actualizados, ${o.rechazados} rechazados por formato o cabecera, ${o.faltantes} faltantes, ${o.omitidos} omitidos${o.truncado ? " (listado truncado por límite)" : ""}. El hash se calcula en segundo plano.`);
  });
  accionRecurso(r, "hash", async (c, rec) => {
    if (rec.rechazado) throw new ErrorHttp(409, "No se hashea un formato rechazado.");
    lanzarHash(c.s, [rec.id]);
    return "Cálculo de hash en marcha en segundo plano.";
  });
  r.post("/modelos/:id/quitar", async (p, c) => {
    // Tras quitar, la ficha ya no existe: se vuelve a la lista (este registro tiene prioridad por ir después).
    if (!esAdmin(c)) return noEncontrado(c, p);
    const rec = await cargarRecurso(c, p);
    if (!rec) return noEncontrado(c, p);
    await tablaRecursos(c.s).remove(rec.id);
    return volver("/modelos", "ok", "Quitado del catálogo (el archivo sigue en disco).");
  });
  accionRecurso(r, "uso", async (c, rec, f) => {
    const a = f.get("destino") as UsageState;
    if (!USAGE_STATES.includes(a) || a === "incompatible") throw new ErrorHttp(400, "Estado no válido.");
    const t = transition(rec.usage, a);
    if (!t.ok) throw new ErrorHttp(409, t.error);
    const m = motivoNoActivar(rec, a);
    if (m) throw new ErrorHttp(409, m);
    await tablaRecursos(c.s).update(rec.id, { usage: a });
    return `Estado: ${USO[a][0]}.`;
  });
  accionRecurso(r, "datos", async (c, rec, f) => {
    const nombre = (f.get("nombre") ?? "").trim();
    if (!nombre || nombre.length > 120) throw new ErrorHttp(400, "El nombre es obligatorio (máximo 120 caracteres).");
    const kind = f.get("kind") as ResourceKind;
    if (!RESOURCE_KINDS.includes(kind)) throw new ErrorHttp(400, "Tipo no válido.");
    const memTxt = (f.get("memoria") ?? "").trim();
    const mem = memTxt === "" ? null : Number(memTxt);
    if (mem !== null && (!Number.isFinite(mem) || mem < 1 || mem > 1_000_000)) throw new ErrorHttp(400, "Memoria no válida.");
    const caps = [...new Set((f.get("capacidades") ?? "").split(",").map((x) => x.trim().toLowerCase()).filter((x) => x && x.length <= 60))].slice(0, 40);
    await tablaRecursos(c.s).update(rec.id, { name: nombre, version: (f.get("version") ?? "1").trim().slice(0, 40) || "1", kind, capabilities: caps, memory: { estimatedMB: rec.memory.estimatedMB, measuredMB: mem === null ? null : Math.round(mem) }, requiereRevision: false });
    return "Datos guardados.";
  });
  accionRecurso(r, "licencia", async (c, rec, f) => {
    const nombre = (f.get("nombre") ?? "").trim();
    if (!nombre || nombre.length > 120) throw new ErrorHttp(400, "El nombre de la licencia es obligatorio.");
    const url = (f.get("url") ?? "").trim();
    if (url && !/^https?:\/\/[^\s<>"']{1,380}$/.test(url)) throw new ErrorHttp(400, "El enlace debe empezar por http:// o https://.");
    const clase = f.get("clase") as "open" | "community" | "non-commercial" | "proprietary";
    const com = f.get("comercial") as "yes" | "conditional" | "no";
    if (!["open", "community", "non-commercial", "proprietary"].includes(clase) || !["yes", "conditional", "no"].includes(com)) throw new ErrorHttp(400, "Datos de licencia no válidos.");
    const excl = f.getAll("excluida").filter((x): x is Region => REGIONES.includes(x as Region));
    await tablaRecursos(c.s).update(rec.id, { license: { name: nombre, url, kind: clase, personalUse: f.get("personal") === "1", commercialUse: com, commercialNote: (f.get("nota") ?? "").trim().slice(0, 300) || null, excludedRegions: [...new Set(excl)], verifiedAt: new Date().toISOString() } });
    return "Licencia registrada.";
  });
  accionRecurso(r, "conflicto", async (c, rec, f) => {
    const otro = f.get("otro") ?? "";
    if (otro === rec.id || !(await tablaRecursos(c.s).get(otro))) throw new ErrorHttp(404, "Recurso no encontrado.");
    const lista = f.get("accion") === "quitar" ? rec.conflictsWith.filter((x) => x !== otro) : [...new Set([...rec.conflictsWith, otro])];
    await tablaRecursos(c.s).update(rec.id, { conflictsWith: lista });
    return "Conflictos actualizados.";
  });
  accionRecurso(r, "prueba", async (c, rec, f) => {
    const val = (f.get("valoracion") ?? "").trim(); const peso = (f.get("peso") ?? "").trim();
    const rating = val === "" ? undefined : Number(val); const weight = peso === "" ? undefined : Number(peso);
    if (rating !== undefined && !(Number.isInteger(rating) && rating >= 1 && rating <= 5)) throw new ErrorHttp(400, "La valoración debe ser de 1 a 5.");
    if (weight !== undefined && !(Number.isFinite(weight) && weight >= 0 && weight <= 2)) throw new ErrorHttp(400, "El peso debe estar entre 0 y 2.");
    const nota = (f.get("nota") ?? "").trim().slice(0, 300);
    const t = { at: new Date().toISOString(), kind: (rating !== undefined ? "valoracion" : "prueba") as "valoracion" | "prueba", passed: f.get("paso") === "1", ...(rating !== undefined ? { rating } : {}), ...(weight !== undefined ? { weight } : {}), ...(nota ? { note: nota } : {}) };
    await tablaRecursos(c.s).update(rec.id, { tests: [...rec.tests, t].slice(-100) });
    return "Prueba registrada.";
  });
  accionRecurso(r, "esperado", async (c, rec, f) => {
    const sha = (f.get("sha") ?? "").trim().toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(sha)) throw new ErrorHttp(400, "El SHA-256 debe tener 64 caracteres hexadecimales.");
    if (!rec.sha256Calculado) { await tablaRecursos(c.s).update(rec.id, { sha256: sha }); lanzarHash(c.s, [rec.id]); return "Hash esperado guardado; se verificará al terminar el cálculo."; }
    const inv = deriveInventory(sha, { pathExists: true, everSeen: true, computedSha256: rec.sha256Calculado });
    await tablaRecursos(c.s).update(rec.id, { sha256: sha, inventory: inv.state, inventarioMotivo: inv.reason });
    return inv.reason;
  });
}

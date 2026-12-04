// BIBLIOTECA COMPARTIDA con ComfyUI y Forge Neo SIN enlaces simbólicos: genera la configuración para que ambos motores lean las
// carpetas de las ubicaciones CONECTADAS, por tipo de modelo.
//  - ComfyUI: `extra_model_paths.yaml` (utils/extra_config.py de ComfyUI: cada sección admite `base_path`, `is_default` y una clave
//    por tipo de carpeta de folder_paths.py con una ruta por LÍNEA; sin base_path, las rutas deben ser absolutas). Aquí no se usa
//    base_path: cada valor es un escalar YAML entre comillas dobles con las rutas absolutas separadas por «\n», y las barras
//    invertidas de Windows y las comillas se escapan (`D:\\Mis modelos`). ComfyUI solo lo lee al ARRANCAR (hay que reiniciarlo).
//  - Forge Neo: argumentos de línea de comandos. VERIFICADO leyendo modules/cmd_args.py de la rama `neo` de
//    Haoming02/sd-webui-forge-classic (2026-12-04, solo lectura del código; NO probado ejecutando Forge Neo): `--ckpt-dirs`,
//    `--lora-dirs`, `--vae-dirs`, `--text-encoder-dirs` (aceptan varias carpetas: la opción se repite), `--embeddings-dir` y
//    `--esrgan-models-path` (una sola carpeta). Controlnet y modelos de difusión sueltos: «sin verificar» (no hay argumento
//    confirmado); se ofrece la carpeta de checkpoints de Forge como aproximación solo en la nota.
// Las carpetas se deducen del catálogo (carpeta real de cada archivo, colapsando las anidadas); solo ubicaciones CONECTADAS, y
// por defecto NO las «en evaluación». Las ubicaciones en evaluación no se exponen a propósito. LÍMITE: se comparte por CARPETA, no por
// archivo: un archivo rechazado (p. ej. pickle .ckpt) o con registro dañado que esté en la misma carpeta (o debajo) que otros válidos
// SÍ queda visible para el motor; por eso `plan.avisos` lo advierte y conviene mover esos archivos a otra carpeta. Las ubicaciones no
// pueden anidarse (ubicaciones.ts), así que una «en evaluación» no se expone a través de la carpeta de otra.
// Escritura: `escribirExtraModelPaths` exige confirmación, no sigue enlaces, y si ya hay un archivo del usuario hace antes una copia
// `.bak` (nunca sobrescribe una .bak anterior: usa `.bak.<fecha>`). Sin red. Dependencias: ./ubicaciones.ts, ../importador/rutas.ts.
import { constants } from "node:fs";
import { copyFile, lstat, readFile, rename, rm, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { motivoRutaInsegura } from "../importador/rutas.ts";
import type { RegistroModelo } from "./estado-modelo.ts";
import { moduloRuta, type EstadoUbicacion, type UbicacionFila } from "./ubicaciones.ts";

export const NOMBRE_YAML_COMFY = "extra_model_paths.yaml";
export const TIPOS_COMFY = ["checkpoints", "diffusion_models", "loras", "vae", "text_encoders", "clip_vision", "controlnet", "upscale_models"] as const;
export type TipoComfy = (typeof TIPOS_COMFY)[number];

export type RegistroCompartible = RegistroModelo & { clase?: string; familiaId?: string | null };

/** Tipo de carpeta de ComfyUI (folder_paths.py) según la clase de la biblioteca; null = no se comparte (workflows, audio, asistentes, desconocidos). */
export function tipoComfyDe(r: { clase?: string; familiaId?: string | null }): TipoComfy | null {
  switch (r.clase) {
    case "checkpoint": return "checkpoints";
    case "modelo-imagen": case "modelo-video": return "diffusion_models";
    case "lora": return "loras";
    case "vae": return "vae";
    case "controlnet": return "controlnet";
    case "restaurador": return "upscale_models";
    case "codificador-texto": return /^(clip-vision|siglip)/.test(r.familiaId ?? "") ? "clip_vision" : "text_encoders";
    default: return null;
  }
}

export type OpcionesCompartir = { plataforma?: NodeJS.Platform; incluirEvaluacion?: boolean; ahora?: () => Date };
export type SeccionUbicacion = { ubicacion: UbicacionFila; carpetas: Partial<Record<TipoComfy, string[]>> };
export type PlanCompartir = { secciones: SeccionUbicacion[]; omitidas: { etiqueta: string; motivo: string }[]; avisos: string[] };

const sinBarraFinal = (r: string, m: typeof import("node:path").posix): string => { const p = m.parse(r); return r.length > p.root.length ? r.replace(/[\\/]+$/, "") : r; };

/** Carpetas por ubicación conectada y tipo, deducidas del catálogo (la carpeta de cada archivo; las anidadas se colapsan en la superior). */
export function planCompartir(entradas: readonly { ubicacion: UbicacionFila; estado: EstadoUbicacion | null | undefined }[], registros: readonly RegistroCompartible[], o: OpcionesCompartir = {}): PlanCompartir {
  const plataforma = o.plataforma ?? process.platform;
  const m = moduloRuta(plataforma);
  const plan: PlanCompartir = { secciones: [], omitidas: [], avisos: [] };
  const ordenadas = [...entradas].sort((a, b) => a.ubicacion.prioridad - b.ubicacion.prioridad);
  for (const { ubicacion: u, estado } of ordenadas) {
    if (!estado || estado.estado !== "conectada") { plan.omitidas.push({ etiqueta: u.etiqueta, motivo: estado?.estado === "sin-permiso" ? "sin permiso de lectura" : "no está conectada" }); continue; }
    if (u.tipo === "evaluacion" && !o.incluirEvaluacion) { plan.omitidas.push({ etiqueta: u.etiqueta, motivo: "está «en evaluación» (no se expone a los motores salvo que lo pidas)" }); continue; }
    const porTipo = new Map<TipoComfy, Set<string>>();
    const mezcla = new Map<string, Set<TipoComfy>>();
    for (const r of registros) {
      if (r.ubicacionId !== u.id || r.rechazado || r.danado || !r.rutaRelativa) continue;
      const t = tipoComfyDe(r);
      if (!t) continue;
      const dir = m.dirname(r.rutaRelativa.replace(/[\\/]+/g, m.sep));
      const abs = sinBarraFinal(dir === "." ? u.ruta : m.join(u.ruta, dir), m);
      porTipo.set(t, (porTipo.get(t) ?? new Set()).add(abs));
      mezcla.set(abs, (mezcla.get(abs) ?? new Set()).add(t));
    }
    const carpetas: Partial<Record<TipoComfy, string[]>> = {};
    for (const t of TIPOS_COMFY) {
      const dirs = [...(porTipo.get(t) ?? [])].sort();
      const clave = (d: string) => (plataforma === "win32" ? d.toLowerCase() : d);
      const finales = dirs.filter((d) => !dirs.some((o2) => o2 !== d && clave(d).startsWith(clave(o2) + m.sep)));
      if (finales.length) carpetas[t] = finales;
    }
    const comparte = Object.values(carpetas).flat();
    const clave2 = (d: string) => (plataforma === "win32" ? d.toLowerCase() : d);
    const expuestos = new Set<string>();
    for (const r of registros) {
      if (r.ubicacionId !== u.id || !(r.rechazado || r.danado) || !r.rutaRelativa) continue;
      const dir = m.dirname(r.rutaRelativa.replace(/[\\/]+/g, m.sep));
      const abs = sinBarraFinal(dir === "." ? u.ruta : m.join(u.ruta, dir), m);
      if (comparte.some((c) => clave2(abs) === clave2(c) || clave2(abs).startsWith(clave2(c) + m.sep))) expuestos.add(`${r.rutaRelativa}`);
    }
    if (expuestos.size) plan.avisos.push(`«${unaLinea(u.etiqueta)}»: ${expuestos.size} archivo(s) rechazado(s) o con registro dañado están en carpetas compartidas con los motores y quedarán visibles para ellos (se comparte por carpeta, no por archivo): muévelos a otra carpeta. Ejemplo: ${unaLinea([...expuestos][0])}`);
    for (const [dir, ts] of mezcla) if (ts.size > 1) plan.avisos.push(`La carpeta ${dir} mezcla ${[...ts].join(" y ")}: los motores verán todos esos archivos en cada lista (puede haber entradas que no corresponden a ese tipo).`);
    if (Object.keys(carpetas).length) plan.secciones.push({ ubicacion: u, carpetas });
    else plan.omitidas.push({ etiqueta: u.etiqueta, motivo: "no tiene modelos catalogados de ningún tipo compartible (escanea primero)" });
  }
  return plan;
}

// ---------- ComfyUI (YAML) ----------
/** Escalar YAML entre comillas dobles: escapa «\», «"», saltos y todo carácter de control/separador de línea de YAML 1.1. */
export function yamlDoble(s: string): string {
  let o = "";
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    if (ch === "\\") o += "\\\\";
    else if (ch === '"') o += '\\"';
    else if (ch === "\n") o += "\\n";
    else if (c < 0x20 || (c >= 0x7f && c <= 0x9f) || c === 0x2028 || c === 0x2029 || c === 0xfeff) o += c <= 0xffff ? `\\u${c.toString(16).padStart(4, "0")}` : ch;
    else o += ch;
  }
  return `"${o}"`;
}
const slug = (s: string): string => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 30) || "ubicacion";
const unaLinea = (s: string): string => s.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ").slice(0, 120);

/** Sin fecha ni datos que cambien entre generaciones: regenerar con lo mismo da el mismo texto (así «sin cambios» se detecta). */
export function generarYamlComfy(plan: PlanCompartir): string {
  const L: string[] = [
    "# extra_model_paths.yaml generado por Nexusjutsu. No lo edites a mano: se regenera desde «Modelos y LoRA».",
    "# Una sección por ubicación CONECTADA; cada tipo lista sus carpetas (una por línea). Reinicia ComfyUI para que lo relea.",
  ];
  if (!plan.secciones.length) L.push("# (Ninguna ubicación conectada con modelos catalogados: archivo sin secciones.)");
  const usados = new Set<string>();
  for (const s of plan.secciones) {
    let nombre = `nexusjutsu_${slug(s.ubicacion.etiqueta)}`;
    if (usados.has(nombre)) nombre = `${nombre}_${slug(s.ubicacion.id)}`;
    usados.add(nombre);
    L.push("", `# ${unaLinea(s.ubicacion.etiqueta)} (${s.ubicacion.tipo}, prioridad ${s.ubicacion.prioridad})`, `${nombre}:`);
    for (const t of TIPOS_COMFY) { const c = s.carpetas[t]; if (c?.length) L.push(`  ${t}: ${yamlDoble(c.join("\n"))}`); }
  }
  return `${L.join("\n")}\n`;
}

// ---------- Forge Neo (argumentos) ----------
export const FORGE_NEO_VERIFICACION = "Leído de modules/cmd_args.py (rama neo de Haoming02/sd-webui-forge-classic) el 2026-12-04; no probado ejecutando Forge Neo." as const;
export type ArgumentoForge = { opcion: string; tipo: TipoComfy | "embeddings"; valores: string[]; verificado: boolean; nota: string };
export type SalidaForge = { argumentos: ArgumentoForge[]; sinArgumento: { tipo: TipoComfy; carpetas: string[]; nota: string }[]; lineaComandos: string; avisos: string[] };

const OPCION_FORGE: Partial<Record<TipoComfy, { opcion: string; unica: boolean }>> = {
  checkpoints: { opcion: "--ckpt-dirs", unica: false }, loras: { opcion: "--lora-dirs", unica: false }, vae: { opcion: "--vae-dirs", unica: false },
  text_encoders: { opcion: "--text-encoder-dirs", unica: false }, upscale_models: { opcion: "--esrgan-models-path", unica: true },
};

export function generarArgumentosForge(plan: PlanCompartir): SalidaForge {
  const out: SalidaForge = { argumentos: [], sinArgumento: [], lineaComandos: "", avisos: [] };
  const juntar = (t: TipoComfy): string[] => [...new Set(plan.secciones.flatMap((s) => s.carpetas[t] ?? []))];
  const peligrosa = (p: string) => /["%!\u0000-\u001f]/.test(p);
  for (const t of TIPOS_COMFY) {
    const todas = juntar(t);
    if (!todas.length) continue;
    const buenas = todas.filter((p) => !peligrosa(p));
    for (const p of todas.filter(peligrosa)) out.avisos.push(`Ruta omitida de los argumentos (contiene «"», «%», «!» o controles, peligrosos en un .bat): ${p.replace(/[\u0000-\u001f]/g, "?")}`);
    const def = OPCION_FORGE[t];
    if (def) {
      if (def.unica && buenas.length > 1) out.avisos.push(`${def.opcion} acepta UNA sola carpeta: se usa la de mayor prioridad (${buenas[0]}); el resto (${buenas.length - 1}) no se pasa a Forge.`);
      const valores = def.unica ? buenas.slice(0, 1) : buenas;
      if (valores.length) out.argumentos.push({ opcion: def.opcion, tipo: t, valores, verificado: true, nota: `Verificado en el código fuente (${FORGE_NEO_VERIFICACION})` });
    } else {
      const nota = t === "diffusion_models" ? "SIN VERIFICAR: Forge Neo no tiene un argumento confirmado para carpetas de modelos de difusión sueltas (UNet); revisa si los carga desde --ckpt-dirs."
        : t === "controlnet" ? "SIN VERIFICAR: el argumento de ControlNet depende de la extensión instalada; no se confirmó ninguno."
        : t === "clip_vision" ? "SIN VERIFICAR: no se encontró un argumento de Forge Neo para CLIP visión."
        : "SIN VERIFICAR: sin argumento confirmado.";
      out.sinArgumento.push({ tipo: t, carpetas: buenas, nota });
    }
  }
  out.lineaComandos = out.argumentos.flatMap((a) => a.valores.map((v) => `${a.opcion} "${v}"`)).join(" ");
  return out;
}
export const textoWebuiUser = (f: SalidaForge): string => `@echo off\r\nrem Fragmento generado por Nexusjutsu para webui-user.bat de Forge Neo (no se escribe solo: cópialo tú).\r\nrem ${FORGE_NEO_VERIFICACION}\r\nset COMMANDLINE_ARGS=${f.lineaComandos}\r\n`;

// ---------- Escritura confirmada con copia .bak ----------
export type EscrituraIo = {
  tipoDe(ruta: string): Promise<"archivo" | "enlace" | "carpeta" | "otro" | null>;
  leer(ruta: string): Promise<string>;
  copiarSinSobrescribir(origen: string, destino: string): Promise<void>;
  /** Escribe en un temporal exclusivo y renombra sobre el destino. */
  escribirAtomico(ruta: string, texto: string): Promise<void>;
};
export const escrituraIoReal: EscrituraIo = {
  async tipoDe(ruta) { try { const l = await lstat(ruta); return l.isSymbolicLink() ? "enlace" : l.isFile() ? "archivo" : l.isDirectory() ? "carpeta" : "otro"; } catch { return null; } },
  leer: (ruta) => readFile(ruta, "utf8"),
  copiarSinSobrescribir: (o, d) => copyFile(o, d, constants.COPYFILE_EXCL),
  async escribirAtomico(ruta, texto) {
    const tmp = `${ruta}.nexus-${randomUUID().slice(0, 8)}.tmp`;
    try { await writeFile(tmp, texto, { flag: "wx", mode: 0o644 }); await rename(tmp, ruta); } catch (e) { await rm(tmp, { force: true }).catch(() => undefined); throw e; }
  },
};

export type ResultadoEscritura = { ok: true; ruta: string; creado: boolean; sinCambios: boolean; copia: string | null } | { ok: false; motivo: string };

/**
 * Escribe `extra_model_paths.yaml` en `carpetaComfy` SOLO con `confirmado === true`. Si ya existe, primero lo copia a
 * `extra_model_paths.yaml.bak` (o `.bak.<fecha>` si esa ya existe) y no escribe si la copia falla. No sigue enlaces simbólicos
 * (ni en el archivo ni en la carpeta destino). `exigirComfy`: la carpeta debe contener main.py de ComfyUI.
 */
export async function escribirExtraModelPaths(o: {
  carpetaComfy: unknown; contenido: string; confirmado: boolean; plataforma?: NodeJS.Platform; exigirComfy?: boolean; io?: EscrituraIo; ahora?: () => Date;
}): Promise<ResultadoEscritura> {
  const plataforma = o.plataforma ?? process.platform;
  const io = o.io ?? escrituraIoReal;
  const m = moduloRuta(plataforma);
  if (o.confirmado !== true) return { ok: false, motivo: "Falta la confirmación de la administración para escribir el archivo." };
  const carpeta = typeof o.carpetaComfy === "string" ? o.carpetaComfy.trim() : "";
  const mal = motivoRutaInsegura(carpeta, plataforma, 300);
  if (mal) return { ok: false, motivo: `Carpeta de ComfyUI no válida: ${mal}` };
  const tCarpeta = await io.tipoDe(carpeta);
  if (tCarpeta !== "carpeta") return { ok: false, motivo: tCarpeta === "enlace" ? "La carpeta de ComfyUI es un enlace simbólico: indica la carpeta real." : "La carpeta de ComfyUI no existe." };
  if (o.exigirComfy !== false && (await io.tipoDe(m.join(carpeta, "main.py"))) !== "archivo") return { ok: false, motivo: "No parece una carpeta de ComfyUI (falta main.py). Indica la carpeta que contiene main.py." };
  if (o.contenido.length > 1024 * 1024) return { ok: false, motivo: "El contenido generado es demasiado grande." };
  const destino = m.join(carpeta, NOMBRE_YAML_COMFY);
  const existente = await io.tipoDe(destino);
  if (existente === "enlace" || existente === "carpeta" || existente === "otro") return { ok: false, motivo: `Ya existe «${NOMBRE_YAML_COMFY}» y no es un archivo regular (enlace o carpeta): no se toca.` };
  let copia: string | null = null;
  if (existente === "archivo") {
    let actual = "";
    try { actual = await io.leer(destino); } catch { /* se copiará igualmente */ }
    if (actual === o.contenido) return { ok: true, ruta: destino, creado: false, sinCambios: true, copia: null };
    const sello = (o.ahora ?? (() => new Date()))().toISOString().replace(/[-:.TZ]/g, "").slice(0, 14);
    for (const cand of [`${destino}.bak`, `${destino}.bak.${sello}`, `${destino}.bak.${sello}-${randomUUID().slice(0, 4)}`]) {
      try { await io.copiarSinSobrescribir(destino, cand); copia = cand; break; }
      catch (e) { if ((e as NodeJS.ErrnoException).code !== "EEXIST") return { ok: false, motivo: `No se pudo hacer la copia de seguridad (${(e as NodeJS.ErrnoException).code ?? (e as Error).message}); no se escribe nada.` }; }
    }
    if (!copia) return { ok: false, motivo: "No se pudo crear una copia .bak nueva; no se escribe nada." };
  }
  try { await io.escribirAtomico(destino, o.contenido); }
  catch (e) { return { ok: false, motivo: `No se pudo escribir ${NOMBRE_YAML_COMFY} (${(e as NodeJS.ErrnoException).code ?? (e as Error).message}).${copia ? ` La copia ${copia} sigue ahí.` : ""}` }; }
  return { ok: true, ruta: destino, creado: existente === null, sinCambios: false, copia };
}

/*
 * ORQUESTADOR de la auditoría local de Nexusjutsu para Codex (Windows): 17 fases seleccionables, estado persistente por fase y caso,
 * reanudación por huella, cerrojo de doble ejecución, PAUSA entre casos, parada segura ante críticos, progreso real e informe
 * (JSON + Markdown + resumen de una pantalla). Núcleo con TODA la E/S inyectada (probado en Linux con servicios falsos);
 * el cableado real está en scripts/auditoria/auditar.mjs y las fases concretas en ./fases-auditoria.ts.
 *
 * Reutiliza el patrón de lib/lab/auditoria-modelos/motor.ts: JSONL de solo añadir (estado/casos.jsonl) + índice atómico
 * (estado/indice.json, reconstruible desde el JSONL), huella SHA-256 (huella.ts) y utilidades de fsutil.ts.
 * Arquitectura: un SUPERVISOR (este módulo, `supervisar`) lanza un PROCESO HIJO por fase (`auditar.mjs --hijo N`), con su log en
 * logs/fase-NN-<id>.log; el hijo ejecuta los casos (`ejecutarFaseHijo`) y escribe el estado tras CADA caso. Si el hijo muere
 * (kill, fallo del sistema), al reanudar el caso interrumpido se rehace y los válidos no se repiten.
 * Clasificación honesta: correcto · fallo · pendiente · bloqueado · omitido · no-aplicable. Solo correcto/omitido/no-aplicable con la misma
 * huella se saltan al reanudar; fallo, pendiente y bloqueado se reintentan (el entorno puede haber cambiado).
 * Códigos de salida: 0 sin fallos · 1 con fallos · 2 argumentos · 3 parada crítica · 4 ya hay otra ejecución (cerrojo).
 * Falta verificar: ejecución en Windows 11 con GPU y motores reales (todo lo probado aquí usa servicios falsos y la app real en 127.0.0.1).
 */
import { mkdir, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { anadirJsonl, escribirJsonAtomico, leerJson, leerJsonl } from "../auditoria-modelos/fsutil.ts";
import { canonico, hashTexto } from "../auditoria-modelos/huella.ts";
import { salidaPorDefecto } from "../auditoria-modelos/configuracion.ts";
import { recortarEvidencia } from "./nucleo.ts";

export const VERSION_ORQUESTADOR = "1.0.0";

// ---------- Catálogo de fases ----------
export const FASES_META = [
  { num: 1, id: "entorno-hardware", titulo: "Entorno y hardware" },
  { num: 2, id: "instalacion-dependencias", titulo: "Instalación y dependencias" },
  { num: 3, id: "inventario-multidisco", titulo: "Inventario multidisco" },
  { num: 4, id: "motores", titulo: "Motores (detección)" },
  { num: 5, id: "modelos", titulo: "Pruebas de modelos" },
  { num: 6, id: "lora-workflows", titulo: "LoRA y workflows" },
  { num: 7, id: "asistente", titulo: "Asistente" },
  { num: 8, id: "imagen", titulo: "Imagen por arquitectura" },
  { num: 9, id: "secuencia", titulo: "Secuencia cinematográfica" },
  { num: 10, id: "video", titulo: "Vídeo" },
  { num: 11, id: "genjutsu", titulo: "GENJUTSU" },
  { num: 12, id: "motion", titulo: "Motion / Doodle" },
  { num: 13, id: "recursos-estabilidad", titulo: "Recursos y estabilidad" },
  { num: 14, id: "interfaz", titulo: "Interfaz (PC, tablet, teléfono)" },
  { num: 15, id: "seguridad-recuperacion", titulo: "Seguridad y recuperación" },
  { num: 16, id: "clasificacion-modelos", titulo: "Clasificación de modelos" },
  { num: 17, id: "informe-final", titulo: "Informe final" },
] as const;
export type FaseMeta = (typeof FASES_META)[number];
export const nombreFicheroFase = (f: { num: number; id: string }): string => `fase-${String(f.num).padStart(2, "0")}-${f.id}`;

// ---------- Tipos ----------
export type EstadoItem = "correcto" | "fallo" | "pendiente" | "bloqueado" | "omitido" | "no-aplicable";
export const ESTADOS_ITEM: readonly EstadoItem[] = ["correcto", "fallo", "pendiente", "bloqueado", "omitido", "no-aplicable"];
export interface ItemAud { id: string; titulo: string; estado: EstadoItem; motivo: string; evidencia?: string; medidas?: Record<string, number | string | boolean | null> }
export interface ResultadoCasoAud {
  items: ItemAud[];
  /** Motivo de parada segura (el orquestador detiene la ejecución tras registrar el caso). */
  critico?: string | null;
  /** Nº de fallos de memoria (OOM) observados en el caso. */
  oom?: number;
}
export interface DefCasoAud {
  id: string;
  titulo: string;
  /** Entrada específica de la huella (p. ej. versión de algo que el caso comprueba). */
  huella?: unknown;
  /** Entra la versión del repositorio en la huella (casos que prueban código). */
  usaRepo?: boolean;
  /** Se ejecuta siempre al reanudar (el propio caso es reanudable: p. ej. `modelos.mjs probar`). */
  siempre?: boolean;
  /** Tras el caso se liberan los motores (ComfyUI /free, Ollama keep_alive 0). */
  liberar?: boolean;
  ejecutar(): Promise<ResultadoCasoAud>;
}
export interface DefFaseAud { num: number; id: string; titulo: string; casos(): DefCasoAud[] | Promise<DefCasoAud[]> }

export interface RegistroAud {
  evento: "resultado";
  clave: string;
  fase: number;
  faseId: string;
  caso: string;
  titulo: string;
  huella: string;
  estado: EstadoItem;
  items: ItemAud[];
  inicio: string;
  fin: string;
  ms: number;
  evidenciaArchivo: string | null;
  critico: string | null;
  versionOrquestador: string;
}
type FilaIndice = { huella: string; estado: EstadoItem; fin: string };
type Indice = { version: 1; resultados: Record<string, FilaIndice> };

export const claveCaso = (fase: number, caso: string): string => `${String(fase).padStart(2, "0")}|${caso}`;

/** Estado agregado de un caso: fallo > bloqueado > pendiente > correcto > omitido/no-aplicable (todos iguales). Sin ítems: pendiente. */
export function estadoAgregado(items: readonly ItemAud[]): EstadoItem {
  if (!items.length) return "pendiente";
  for (const e of ["fallo", "bloqueado", "pendiente"] as const) if (items.some((i) => i.estado === e)) return e;
  if (items.some((i) => i.estado === "correcto")) return "correcto";
  return items.every((i) => i.estado === "no-aplicable") ? "no-aplicable" : "omitido";
}
export const esValidoParaSaltar = (e: EstadoItem): boolean => e === "correcto" || e === "omitido" || e === "no-aplicable";

export function huellaCasoAud(o: { fase: number; caso: DefCasoAud; cfg: unknown; huellaRepo: string }): string {
  return hashTexto(canonico({ v: VERSION_ORQUESTADOR, f: o.fase, c: o.caso.id, h: o.caso.huella ?? null, cfg: o.cfg, repo: o.caso.usaRepo ? o.huellaRepo : null }));
}

// ---------- Rutas ----------
export function rutasAud(salida: string) {
  return {
    estado: join(salida, "estado"), jsonl: join(salida, "estado", "casos.jsonl"), indice: join(salida, "estado", "indice.json"), plan: join(salida, "estado", "plan.json"),
    faseActual: join(salida, "estado", "fase-actual.json"), motoresVistos: join(salida, "estado", "motores-vistos.json"),
    progreso: join(salida, "progreso.json"), pausa: join(salida, "PAUSA"), cerrojo: join(salida, "auditoria.lock"), logs: join(salida, "logs"),
    errores: join(salida, "errores.jsonl"), evidencias: join(salida, "evidencias"), critico: join(salida, "critico.json"),
    informeJson: join(salida, "informe-final.json"), informeMd: join(salida, "informe-final.md"), resumen: join(salida, "RESUMEN.txt"),
  };
}

// ---------- Argumentos ----------
export interface ArgsAud {
  fases: number[];
  reanudar: boolean;
  salida: string;
  ubicaciones: string[];
  comfyUrl: string; ollamaUrl: string; lightx2vUrl: string;
  soloRapida: boolean; pausar: boolean; continuar: boolean; estado: boolean; ayuda: boolean;
  /** Interno: número de fase que ejecuta este proceso hijo. */
  hijo: number | null;
  huellaRepo: string;
  discoMinimoMb: number; tempMaxC: number; maxOom: number;
  /** true si el usuario eligió fases (-Fases/-Desde/-Hasta): afecta al texto del informe. */
  fasesElegidas: boolean;
  errores: string[];
}
export const URL_COMFY = "http://127.0.0.1:8188", URL_OLLAMA = "http://127.0.0.1:11434", URL_LIGHTX2V = "http://127.0.0.1:8000";
export const TEMP_MAX_GPU_C_POR_DEFECTO = 88;
export const DISCO_MINIMO_MB_POR_DEFECTO = 5120;
export const MAX_OOM_POR_DEFECTO = 3;

export function resolverFase(token: string): number | null {
  const t = token.trim().toLowerCase();
  if (!t) return null;
  if (/^\d+$/.test(t)) { const n = Number(t); return n >= 1 && n <= FASES_META.length ? n : null; }
  const exacta = FASES_META.find((f) => f.id === t);
  if (exacta) return exacta.num;
  const parecidas = FASES_META.filter((f) => f.id.startsWith(t) || f.id.split("-").includes(t));
  return parecidas.length === 1 ? parecidas[0].num : null;
}

export function parsearArgsAud(argv: readonly string[], o: { plataforma?: NodeJS.Platform } = {}): ArgsAud {
  const a: ArgsAud = {
    fases: FASES_META.map((f) => f.num), reanudar: true, salida: salidaPorDefecto(o.plataforma ?? process.platform), ubicaciones: [],
    comfyUrl: URL_COMFY, ollamaUrl: URL_OLLAMA, lightx2vUrl: URL_LIGHTX2V, soloRapida: false, pausar: false, continuar: false, estado: false, ayuda: false,
    hijo: null, huellaRepo: "sin-git", discoMinimoMb: DISCO_MINIMO_MB_POR_DEFECTO, tempMaxC: TEMP_MAX_GPU_C_POR_DEFECTO, maxOom: MAX_OOM_POR_DEFECTO, fasesElegidas: false, errores: [],
  };
  let lista: string | null = null, desde: string | null = null, hasta: string | null = null;
  const valor = (i: number, n: string): string | null => { const v = argv[i + 1]; if (v === undefined || (v.startsWith("--") && v.length > 2)) { a.errores.push(`Falta el valor de ${n}.`); return null; } return v; };
  const num = (i: number, n: string, min: number): number | null => { const v = valor(i, n); if (v === null) return null; const x = Number(v); if (!Number.isFinite(x) || x < min) { a.errores.push(`${n} debe ser un número ≥ ${min}.`); return null; } return x; };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    switch (k) {
      case "--fases": lista = valor(i, k); i++; break;
      case "--desde": desde = valor(i, k); i++; break;
      case "--hasta": hasta = valor(i, k); i++; break;
      case "--reanudar": a.reanudar = true; break;
      case "--desde-cero": a.reanudar = false; break;
      case "--salida": { const v = valor(i, k); i++; if (v) a.salida = v; break; }
      case "--ubicaciones": { const v = valor(i, k); i++; if (v) a.ubicaciones.push(...v.split(/[;,]/).map((s) => s.trim()).filter(Boolean)); break; }
      case "--comfy-url": { const v = valor(i, k); i++; if (v) a.comfyUrl = v; break; }
      case "--ollama-url": { const v = valor(i, k); i++; if (v) a.ollamaUrl = v; break; }
      case "--lightx2v-url": { const v = valor(i, k); i++; if (v) a.lightx2vUrl = v; break; }
      case "--solo-rapida": a.soloRapida = true; break;
      case "--pausar": a.pausar = true; break;
      case "--continuar": a.continuar = true; break;
      case "--estado": a.estado = true; break;
      case "--ayuda": a.ayuda = true; break;
      case "--hijo": { const n = num(i, k, 1); i++; if (n !== null) a.hijo = n; break; }
      case "--huella-repo": { const v = valor(i, k); i++; if (v) a.huellaRepo = v; break; }
      case "--disco-minimo-mb": { const n = num(i, k, 0); i++; if (n !== null) a.discoMinimoMb = n; break; }
      case "--temp-max-c": { const n = num(i, k, 30); i++; if (n !== null) a.tempMaxC = n; break; }
      case "--max-oom": { const n = num(i, k, 1); i++; if (n !== null) a.maxOom = n; break; }
      default: a.errores.push(`Argumento desconocido: ${k}`);
    }
  }
  if (lista !== null) {
    const nums = new Set<number>();
    for (const t of lista.split(",")) { const n = resolverFase(t); if (n === null) a.errores.push(`Fase no válida: «${t.trim()}». Usa 1-${FASES_META.length} o su nombre (${FASES_META.map((f) => f.id).join(", ")}).`); else nums.add(n); }
    if (nums.size) { a.fases = [...nums].sort((x, y) => x - y); a.fasesElegidas = true; }
  } else if (desde !== null || hasta !== null) {
    const d = desde === null ? 1 : resolverFase(desde), h = hasta === null ? FASES_META.length : resolverFase(hasta);
    if (d === null) a.errores.push(`-Desde no válido: «${desde}».`);
    if (h === null) a.errores.push(`-Hasta no válido: «${hasta}».`);
    if (d !== null && h !== null) { if (d > h) a.errores.push("-Desde no puede ser mayor que -Hasta."); else { a.fases = FASES_META.filter((f) => f.num >= d && f.num <= h).map((f) => f.num); a.fasesElegidas = true; } }
  }
  return a;
}

/** Sufijo con las opciones no predeterminadas para reproducir la misma configuración al repetir (comando en PowerShell). */
export function sufijoComando(a: Pick<ArgsAud, "salida" | "ubicaciones" | "comfyUrl" | "ollamaUrl" | "lightx2vUrl" | "soloRapida">): string {
  const p = [`-Salida "${a.salida}"`];
  if (a.ubicaciones.length) p.push(`-Ubicaciones "${a.ubicaciones.join(",")}"`);
  if (a.comfyUrl !== URL_COMFY) p.push(`-ComfyUrl ${a.comfyUrl}`);
  if (a.ollamaUrl !== URL_OLLAMA) p.push(`-OllamaUrl ${a.ollamaUrl}`);
  if (a.lightx2vUrl !== URL_LIGHTX2V) p.push(`-Lightx2vUrl ${a.lightx2vUrl}`);
  if (a.soloRapida) p.push("-SoloRapida");
  return p.join(" ");
}

// ---------- Estado persistente ----------
export async function cargarIndiceAud(salida: string): Promise<Indice> {
  const r = rutasAud(salida);
  const ind = await leerJson<Indice | null>(r.indice, null);
  if (ind?.version === 1 && ind.resultados) return ind;
  const rec: Indice = { version: 1, resultados: {} }; // índice ausente o corrupto: se reconstruye del JSONL
  for (const [k, v] of await cargarRegistrosAud(salida)) rec.resultados[k] = { huella: v.huella, estado: v.estado, fin: v.fin };
  return rec;
}
/** Último resultado por clave (tolera una última línea cortada si el proceso murió escribiendo). */
export async function cargarRegistrosAud(salida: string): Promise<Map<string, RegistroAud>> {
  const m = new Map<string, RegistroAud>();
  for (const l of await leerJsonl<{ evento?: string }>(rutasAud(salida).jsonl)) if (l.evento === "resultado") m.set((l as RegistroAud).clave, l as RegistroAud);
  return m;
}
export async function leerPlan(salida: string): Promise<Record<string, { id: string; titulo: string }[]>> { return leerJson(rutasAud(salida).plan, {}); }

/** DESDE CERO: aparta el estado anterior (no se borra nada) para rehacer todo. */
export async function apartarEstado(salida: string, sello: string): Promise<string | null> {
  const r = rutasAud(salida);
  if (!(await stat(r.estado).then(() => true, () => false))) return null;
  const destino = join(salida, `estado-previo-${sello.replace(/[:.]/g, "-")}`);
  await rename(r.estado, destino);
  return destino;
}

// ---------- Cerrojo (una sola ejecución) ----------
export type VivoFn = (pid: number) => boolean;
export const procesoVivo: VivoFn = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; } };
export async function adquirirCerrojo(salida: string, o: { pid: number; vivo?: VivoFn; ahora?: () => Date }): Promise<{ ok: true; huerfano: number | null } | { ok: false; pid: number; desde: string }> {
  const ruta = rutasAud(salida).cerrojo, vivo = o.vivo ?? procesoVivo, ahora = o.ahora ?? (() => new Date());
  const guardia = `${ruta}.reemplazo`;
  await mkdir(salida, { recursive: true });
  const contenido = JSON.stringify({ pid: o.pid, desde: ahora().toISOString() });
  for (let intento = 0; intento < 40; intento++) {
    try { await writeFile(ruta, contenido, { flag: "wx" }); return { ok: true, huerfano: null }; }
    catch (e) { if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e; }
    const previo = await leerJson<{ pid?: number; desde?: string } | null>(ruta, null);
    if (previo?.pid && previo.pid !== o.pid && vivo(previo.pid)) return { ok: false, pid: previo.pid, desde: previo.desde ?? "?" };
    if (!previo?.pid && intento < 5) { await new Promise((ok) => setTimeout(ok, 20)); continue; } // vacío/ilegible: quizá otro lo está escribiendo ahora mismo
    // Cerrojo huérfano (proceso muerto). Reemplazo ATÓMICO y exclusivo: solo quien crea la guardia (`wx`) puede reemplazar; reescribe el
    // cerrojo con temporal + rename (nunca queda a medias) tras volver a comprobar que sigue huérfano. Dos supervisores simultáneos: uno
    // gana y el otro, al re-leer, ve a un propietario vivo y devuelve ok:false.
    try { await writeFile(guardia, JSON.stringify({ pid: o.pid }), { flag: "wx" }); }
    catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      const g = await leerJson<{ pid?: number } | null>(guardia, null); // guardia abandonada por un supervisor muerto a mitad de reemplazo
      if (g?.pid && g.pid !== o.pid && !vivo(g.pid)) { const retirada = `${guardia}.${o.pid}.${Date.now()}`; await rename(guardia, retirada).then(() => rm(retirada, { force: true }), () => undefined); }
      else await new Promise((ok) => setTimeout(ok, 25));
      continue;
    }
    try {
      const actual = await leerJson<{ pid?: number; desde?: string } | null>(ruta, null);
      if (actual?.pid && actual.pid !== o.pid && vivo(actual.pid)) return { ok: false, pid: actual.pid, desde: actual.desde ?? "?" };
      const tmp = `${ruta}.${o.pid}.${Date.now()}.tmp`;
      await writeFile(tmp, contenido, { flag: "wx" }); await rename(tmp, ruta);
      return { ok: true, huerfano: actual?.pid ?? previo?.pid ?? null };
    } finally { await rm(guardia, { force: true }); }
  }
  throw new Error("No se pudo adquirir el cerrojo de la auditoría (reemplazo concurrente que no termina).");
}
export async function liberarCerrojo(salida: string, pid: number): Promise<void> {
  const ruta = rutasAud(salida).cerrojo;
  const c = await leerJson<{ pid?: number } | null>(ruta, null);
  if (c?.pid === pid) await rm(ruta, { force: true });
}

// ---------- Pausa ----------
export const pausaActiva = (salida: string): Promise<boolean> => stat(rutasAud(salida).pausa).then(() => true, () => false);
export async function crearPausa(salida: string, ahora: Date = new Date()): Promise<void> { await mkdir(salida, { recursive: true }); await writeFile(rutasAud(salida).pausa, `Pausa pedida ${ahora.toISOString()}. Borra este archivo (o usa -Continuar) para seguir.\n`); }
export async function quitarPausa(salida: string): Promise<boolean> { const hay = await pausaActiva(salida); await rm(rutasAud(salida).pausa, { force: true }); return hay; }

// ---------- Ejecución de una fase (proceso hijo) ----------
export interface DepsFase {
  salida: string;
  reanudar: boolean;
  /** Configuración que afecta a los resultados (URLs, ubicaciones, modo): entra en la huella de cada caso. */
  huellaCfg: unknown;
  huellaRepo: string;
  ahora(): Date;
  esperar(ms: number): Promise<void>;
  sensores(): Promise<{ discoLibreMb: number | null; tempC: number | null }>;
  umbrales: { discoMinimoMb: number; tempMaxC: number; maxOom: number };
  /** Libera los motores (ComfyUI /free, Ollama keep_alive 0). Nunca debe lanzar. */
  liberar(): Promise<void>;
  /** Devuelve el motivo si un motor que estaba vivo dejó de responder sin recuperarse; null si todo bien. */
  motorPerdido?(): Promise<string | null>;
  log(m: string): void;
  intervaloPausaMs?: number;
}
export interface ResumenFase { fase: number; ejecutados: number; reutilizados: number; fallos: number; pendientes: number; critico: { caso: string; motivo: string } | null; estado: "terminada" | "parada-critica" }

async function actualizarFaseActual(salida: string, datos: Record<string, unknown>): Promise<void> { await escribirJsonAtomico(rutasAud(salida).faseActual, { ...datos, actualizado: new Date().toISOString(), pid: process.pid }); }

export async function ejecutarFaseHijo(fase: DefFaseAud, d: DepsFase): Promise<ResumenFase> {
  const R = rutasAud(d.salida);
  await mkdir(R.estado, { recursive: true });
  const casos = await fase.casos();
  const plan = await leerPlan(d.salida);
  plan[String(fase.num)] = casos.map((c) => ({ id: c.id, titulo: c.titulo }));
  await escribirJsonAtomico(R.plan, plan);
  const idx = d.reanudar ? await cargarIndiceAud(d.salida) : ({ version: 1, resultados: {} } as Indice);
  const resumen: ResumenFase = { fase: fase.num, ejecutados: 0, reutilizados: 0, fallos: 0, pendientes: 0, critico: null, estado: "terminada" };
  let oomSeguidos = 0, pausaAvisada = false;
  const total = casos.length;
  const etiqueta = `[fase ${fase.num}/${FASES_META.length}] ${fase.id}`;

  const parar = async (caso: string, motivo: string): Promise<void> => {
    resumen.critico = { caso, motivo }; resumen.estado = "parada-critica";
    await escribirJsonAtomico(R.critico, { fase: fase.num, faseId: fase.id, caso, motivo, cuando: d.ahora().toISOString() });
    await anadirJsonl(R.errores, { cuando: d.ahora().toISOString(), fase: fase.num, caso, item: "parada-critica", estado: "fallo", motivo });
    d.log(`${etiqueta} · PARADA SEGURA en «${caso}»: ${motivo}`);
  };

  for (let i = 0; i < casos.length; i++) {
    const caso = casos[i];
    // 1) Pausa pedida: se espera entre casos (nunca a mitad de uno).
    while (await pausaActiva(d.salida)) {
      if (!pausaAvisada) { d.log(`${etiqueta} · EN PAUSA (archivo ${R.pausa}). Bórralo o usa -Continuar para seguir.`); pausaAvisada = true; }
      await actualizarFaseActual(d.salida, { fase: fase.num, faseId: fase.id, estado: "pausado", casoActual: caso.id, indice: i, total });
      await d.esperar(d.intervaloPausaMs ?? 1000);
    }
    if (pausaAvisada) { d.log(`${etiqueta} · pausa terminada, se continúa.`); pausaAvisada = false; }
    // 2) Críticos antes del caso: disco y temperatura de la GPU.
    const s = await d.sensores().catch(() => ({ discoLibreMb: null, tempC: null }));
    if (s.discoLibreMb !== null && s.discoLibreMb < d.umbrales.discoMinimoMb) { await parar(caso.id, `Espacio libre en disco ${s.discoLibreMb} MB < umbral ${d.umbrales.discoMinimoMb} MB.`); break; }
    if (s.tempC !== null && s.tempC >= d.umbrales.tempMaxC) { await parar(caso.id, `GPU a ${s.tempC} °C ≥ umbral ${d.umbrales.tempMaxC} °C (umbral de bloqueo del panel de recursos).`); break; }

    const clave = claveCaso(fase.num, caso.id);
    const huella = huellaCasoAud({ fase: fase.num, caso, cfg: d.huellaCfg, huellaRepo: d.huellaRepo });
    const previo = idx.resultados[clave];
    if (!caso.siempre && previo && previo.huella === huella && esValidoParaSaltar(previo.estado)) {
      resumen.reutilizados++;
      d.log(`${etiqueta} · caso ${i + 1}/${total} ${caso.id} · REUTILIZADO (${previo.estado}, misma huella)`);
      continue;
    }
    await actualizarFaseActual(d.salida, { fase: fase.num, faseId: fase.id, estado: "ejecutando", casoActual: caso.id, tituloCaso: caso.titulo, indice: i, total });
    const inicio = d.ahora();
    await anadirJsonl(R.jsonl, { evento: "inicio", clave, huella, inicio: inicio.toISOString(), pid: process.pid });
    d.log(`${etiqueta} · caso ${i + 1}/${total} ${caso.id} · ${caso.titulo} …`);
    let r: ResultadoCasoAud;
    try { r = await caso.ejecutar(); }
    catch (e) { r = { items: [{ id: `${caso.id}.excepcion`, titulo: caso.titulo, estado: "fallo", motivo: `El caso lanzó una excepción: ${e instanceof Error ? e.message : String(e)}` }] }; }
    if (caso.liberar) await d.liberar().catch(() => undefined);

    const fin = d.ahora();
    const estado = estadoAgregado(r.items);
    // Evidencia por caso (texto recortado, sin rutas privadas).
    let evidenciaArchivo: string | null = null;
    const conEv = r.items.filter((x) => x.evidencia);
    if (conEv.length) {
      const dirEv = join(R.evidencias, `fase-${String(fase.num).padStart(2, "0")}`);
      await mkdir(dirEv, { recursive: true });
      evidenciaArchivo = join("evidencias", `fase-${String(fase.num).padStart(2, "0")}`, `${caso.id.replace(/[^\w.-]/g, "_")}.txt`);
      await writeFile(join(d.salida, evidenciaArchivo), conEv.map((x) => `### ${x.id} (${x.estado})\n${x.evidencia}\n`).join("\n"));
    }
    const reg: RegistroAud = { evento: "resultado", clave, fase: fase.num, faseId: fase.id, caso: caso.id, titulo: caso.titulo, huella, estado, items: r.items.map((x) => ({ ...x, ...(x.evidencia ? { evidencia: recortarEvidencia(x.evidencia, { maxCaracteres: 1500, maxLineas: 20 }) } : {}) })), inicio: inicio.toISOString(), fin: fin.toISOString(), ms: fin.getTime() - inicio.getTime(), evidenciaArchivo, critico: r.critico ?? null, versionOrquestador: VERSION_ORQUESTADOR };
    await anadirJsonl(R.jsonl, reg);
    idx.resultados[clave] = { huella, estado, fin: reg.fin };
    await escribirJsonAtomico(R.indice, idx);
    resumen.ejecutados++;
    if (estado === "fallo") resumen.fallos++; else if (estado === "pendiente" || estado === "bloqueado") resumen.pendientes++;
    for (const it of r.items) if (it.estado === "fallo" || it.estado === "bloqueado") await anadirJsonl(R.errores, { cuando: fin.toISOString(), fase: fase.num, caso: caso.id, item: it.id, estado: it.estado, motivo: it.motivo, evidencia: it.evidencia ? recortarEvidencia(it.evidencia, { maxCaracteres: 500, maxLineas: 8 }) : null, evidenciaArchivo });
    d.log(`${etiqueta} · caso ${i + 1}/${total} ${caso.id} · ${estado.toUpperCase()}${estado === "correcto" ? "" : ` — ${r.items.find((x) => x.estado === estado)?.motivo ?? ""}`.slice(0, 200)}`);

    // 3) Críticos tras el caso: motivo del propio caso, OOM repetido, motor caído sin recuperación.
    if (r.critico) { await parar(caso.id, r.critico); break; }
    oomSeguidos = (r.oom ?? 0) > 0 ? oomSeguidos + 1 : 0;
    if (oomSeguidos >= d.umbrales.maxOom) { await parar(caso.id, `Falta de memoria (OOM) en ${oomSeguidos} casos seguidos (umbral ${d.umbrales.maxOom}).`); break; }
    const perdido = await d.motorPerdido?.().catch(() => null);
    if (perdido) { await parar(caso.id, perdido); break; }
  }
  await actualizarFaseActual(d.salida, { fase: fase.num, faseId: fase.id, estado: resumen.estado, casoActual: null, total, resumen });
  return resumen;
}

// ---------- Supervisor ----------
export interface HijoLanzado { pid: number | null; terminado: Promise<{ codigo: number | null; senal: string | null }> }
export interface DepsSupervisor {
  args: ArgsAud;
  lanzarHijo(fase: FaseMeta): HijoLanzado;
  ahora(): Date;
  esperar(ms: number): Promise<void>;
  log(m: string): void;
  pid: number;
  vivo?: VivoFn;
  /** Informe de la fase 17 (y de cierre): lo construye el cableado con las definiciones reales. */
  intervaloProgresoMs?: number;
  /** true tras SIGINT/SIGTERM: no se lanzan más fases. */
  abortado?: () => boolean;
}
export type ProgresoGlobal = {
  version: 1; actualizado: string; estado: "ejecutando" | "pausado" | "terminado" | "parada-critica" | "interrumpido" | "sin-ejecucion";
  pid: number | null; pidHijo: number | null; inicio: string | null; fasesPedidas: number[]; faseActual: Record<string, unknown> | null;
  porcentaje: number;
  fases: { num: number; id: string; titulo: string; estado: "no-pedida" | "pendiente" | "en-curso" | "terminada" | "interrumpida" | "parada-critica"; casosTotal: number | null; casosHechos: number; correcto: number; fallo: number; pendiente: number; bloqueado: number; otros: number }[];
  critico: unknown | null;
};

export async function componerProgreso(salida: string, o: { fasesPedidas: number[]; estado: ProgresoGlobal["estado"]; pid: number | null; pidHijo: number | null; inicio: string | null; estadosFase?: Record<number, "interrumpida" | "parada-critica" | "terminada">; faseEnCurso?: number | null; ahora?: Date }): Promise<ProgresoGlobal> {
  const R = rutasAud(salida);
  const plan = await leerPlan(salida), regs = await cargarRegistrosAud(salida);
  const actual = await leerJson<Record<string, unknown> | null>(R.faseActual, null);
  const critico = await leerJson<unknown | null>(R.critico, null);
  let hechos = 0, totales = 0;
  const fases = FASES_META.map((f) => {
    const pedida = o.fasesPedidas.includes(f.num);
    const delPlan = plan[String(f.num)] ?? null;
    const mios = [...regs.values()].filter((r) => r.fase === f.num);
    const cuenta = (e: EstadoItem) => mios.filter((r) => r.estado === e).length;
    const total = delPlan ? delPlan.length : null;
    const h = mios.filter((r) => esValidoParaSaltar(r.estado) || r.estado === "fallo" || r.estado === "pendiente" || r.estado === "bloqueado").length;
    if (pedida) { hechos += h; totales += total ?? 1; }
    let estado: ProgresoGlobal["fases"][number]["estado"] = !pedida ? "no-pedida" : "pendiente";
    if (pedida) {
      if (o.estadosFase?.[f.num]) estado = o.estadosFase[f.num];
      else if (o.faseEnCurso === f.num) estado = "en-curso";
      else if (total !== null && h >= total && total > 0) estado = "terminada";
    }
    return { num: f.num, id: f.id, titulo: f.titulo, estado, casosTotal: total, casosHechos: Math.min(h, total ?? h), correcto: cuenta("correcto"), fallo: cuenta("fallo"), pendiente: cuenta("pendiente"), bloqueado: cuenta("bloqueado"), otros: cuenta("omitido") + cuenta("no-aplicable") };
  });
  return { version: 1, actualizado: (o.ahora ?? new Date()).toISOString(), estado: o.estado, pid: o.pid, pidHijo: o.pidHijo, inicio: o.inicio, fasesPedidas: o.fasesPedidas, faseActual: actual, porcentaje: totales ? Math.round((Math.min(hechos, totales) / totales) * 100) : 0, fases, critico };
}

export interface ResultadoSupervision { codigo: number; estado: ProgresoGlobal["estado"]; fasesInterrumpidas: number[]; paradaCritica: boolean }

export async function supervisar(d: DepsSupervisor): Promise<ResultadoSupervision> {
  const { args } = d;
  const R = rutasAud(args.salida);
  await mkdir(args.salida, { recursive: true });
  await mkdir(R.logs, { recursive: true });
  const bloqueo = await adquirirCerrojo(args.salida, { pid: d.pid, ...(d.vivo ? { vivo: d.vivo } : {}), ahora: d.ahora });
  if (!bloqueo.ok) { d.log(`Ya hay una auditoría en curso (PID ${bloqueo.pid}, desde ${bloqueo.desde}). No se inicia otra. Consulta el avance con -Estado.`); return { codigo: 4, estado: "ejecutando", fasesInterrumpidas: [], paradaCritica: false }; }
  if (bloqueo.huerfano) d.log(`Cerrojo huérfano del PID ${bloqueo.huerfano} (ya no existe): se reemplaza.`);
  const inicio = d.ahora().toISOString();
  const estadosFase: Record<number, "interrumpida" | "parada-critica" | "terminada"> = {};
  let pidHijo: number | null = null, faseEnCurso: number | null = null, estadoGlobal: ProgresoGlobal["estado"] = "ejecutando", parado = false;
  const interrumpidas: number[] = [];
  const escribirProgreso = async (): Promise<void> => {
    const pausado = await pausaActiva(args.salida);
    const p = await componerProgreso(args.salida, { fasesPedidas: args.fases, estado: pausado && estadoGlobal === "ejecutando" ? "pausado" : estadoGlobal, pid: d.pid, pidHijo, inicio, estadosFase, faseEnCurso, ahora: d.ahora() });
    await escribirJsonAtomico(R.progreso, p);
  };
  let latido: ReturnType<typeof setInterval> | null = null;
  try {
    if (!args.reanudar) { const prev = await apartarEstado(args.salida, d.ahora().toISOString()); if (prev) d.log(`DESDE CERO: el estado anterior se conserva en ${prev}.`); }
    await rm(R.critico, { force: true });
    await rm(R.motoresVistos, { force: true }); // «motor caído» solo cuenta si respondía en ESTA ejecución
    if (await pausaActiva(args.salida)) d.log(`Hay un archivo PAUSA (${R.pausa}): la ejecución esperará hasta que lo borres (o uses -Continuar).`);
    await escribirProgreso();
    latido = setInterval(() => { escribirProgreso().catch(() => undefined); }, d.intervaloProgresoMs ?? 1000);
    for (const num of args.fases) {
      if (d.abortado?.()) { estadoGlobal = "interrumpido"; interrumpidas.push(num); break; }
      const meta = FASES_META.find((f) => f.num === num)!;
      faseEnCurso = num;
      d.log(`\n=== Fase ${num}/${FASES_META.length}: ${meta.titulo} ===`);
      const h = d.lanzarHijo(meta);
      pidHijo = h.pid;
      await escribirProgreso();
      const fin = await h.terminado;
      pidHijo = null; faseEnCurso = null;
      if (fin.codigo === 3) { estadosFase[num] = "parada-critica"; parado = true; estadoGlobal = "parada-critica"; d.log(`Fase ${num}: PARADA SEGURA (ver critico.json). Se detiene toda la auditoría.`); break; }
      if (fin.codigo === 0 || fin.codigo === 1) { estadosFase[num] = "terminada"; continue; }
      // El hijo murió (señal, caída) o devolvió un código inesperado: fallo NO crítico de la fase; se sigue con las demás.
      estadosFase[num] = "interrumpida"; interrumpidas.push(num);
      await anadirJsonl(R.errores, { cuando: d.ahora().toISOString(), fase: num, caso: "(proceso de la fase)", item: "hijo-interrumpido", estado: "fallo", motivo: `El proceso de la fase terminó de forma anormal (código ${fin.codigo ?? "ninguno"}, señal ${fin.senal ?? "ninguna"}). Al reanudar se rehace el caso interrumpido; los válidos no se repiten.` });
      d.log(`Fase ${num}: el proceso terminó de forma anormal (código ${fin.codigo ?? "-"}, señal ${fin.senal ?? "-"}). Se continúa con la siguiente; repite con -Fases ${num}.`);
    }
    if (!parado && estadoGlobal === "ejecutando") estadoGlobal = interrumpidas.length ? "interrumpido" : "terminado";
  } finally {
    if (latido) clearInterval(latido);
    faseEnCurso = null; pidHijo = null;
    await escribirProgreso().catch(() => undefined);
    await liberarCerrojo(args.salida, d.pid).catch(() => undefined);
  }
  return { codigo: parado ? 3 : 0, estado: estadoGlobal, fasesInterrumpidas: interrumpidas, paradaCritica: parado };
}

// ---------- Informe ----------
export type VeredictoAud = "plataforma-verificada" | "con-fallos" | "incompleta" | "parada-critica";
export interface InformeAud {
  version: 1; generado: string; veredicto: VeredictoAud; fasesPedidas: number[];
  conteo: Record<EstadoItem, number>;
  fases: { num: number; id: string; titulo: string; pedida: boolean; casos: { caso: string; titulo: string; estado: EstadoItem; ms: number; evidenciaArchivo: string | null; items: ItemAud[] }[]; sinEjecutar: string[]; logArchivo: string }[];
  fallos: { fase: number; faseId: string; caso: string; motivo: string; logArchivo: string; evidenciaArchivo: string | null }[];
  pendientes: { fase: number; faseId: string; caso: string; estado: EstadoItem; motivo: string }[];
  critico: { fase: number; caso: string; motivo: string } | null;
  repetir: string | null;
  comandoCompleto: string;
}

export function construirInformeAud(o: { registros: Map<string, RegistroAud>; plan: Record<string, { id: string; titulo: string }[]>; fasesPedidas: number[]; critico: { fase: number; caso: string; motivo: string } | null; sufijo: string; ahora: Date }): InformeAud {
  const conteo: Record<EstadoItem, number> = { correcto: 0, fallo: 0, pendiente: 0, bloqueado: 0, omitido: 0, "no-aplicable": 0 };
  const fases: InformeAud["fases"] = [], fallos: InformeAud["fallos"] = [], pendientes: InformeAud["pendientes"] = [];
  for (const f of FASES_META) {
    const pedida = o.fasesPedidas.includes(f.num);
    const mios = [...o.registros.values()].filter((r) => r.fase === f.num).sort((a, b) => a.inicio.localeCompare(b.inicio));
    const plan = o.plan[String(f.num)] ?? [];
    const hechos = new Set(mios.map((r) => r.caso));
    const logArchivo = join("logs", `${nombreFicheroFase(f)}.log`);
    if (pedida) for (const r of mios) {
      conteo[r.estado]++;
      if (r.estado === "fallo") fallos.push({ fase: f.num, faseId: f.id, caso: r.caso, motivo: r.items.find((i) => i.estado === "fallo")?.motivo ?? "Fallo sin detalle.", logArchivo, evidenciaArchivo: r.evidenciaArchivo });
      else if (r.estado === "pendiente" || r.estado === "bloqueado") pendientes.push({ fase: f.num, faseId: f.id, caso: r.caso, estado: r.estado, motivo: r.items.find((i) => i.estado === r.estado)?.motivo ?? "" });
    }
    fases.push({ num: f.num, id: f.id, titulo: f.titulo, pedida, casos: mios.map((r) => ({ caso: r.caso, titulo: r.titulo, estado: r.estado, ms: r.ms, evidenciaArchivo: r.evidenciaArchivo, items: r.items })), sinEjecutar: pedida ? plan.filter((c) => !hechos.has(c.id)).map((c) => c.id) : [], logArchivo });
  }
  const pedidasSinFase17 = o.fasesPedidas.filter((n) => n !== 17);
  const todasLas16 = FASES_META.filter((f) => f.num !== 17).every((f) => o.fasesPedidas.includes(f.num));
  const incompletoPorEjecucion = fases.some((f) => f.pedida && f.num !== 17 && (f.sinEjecutar.length > 0 || (f.casos.length === 0 && !(o.plan[String(f.num)]?.length === 0))));
  let veredicto: VeredictoAud;
  if (o.critico) veredicto = "parada-critica";
  else if (conteo.fallo > 0) veredicto = "con-fallos";
  else if (!todasLas16 || conteo.pendiente > 0 || conteo.bloqueado > 0 || incompletoPorEjecucion || pedidasSinFase17.length === 0) veredicto = "incompleta";
  else veredicto = "plataforma-verificada";
  const afectadas = [...new Set([...fallos.map((x) => x.fase), ...pendientes.map((x) => x.fase), ...fases.filter((f) => f.pedida && f.num !== 17 && f.sinEjecutar.length).map((f) => f.num)])].sort((a, b) => a - b);
  const comandoCompleto = `scripts\\auditoria\\Auditar-Nexusjutsu.ps1 ${o.sufijo}`;
  return { version: 1, generado: o.ahora.toISOString(), veredicto, fasesPedidas: o.fasesPedidas, conteo, fases, fallos, pendientes, critico: o.critico, repetir: afectadas.length ? `scripts\\auditoria\\Auditar-Nexusjutsu.ps1 -Fases ${afectadas.join(",")} ${o.sufijo}` : null, comandoCompleto };
}

const TXT_VEREDICTO: Record<VeredictoAud, string> = { "plataforma-verificada": "PLATAFORMA VERIFICADA", "con-fallos": "CON FALLOS", incompleta: "INCOMPLETA (sin fallos, pero hay casos sin ejecutar, pendientes o bloqueados)", "parada-critica": "PARADA CRÍTICA" };
const ICONO: Record<EstadoItem, string> = { correcto: "OK", fallo: "FALLO", pendiente: "PENDIENTE", bloqueado: "BLOQUEADO", omitido: "OMITIDO", "no-aplicable": "NO APLICABLE" };
const cortar = (t: string, n: number): string => { const x = t.replace(/\s+/g, " ").trim(); return x.length > n ? `${x.slice(0, n - 1)}…` : x; };

/** Resumen corto (≤ ~40 líneas, una pantalla): qué falló, dónde mirar, comando para repetir SOLO lo afectado. */
export function resumenCorto(i: InformeAud): string {
  const L: string[] = [];
  L.push(`NEXUSJUTSU · AUDITORÍA LOCAL · ${i.generado}`);
  L.push(`VEREDICTO: ${TXT_VEREDICTO[i.veredicto]}`);
  L.push(`Casos: ${i.conteo.correcto} correctos · ${i.conteo.fallo} fallos · ${i.conteo.pendiente} pendientes · ${i.conteo.bloqueado} bloqueados · ${i.conteo.omitido + i.conteo["no-aplicable"]} omitidos/no aplicables. Fases pedidas: ${i.fasesPedidas.join(",")}.`);
  if (i.critico) L.push("", `PARADA SEGURA en fase ${i.critico.fase} (${i.critico.caso}): ${cortar(i.critico.motivo, 160)}`, "  Corrige la causa (espacio, temperatura, memoria, motor) y relanza: se reanuda donde quedó.");
  if (i.fallos.length) {
    L.push("", `QUÉ FALLÓ (${Math.min(i.fallos.length, 8)} de ${i.fallos.length}):`);
    for (const f of i.fallos.slice(0, 8)) L.push(` - fase ${f.fase} ${f.faseId} / ${f.caso}: ${cortar(f.motivo, 140)}`, `     mirar: ${f.evidenciaArchivo ?? f.logArchivo}  ·  log: ${f.logArchivo}`);
  }
  if (i.pendientes.length) {
    L.push("", `PENDIENTE / BLOQUEADO (${Math.min(i.pendientes.length, 8)} de ${i.pendientes.length}):`);
    for (const p of i.pendientes.slice(0, 8)) L.push(` - fase ${p.fase} / ${p.caso} [${p.estado}]: ${cortar(p.motivo, 130)}`);
  }
  if (i.repetir) L.push("", "REPETIR SOLO LO AFECTADO (reanuda: los casos válidos no se repiten):", `  ${i.repetir}`);
  else if (i.veredicto === "plataforma-verificada") L.push("", "Nada que repetir. Criterio de «plataforma verificada» cumplido (las 16 fases, sin fallos, pendientes ni bloqueados).");
  L.push("", "Detalle: informe-final.md · errores.jsonl · logs\\ · evidencias\\ · progreso.json");
  return `${L.join("\n")}\n`;
}

export function informeMarkdownAud(i: InformeAud): string {
  const L: string[] = [`# Informe de la auditoría local de Nexusjutsu`, "", `> Generado: ${i.generado} · Veredicto: **${TXT_VEREDICTO[i.veredicto]}** · Orquestador ${VERSION_ORQUESTADOR}`, ""];
  L.push(`Casos: correcto ${i.conteo.correcto} · fallo ${i.conteo.fallo} · pendiente ${i.conteo.pendiente} · bloqueado ${i.conteo.bloqueado} · omitido ${i.conteo.omitido} · no aplicable ${i.conteo["no-aplicable"]}.`, "");
  if (i.critico) L.push(`**Parada segura** en la fase ${i.critico.fase} (${i.critico.caso}): ${i.critico.motivo}`, "");
  if (i.repetir) L.push("Repetir solo lo afectado:", "", "```powershell", i.repetir, "```", "");
  L.push("## Fases", "", "| Fase | Estado | Casos |", "| --- | --- | --- |");
  for (const f of i.fases) {
    const c = f.casos;
    L.push(`| ${f.num} ${f.id} | ${!f.pedida ? "no pedida" : c.some((x) => x.estado === "fallo") ? "FALLO" : f.sinEjecutar.length || c.length === 0 ? "incompleta" : c.some((x) => x.estado === "pendiente" || x.estado === "bloqueado") ? "con pendientes" : "correcta"} | ${c.map((x) => `${x.caso}: ${ICONO[x.estado]}`).join(", ") || "—"}${f.sinEjecutar.length ? ` · sin ejecutar: ${f.sinEjecutar.join(", ")}` : ""} |`);
  }
  for (const f of i.fases.filter((x) => x.pedida && x.casos.length)) {
    L.push("", `## Fase ${f.num} · ${f.titulo}`, "", `Log: \`${f.logArchivo}\``);
    for (const c of f.casos) {
      L.push("", `### ${c.caso} — ${ICONO[c.estado]} (${Math.round(c.ms / 1000)} s)`, "");
      for (const it of c.items) L.push(`- **${ICONO[it.estado]}** ${it.titulo}: ${it.motivo.replace(/\n/g, " ")}`);
      if (c.evidenciaArchivo) L.push("", `Evidencia: \`${c.evidenciaArchivo}\``);
    }
  }
  L.push("");
  return L.join("\n");
}

/** Lee el estado en disco y escribe informe-final.json/.md y RESUMEN.txt. Lo usan la fase 17 y el cierre del supervisor. */
export async function escribirInformeAud(o: { salida: string; fasesPedidas: number[]; sufijo: string; ahora?: Date }): Promise<InformeAud> {
  const R = rutasAud(o.salida);
  const critico = await leerJson<{ fase: number; caso: string; motivo: string } | null>(R.critico, null);
  const inf = construirInformeAud({ registros: await cargarRegistrosAud(o.salida), plan: await leerPlan(o.salida), fasesPedidas: o.fasesPedidas, critico, sufijo: o.sufijo, ahora: o.ahora ?? new Date() });
  await escribirJsonAtomico(R.informeJson, inf);
  await writeFile(R.informeMd, informeMarkdownAud(inf));
  await writeFile(R.resumen, resumenCorto(inf));
  return inf;
}

/** Texto de `-Estado`: avance real sin ejecutar nada. */
export async function textoEstado(salida: string, o: { vivo?: VivoFn; fasesPedidas?: number[] } = {}): Promise<string> {
  const R = rutasAud(salida);
  const bloqueo = await leerJson<{ pid?: number; desde?: string } | null>(R.cerrojo, null);
  const vivo = bloqueo?.pid ? (o.vivo ?? procesoVivo)(bloqueo.pid) : false;
  const guardado = await leerJson<ProgresoGlobal | null>(R.progreso, null);
  const p = await componerProgreso(salida, { fasesPedidas: o.fasesPedidas ?? guardado?.fasesPedidas ?? FASES_META.map((f) => f.num), estado: vivo ? (await pausaActiva(salida) ? "pausado" : "ejecutando") : guardado ? (guardado.estado === "ejecutando" || guardado.estado === "pausado" ? "interrumpido" : guardado.estado) : "sin-ejecucion", pid: vivo ? bloqueo?.pid ?? null : null, pidHijo: guardado?.pidHijo ?? null, inicio: guardado?.inicio ?? null, ahora: new Date() });
  const L = [`Estado: ${p.estado}${vivo ? ` (PID ${bloqueo?.pid}, desde ${bloqueo?.desde})` : ""} · avance ${p.porcentaje}%`];
  if (p.faseActual && (p.estado === "ejecutando" || p.estado === "pausado")) L.push(`Ahora: fase ${String(p.faseActual.fase)} · caso ${String(p.faseActual.casoActual ?? "-")} (${Number(p.faseActual.indice ?? 0) + 1}/${String(p.faseActual.total ?? "?")})`);
  if (p.estado === "pausado") L.push("PAUSA activa: borra el archivo PAUSA o usa -Continuar.");
  if (p.estado === "interrumpido") L.push("La ejecución anterior se interrumpió: relanza el mismo comando para reanudar (los casos válidos no se repiten).");
  for (const f of p.fases) L.push(`${String(f.num).padStart(2)} ${f.id.padEnd(26)} ${f.estado.padEnd(13)} ${f.casosTotal === null ? "-" : `${f.casosHechos}/${f.casosTotal}`} casos · ok ${f.correcto} · fallo ${f.fallo} · pend ${f.pendiente} · bloq ${f.bloqueado}`);
  if (p.critico) L.push(`PARADA CRÍTICA: ${JSON.stringify(p.critico)}`);
  return `${L.join("\n")}\n`;
}

export async function listarLogs(salida: string): Promise<string[]> { return readdir(rutasAud(salida).logs).catch(() => [] as string[]); }

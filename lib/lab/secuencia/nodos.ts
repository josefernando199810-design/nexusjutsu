// Secuencia cinematográfica — ejecución REAL de los nodos de la categoría «Secuencia» del editor visual (adaptadores).
// Qué hace: `ejecutarFlujoSecuencia` recorre un flujo guardado en orden topológico y ejecuta cada nodo llamando a las funciones del módulo de
//   secuencia (almacen/escenas/planificar/guia/…) y, para lo pesado, ENCOLANDO los trabajos que ya existen —`secuencia-imagenes`,
//   `secuencia-mejora`, `secuencia-video`— y esperando a que la cola (con su gestor de recursos) los termine. Nada se simula:
//   · sin ComfyUI/modelo el trabajo queda «pendiente de validación» y el flujo se PAUSA en ese nodo con el motivo (se reanuda después);
//   · «Evaluar» mide píxeles reales con ffmpeg (nodos-metricas.ts) y declara lo que NO mide;
//   · «Montaje» valida el plan con `validarPlanMontaje` del montaje real y lee del informe del trabajo la duración medida del vídeo.
// Estado y reanudación: la ejecución es un objeto JSON (`EjecucionSecuencia`: un paso por nodo con estado, detalle, salidas y el id del trabajo
//   en cola) que la pantalla guarda tras cada cambio. Reanudar = volver a llamar con ese objeto: los pasos «hecho» se saltan y, si un paso
//   quedó en curso con un trabajo vivo, se espera ESE trabajo en vez de encolar otro.
// Permisos: todo se hace con el `ownerId` del dueño del flujo: `leer(datos, ownerId, id)` no encuentra secuencias ajenas (mismo mensaje que
//   «no existe», sin filtrar nada), y los trabajos se encolan con el actor del dueño (la cola vuelve a comprobarlo).
// Nodos existentes reutilizados: Idea/Tema/Guion (texto del prompt), Música y Archivo de entrada imagen/audio (referencias y audio del
//   montaje; el archivo lo indica quien ejecuta, entre SUS subidas) y Exportación (el vídeo final). Cualquier otro tipo de Motion Graphics
//   en un flujo de secuencia se rechaza ANTES de ejecutar nada, con su motivo. Documento: docs/lab/secuencia/NODOS_SECUENCIA.md.
// Sin verificar: ComfyUI/GPU reales (las pruebas usan un ComfyUI falso y ffmpeg real); flujos de decenas de minutos con el servidor reiniciado.
import { ordenTopologico, planificar as planificarFlujo, type Flujo, type NodoFlujo } from "../motion/flujos/grafo.ts";
import { tipoNodo } from "../motion/flujos/tipos.ts";
import { esTipoSecuencia } from "../motion/flujos/tipos-secuencia.ts";
import { crear, leer, leerVersion, modificar, rutaArchivo, versionDeEscena } from "./almacen.ts";
import * as E from "./escenas.ts";
import { promptGuia } from "./guia.ts";
import { evaluarMedidas, medirImagen, NO_EVALUADO, UMBRALES_EVALUACION, type UmbralesEvaluacion } from "./nodos-metricas.ts";
import { planificar, type ChatPlan } from "./planificar.ts";
import { aplicarValidacion, puenteMontaje } from "./puente-montaje.ts";
import { ASPECTOS, ESTILOS, ID_SIMPLE, MAX_REFERENCIAS_GUIA, RANGO_CALIDAD, guiaVacia, validarGuia, type Bloqueo, type Calidad, type PersonajeGuia, type RolReferencia, type Secuencia } from "./tipos.ts";


// ------------------------------------------------------------------ estado de una ejecución
export type EstadoPaso = "pendiente" | "en-curso" | "hecho" | "omitido" | "error" | "pendiente-motor";
export interface PasoEjecucion {
  estado: EstadoPaso; detalle: string;
  /** Trabajo de la cola que ejecuta este paso (para reanudar sin encolar otro). */
  trabajoId?: string;
  /** Valores que este nodo entrega por sus puertos de salida (JSON). */
  salida?: Record<string, unknown>;
  avisos?: string[];
}
export type EstadoEjecucion = "en-curso" | "completada" | "fallida" | "pausada" | "detenida";
export interface EjecucionSecuencia {
  id: string; estado: EstadoEjecucion; mensaje: string | null; creada: string; actualizada: string;
  /** Versión del flujo guardado con la que empezó (informativa). */
  flujoVersion: number;
  pasos: Record<string, PasoEjecucion>;
  /** Archivos que quien ejecuta indica para los nodos «Archivo de entrada» (ids de SUS subidas). */
  entradas: { imagen?: string; audio?: string };
}
export function ejecucionNueva(id: string, flujoVersion: number, entradas: EjecucionSecuencia["entradas"] = {}): EjecucionSecuencia {
  const t = new Date().toISOString();
  return { id, estado: "en-curso", mensaje: null, creada: t, actualizada: t, flujoVersion, pasos: {}, entradas };
}

// ------------------------------------------------------------------ servicios que necesita la ejecución (los inyecta la pantalla o la prueba)
export interface TrabajoMin { id: string; estado: string; mensaje: string | null; etapa?: string | null; progreso?: number | null; elementoId: string | null; salidas: { nombre: string }[] }
export interface ContextoNodos {
  datos: string; ownerId: string;
  encolar(tipo: string, titulo: string, parametros: unknown): Promise<{ id: string }>;
  trabajo(id: string): Promise<TrabajoMin | null>;
  cancelar?(id: string): Promise<void>;
  leerSalida?(trabajoId: string, nombre: string): Promise<Uint8Array | null>;
  /** Comprueba que la subida es del dueño y del tipo pedido; lanza Error si no. */
  subida(id: string, tipo: "imagen" | "audio"): Promise<{ id: string; nombre: string }>;
  guardarSubida(nombre: string, bytes: Uint8Array): Promise<{ id: string; nombre: string }>;
  /** Un personaje de «Mis personajes» del dueño (null si no existe o no es suyo). */
  personaje(id: string): Promise<PersonajeGuia | null>;
  /** Trabajos de la cola ligados a esta secuencia (solo del dueño). */
  trabajosDe(secuenciaId: string): Promise<TrabajoMin[]>;
  proyecto?(nombre: string, descripcion: string, vinculados: string[]): Promise<{ id: string }>;
  chat?: ChatPlan | null;
  senal?: AbortSignal;
  /** Pausa entre consultas a la cola (ms). */
  esperaMs?: number;
  ffmpeg?: string;
}

export class PendienteMotor extends Error { constructor(m: string) { super(m); this.name = "PendienteMotor"; } }
export class Detenido extends Error { constructor() { super("Ejecución detenida."); this.name = "Detenido"; } }

// ------------------------------------------------------------------ ayudas
type Salida = Record<string, unknown>;
type Resultado = { salida?: Salida; detalle: string; omitido?: boolean; avisos?: string[] };
interface Ayudas {
  nodo: NodoFlujo; cx: ContextoNodos; paso: PasoEjecucion; ej: EjecucionSecuencia;
  guardar(): Promise<void>;
  /** Parámetro con su valor por defecto del catálogo si falta. */
  p<T extends string | number | boolean>(id: string): T | undefined;
}
const sec = (id: string): { secuenciaId: string } => ({ secuenciaId: id });
const idDe = (entradas: Salida, puerto = "secuencia"): string => {
  const v = entradas[puerto] as { secuenciaId?: unknown } | undefined;
  if (!v || typeof v.secuenciaId !== "string" || !ID_SIMPLE.test(v.secuenciaId)) throw new Error("Falta la secuencia de entrada (conecta un nodo que la entregue).");
  return v.secuenciaId;
};
/** Secuencia del dueño o Error «no encontrada» (igual para una ajena que para una que no existe). */
async function cargar(cx: ContextoNodos, id: string): Promise<Secuencia> {
  const s = ID_SIMPLE.test(id) ? await leer(cx.datos, cx.ownerId, id) : null;
  if (!s) throw new Error("Secuencia no encontrada (solo puedes usar tus propias secuencias).");
  return s;
}
const lista = (t: unknown): string[] => (typeof t === "string" ? t.split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean) : []);
const dormir = (ms: number, senal?: AbortSignal) => new Promise<void>((ok) => { const t = setTimeout(ok, ms); senal?.addEventListener("abort", () => { clearTimeout(t); ok(); }, { once: true }); });
const corto = (id: string) => id.slice(0, 8);

const TERMINAL_MALO = ["fallido", "cancelado", "pendiente-validacion"];
/** Encola un trabajo (o reutiliza el que este paso ya tenía vivo/completado) y espera su final. */
async function lanzar(h: Ayudas, tipo: string, titulo: string, parametros: unknown): Promise<TrabajoMin> {
  const { cx, paso } = h;
  let t = paso.trabajoId ? await cx.trabajo(paso.trabajoId) : null;
  if (!t || TERMINAL_MALO.includes(t.estado)) {
    const nuevo = await cx.encolar(tipo, titulo.slice(0, 120), parametros);
    paso.trabajoId = nuevo.id;
    paso.detalle = `Trabajo ${corto(nuevo.id)} en cola.`;
    await h.guardar();
    t = await cx.trabajo(nuevo.id);
  }
  let ultimo = "";
  for (;;) {
    if (!t) throw new Error("El trabajo de la cola ya no existe (¿lo borraste?). Reanuda el flujo para encolarlo de nuevo.");
    if (t.estado === "completado") return t;
    if (t.estado === "fallido" || t.estado === "cancelado") throw new Error(`${t.estado === "cancelado" ? "El trabajo se canceló" : "El trabajo falló"}: ${t.mensaje ?? "sin detalle"}`);
    if (t.estado === "pendiente-validacion") throw new PendienteMotor(t.mensaje ?? "El trabajo quedó pendiente de validación (falta el motor).");
    if (cx.senal?.aborted) { await cx.cancelar?.(t.id).catch(() => undefined); throw new Detenido(); }
    const texto = `Trabajo ${corto(t.id)}: ${t.estado === "en-cola" ? "en cola" : "ejecutándose"}${t.etapa ? ` · ${t.etapa}` : ""}${typeof t.progreso === "number" ? ` (${Math.round(t.progreso * 100)} %)` : ""}.`;
    if (texto !== ultimo) { ultimo = texto; paso.detalle = texto; await h.guardar(); }
    await dormir(cx.esperaMs ?? 400, cx.senal);
    t = await cx.trabajo(t.id);
  }
}

// ------------------------------------------------------------------ gestores por tipo de nodo
type Gestor = (h: Ayudas, entradas: Salida) => Promise<Resultado>;
const GESTORES: Record<string, Gestor> = {
  // ---- nodos existentes reutilizados
  idea: async (h) => ({ salida: { texto: String(h.p("idea") ?? "") }, detalle: "Texto de la idea." }),
  tema: async (h) => ({ salida: { texto: String(h.p("tema") ?? "") }, detalle: "Texto del tema." }),
  guion: async (h) => ({ salida: { guion: String(h.p("texto") ?? "") }, detalle: "Texto del guion." }),
  musica: async (h) => {
    const id = String(h.p("archivo") ?? "").trim();
    if (!id) return { salida: {}, detalle: "Sin archivo de música: el montaje saldrá sin audio.", avisos: ["No se eligió ningún archivo de música (el nodo «Música» está vacío)."], omitido: true };
    const s = await h.cx.subida(id, "audio");
    return { salida: { audio: { subidaId: s.id, volumen: Number(h.p("volumen") ?? 30) / 100 } }, detalle: `Música «${s.nombre}».` };
  },
  "entrada-imagen": async (h) => {
    const id = h.ej.entradas.imagen;
    if (!id) throw new Error("Este nodo necesita una imagen: indícala al ejecutar el flujo (una de tus subidas).");
    const s = await h.cx.subida(id, "imagen");
    const formato = String(h.p("formato") ?? "original");
    return { salida: { imagenes: { subidas: [s.id] } }, detalle: `Imagen «${s.nombre}».`, avisos: formato !== "original" ? [`El reencuadre «${formato}» no se aplica en un flujo de secuencia (la imagen se usa tal cual).`] : [] };
  },
  "entrada-audio": async (h) => {
    const id = h.ej.entradas.audio;
    if (!id) throw new Error("Este nodo necesita un audio: indícalo al ejecutar el flujo (una de tus subidas).");
    const s = await h.cx.subida(id, "audio");
    const ini = Number(h.p("inicio") ?? 0), fin = Number(h.p("fin") ?? 0);
    return { salida: { audio: { subidaId: s.id, inicioS: ini, ...(fin > 0 ? { finS: fin } : {}) } }, detalle: `Audio «${s.nombre}»${fin > 0 ? ` (de ${ini} s a ${fin} s)` : ini > 0 ? ` (desde ${ini} s)` : ""}.` };
  },
  exportacion: async (h, e) => exportar(h, { video: e.video }, true),

  // ---- categoría «Secuencia»
  "sq-crear": async (h, e) => {
    const prompt = (typeof e.prompt === "string" ? e.prompt : String(h.p("prompt") ?? "")).trim();
    if (!prompt) throw new Error("Falta el prompt general: conecta Idea, Tema o Guion, o escríbelo en el nodo.");
    const aspecto = String(h.p("aspecto") ?? "16:9"), estilo = String(h.p("estilo") ?? "Auto");
    if (!(ASPECTOS as readonly string[]).includes(aspecto) || !(ESTILOS as readonly string[]).includes(estilo)) throw new Error("Aspecto o estilo no válidos.");
    const titulo = String(h.p("titulo") ?? "").trim() || prompt.slice(0, 60);
    const s = await crear(h.cx.datos, h.cx.ownerId, { titulo, promptGeneral: prompt.slice(0, 4000), aspecto, estiloVisual: estilo, guia: guiaVacia(Math.floor(Math.random() * 2 ** 32)) });
    return { salida: { secuencia: sec(s.id) }, detalle: `Secuencia «${s.titulo}» creada (${corto(s.id)}).` };
  },
  "sq-abrir": async (h) => {
    const s = await cargar(h.cx, String(h.p("secuenciaId") ?? "").trim());
    return { salida: { secuencia: sec(s.id) }, detalle: `Secuencia «${s.titulo}» (${s.escenas.length} escenas).` };
  },
  "sq-continuar": async (h, e) => {
    const { cx } = h;
    const s = await cargar(cx, idDe(e));
    const max = Math.max(0, Math.min(4, Number(h.p("aprobadas") ?? 4)));
    const lista4 = max ? s.escenas.filter((x) => x.estado === "aprobada" && versionDeEscena(x)).slice(-max) : [];
    const identidad = s.guia.bloqueos.some((b) => (["identidad", "rostro", "vestimenta", "proporciones"] as Bloqueo[]).includes(b));
    const refs = [...s.guia.referencias];
    for (const x of lista4) {
      const v = await leerVersion(cx.datos, s.ownerId, s.id, x, versionDeEscena(x)!.n);
      if (!v) throw new Error(`Falta el archivo de la escena ${x.orden}.`);
      // La escena aprobada pasa a ser una imagen SUBIDA del usuario (referencia de la secuencia nueva); la original no se toca.
      const sub = await cx.guardarSubida(`Escena ${x.orden} de ${s.titulo}.${v.ext}`, v.bytes);
      refs.push({ subidaId: sub.id, rol: identidad ? "personaje" : "estilo", nombre: `Escena ${x.orden} (${s.titulo.slice(0, 30)})` });
    }
    const guia = validarGuia({ ...s.guia, referencias: refs.slice(-MAX_REFERENCIAS_GUIA) });
    const nueva = await crear(cx.datos, s.ownerId, { titulo: `${s.titulo} (continuación)`.slice(0, 120), aspecto: s.aspecto, estiloVisual: s.estiloVisual, guia, continuaDe: s.id });
    return { salida: { secuencia: sec(nueva.id) }, detalle: `Continuación creada (${corto(nueva.id)}): hereda la guía visual y ${lista4.length} escena(s) aprobada(s) como referencias.` };
  },
  "sq-planificar": async (h, e) => {
    const { cx } = h;
    const id = idDe(e), s = await cargar(cx, id);
    const prompt = (typeof e.prompt === "string" && e.prompt.trim() ? e.prompt : s.promptGeneral).trim();
    if (!prompt) throw new Error("Falta el prompt general: conecta Idea, Tema o Guion, o créalo con «Crear secuencia».");
    if (s.escenas.length && h.p("reemplazar") !== true) return { salida: { secuencia: sec(id) }, omitido: true, detalle: `Ya tiene ${s.escenas.length} escenas: no se vuelve a planificar (activa «Reemplazar» si quieres rehacer los prompts no aprobados).` };
    const n = Math.round(Number(h.p("cantidad") ?? 7));
    const plan = await planificar({ promptGeneral: prompt, cantidad: n, guiaTexto: promptGuia(s.guia, s.estiloVisual), chat: cx.chat ?? null, senal: cx.senal });
    if (!plan.prompts.length) throw new Error(plan.aviso ?? "No se pudo planificar.");
    const r = await modificar(cx.datos, cx.ownerId, id, (x) => { x.promptGeneral = prompt.slice(0, 4000); const k = E.aplicarPlan(x, plan.prompts); x.fuentePrompts = plan.fuente; x.avisoPlan = plan.aviso ?? ""; return k; });
    if (!r) throw new Error("La secuencia ya no existe.");
    return { salida: { secuencia: sec(id) }, detalle: `${r.resultado} escena(s) planificada(s) ${plan.fuente === "asistente" ? "con el asistente local" : "con reglas (sin IA)"}.${plan.aviso ? ` ${plan.aviso}` : ""}`, avisos: plan.aviso ? [plan.aviso] : [] };
  },
  "sq-prompt-escena": async (h, e) => {
    const id = idDe(e), s = await cargar(h.cx, id);
    const n = Math.round(Number(h.p("escena")));
    const esc = s.escenas[n - 1];
    if (!esc) throw new Error(`La secuencia no tiene la escena ${n} (tiene ${s.escenas.length}).`);
    await modificar(h.cx.datos, h.cx.ownerId, id, (x) => E.fijarPrompt(x, esc.id, String(h.p("prompt") ?? "")));
    return { salida: { secuencia: sec(id) }, detalle: `Prompt de la escena ${n} fijado.` };
  },
  "sq-guia": async (h, e) => {
    const id = idDe(e), s = await cargar(h.cx, id);
    const nuevo: Record<string, unknown> = { ...s.guia };
    for (const [param, campo] of [["estilo", "estilo"], ["iluminacion", "iluminacion"], ["direccion", "direccion"], ["negativo", "negativo"]] as const) { const v = h.p<string>(param); if (typeof v === "string" && v.trim()) nuevo[campo] = v.trim(); }
    const bl = h.p<string>("bloqueos");
    if (typeof bl === "string" && bl.trim()) nuevo.bloqueos = lista(bl.toLowerCase());
    const sem = h.p<number>("semilla");
    if (typeof sem === "number") nuevo.semillaBase = Math.round(sem);
    const guia = validarGuia(nuevo);
    await modificar(h.cx.datos, h.cx.ownerId, id, (x) => { x.guia = guia; });
    return { salida: { secuencia: sec(id) }, detalle: `Guía actualizada. Bloqueos: ${guia.bloqueos.map((b) => b).join(", ") || "ninguno"}.` };
  },
  "sq-paleta": async (h, e) => {
    const id = idDe(e), s = await cargar(h.cx, id);
    const colores = lista(h.p<string>("colores"));
    if (!colores.length) throw new Error("Indica al menos un color #RRGGBB.");
    const bloqueos = new Set<Bloqueo>(s.guia.bloqueos);
    if (h.p("bloquear") !== false) bloqueos.add("paleta");
    const guia = validarGuia({ ...s.guia, paleta: colores, bloqueos: [...bloqueos] });
    await modificar(h.cx.datos, h.cx.ownerId, id, (x) => { x.guia = guia; });
    return { salida: { secuencia: sec(id) }, detalle: `Paleta fijada: ${guia.paleta.join(", ")}${bloqueos.has("paleta") ? " (bloqueada)" : ""}.` };
  },
  "sq-referencias": async (h, e) => {
    const { cx } = h;
    const id = idDe(e), s = await cargar(cx, id);
    const rol = String(h.p("rol") ?? "estilo") as RolReferencia;
    const ids = [...new Set([...lista(h.p("subidas")), ...(((e.imagenes as { subidas?: string[] } | undefined)?.subidas) ?? [])])];
    const refs = [...s.guia.referencias];
    for (const sid of ids) { const sub = await cx.subida(sid, "imagen"); if (!refs.some((r) => r.subidaId === sub.id && r.rol === rol)) refs.push({ subidaId: sub.id, rol, nombre: sub.nombre }); }
    const personajesInfo = [...s.guia.personajesInfo];
    for (const pid of lista(h.p("personajes"))) {
      const pj = await cx.personaje(pid);
      if (!pj) throw new Error("Uno de los personajes elegidos no existe o no es tuyo.");
      if (!personajesInfo.some((x) => x.id === pj.id)) personajesInfo.push(pj);
    }
    if (refs.length > MAX_REFERENCIAS_GUIA) throw new Error(`Una guía admite como máximo ${MAX_REFERENCIAS_GUIA} referencias.`);
    if (refs.length === s.guia.referencias.length && personajesInfo.length === s.guia.personajesInfo.length) return { salida: { secuencia: sec(id) }, omitido: true, detalle: "No hay referencias nuevas que añadir." };
    const guia = validarGuia({ ...s.guia, referencias: refs, personajesInfo, personajes: personajesInfo.map((p) => p.id) });
    await modificar(cx.datos, cx.ownerId, id, (x) => { x.guia = guia; });
    return { salida: { secuencia: sec(id) }, detalle: `Guía con ${guia.referencias.length} referencia(s) y ${guia.personajesInfo.length} personaje(s). Las referencias de imagen condicionan la generación solo si ComfyUI tiene IP-Adapter; si no, cada versión lo declara en sus notas.` };
  },
  "sq-generar": async (h, e) => {
    const id = idDe(e), s = await cargar(h.cx, id);
    const calidad = String(h.p("calidad") ?? "Normal") as Calidad;
    const objetivos = E.objetivosGenerar(s);
    if (!objetivos.length) return { salida: { secuencia: sec(id) }, omitido: true, detalle: "No hay escenas pendientes que generar (las aprobadas y las ya hechas no se regeneran)." };
    const t = await lanzar(h, "secuencia-imagenes", `${s.titulo}: generar escenas (flujo)`, { secuenciaId: id, calidad });
    await comprobarEscenas(h.cx, id, objetivos.map((x) => x.id), "generar");
    return { salida: { secuencia: sec(id) }, detalle: `${objetivos.length} escena(s) generada(s) en calidad ${calidad} (trabajo ${corto(t.id)}).` };
  },
  "sq-evaluar": async (h, e) => {
    const { cx } = h;
    const id = idDe(e), s = await cargar(cx, id);
    const conImagen = s.escenas.filter((x) => versionDeEscena(x) && ["lista", "aprobada"].includes(x.estado));
    if (!conImagen.length) throw new Error("No hay ninguna escena con imagen que evaluar.");
    const u: UmbralesEvaluacion = {
      nitidezMin: Number(h.p("nitidezMin") ?? UMBRALES_EVALUACION.nitidezMin), exposicionMin: Number(h.p("exposicionMin") ?? UMBRALES_EVALUACION.exposicionMin), exposicionMax: Number(h.p("exposicionMax") ?? UMBRALES_EVALUACION.exposicionMax),
      saltoPaletaMax: Number(h.p("saltoPaletaMax") ?? UMBRALES_EVALUACION.saltoPaletaMax), desvioPaletaMax: Number(h.p("desvioPaletaMax") ?? UMBRALES_EVALUACION.desvioPaletaMax),
    };
    const entradas = [];
    for (const x of conImagen) {
      if (cx.senal?.aborted) throw new Detenido();
      const v = versionDeEscena(x)!;
      entradas.push({ id: x.id, orden: x.orden, aprobada: x.estado === "aprobada", metricas: await medirImagen(rutaArchivo(cx.datos, cx.ownerId, id, v.archivo), { ffmpeg: cx.ffmpeg, senal: cx.senal }) });
    }
    const res = evaluarMedidas(entradas, s.guia.paleta, u);
    const aprobar = h.p("aprobar") !== false;
    const nuevas = aprobar ? res.filter((r) => r.ok && !r.aprobada).map((r) => r.id) : [];
    if (nuevas.length) await modificar(cx.datos, cx.ownerId, id, (x) => { for (const eid of nuevas) { const esc = x.escenas.find((y) => y.id === eid); if (esc && esc.estado === "lista") E.aprobar(x, eid, true); } });
    const rechazadas = res.filter((r) => !r.ok && !r.aprobada).map((r) => r.id);
    const informe = { umbrales: u, escenas: res, aprobadasAhora: nuevas, rechazadas, noEvaluado: [NO_EVALUADO], medidoCon: "ffmpeg (píxeles decodificados a 256×256)" };
    const falla = res.filter((r) => !r.ok).length;
    return { salida: { secuencia: sec(id), evaluacion: informe }, detalle: `${res.length} escena(s) medidas: ${res.length - falla} cumplen, ${falla} no${aprobar ? `; ${nuevas.length} aprobada(s) ahora` : " (sin aprobar automáticamente)"}. ${NO_EVALUADO}` };
  },
  "sq-regenerar": async (h, e) => {
    const id = idDe(e), s = await cargar(h.cx, id);
    const calidad = String(h.p("calidad") ?? "Normal") as Calidad;
    const manual = lista(h.p("escenas")).map(Number);
    let ids: string[];
    if (manual.length) {
      ids = manual.map((n) => { const x = s.escenas[n - 1]; if (!Number.isInteger(n) || !x) throw new Error(`La escena ${n} no existe (hay ${s.escenas.length}).`); return x.id; });
    } else {
      const ev = e.evaluacion as { rechazadas?: string[] } | undefined;
      if (!ev) throw new Error("Indica qué escenas regenerar o conecta un nodo «Evaluar escenas».");
      ids = (ev.rechazadas ?? []).filter((x) => typeof x === "string");
    }
    const objetivos = E.objetivosGenerar(s, [...new Set(ids)]);
    if (!objetivos.length) return { salida: { secuencia: sec(id) }, omitido: true, detalle: "No hay escenas que regenerar (las aprobadas no se tocan)." };
    const t = await lanzar(h, "secuencia-imagenes", `${s.titulo}: regenerar ${objetivos.length} escena(s) (flujo)`, { secuenciaId: id, escenas: objetivos.map((x) => x.id), calidad });
    await comprobarEscenas(h.cx, id, objetivos.map((x) => x.id), "regenerar");
    return { salida: { secuencia: sec(id) }, detalle: `Escenas ${objetivos.map((x) => x.orden).join(", ")} regeneradas en calidad ${calidad} (trabajo ${corto(t.id)}); las demás no se tocaron.` };
  },
  "sq-mejorar": async (h, e) => {
    const id = idDe(e), s = await cargar(h.cx, id);
    const calidad = String(h.p("calidad") ?? "Ultra") as "Medio" | "Ultra";
    const solo = h.p("soloAprobadas") !== false;
    const candidatas = s.escenas.filter((x) => versionDeEscena(x) && (solo ? x.estado === "aprobada" : ["lista", "aprobada"].includes(x.estado)));
    const objetivos = candidatas.filter((x) => RANGO_CALIDAD[versionDeEscena(x)!.calidad] < RANGO_CALIDAD[calidad]);
    if (!objetivos.length) return { salida: { secuencia: sec(id) }, omitido: true, detalle: candidatas.length ? `Las ${candidatas.length} escena(s) ya están en ${calidad} o mejor.` : solo ? "No hay escenas aprobadas que mejorar." : "No hay escenas con imagen que mejorar." };
    const t = await lanzar(h, "secuencia-mejora", `${s.titulo}: mejorar a ${calidad} (flujo)`, { secuenciaId: id, escenas: objetivos.map((x) => x.id), calidad, incluirAprobadas: true });
    const fin = await cargar(h.cx, id);
    const sin = objetivos.filter((x) => { const y = fin.escenas.find((z) => z.id === x.id); const v = y && versionDeEscena(y); return !v || RANGO_CALIDAD[v.calidad] < RANGO_CALIDAD[calidad]; });
    if (sin.length) throw new Error(`No se pudo mejorar a ${calidad} la(s) escena(s) ${sin.map((x) => x.orden).join(", ")}: ${fin.escenas.find((z) => z.id === sin[0].id)?.motivo ?? "revisa los avisos del trabajo"}.`);
    return { salida: { secuencia: sec(id) }, detalle: `${objetivos.length} escena(s) mejoradas a ${calidad} (trabajo ${corto(t.id)}); las versiones originales se conservan.` };
  },
  "sq-ordenar": async (h, e) => {
    const id = idDe(e), s = await cargar(h.cx, id);
    const nums = lista(h.p("orden")).map(Number);
    if (!nums.length || nums.some((n) => !Number.isInteger(n) || n < 1 || n > s.escenas.length)) throw new Error(`El orden debe ser una lista de números de escena entre 1 y ${s.escenas.length}.`);
    if (new Set(nums).size !== nums.length) throw new Error("El orden repite alguna escena.");
    await modificar(h.cx.datos, h.cx.ownerId, id, (x) => {
      const nombradas = nums.map((n) => x.escenas[n - 1]);
      x.escenas = [...nombradas, ...x.escenas.filter((y) => !nombradas.includes(y))];
      E.renumerar(x);
    });
    return { salida: { secuencia: sec(id) }, detalle: `Escenas reordenadas: ${nums.join(", ")}${nums.length < s.escenas.length ? " y el resto a continuación" : ""}.` };
  },
  "sq-montaje": async (h, e) => {
    const { cx } = h;
    if (!puenteMontaje.validarPlan) throw new Error(puenteMontaje.motivo ?? "El montaje de vídeo no está disponible.");
    const id = idDe(e), s = await cargar(cx, id);
    const solo = h.p("soloAprobadas") === true;
    const usables = s.escenas.filter((x) => versionDeEscena(x) && (solo ? x.estado === "aprobada" : ["lista", "aprobada"].includes(x.estado)));
    if (!usables.length) throw new Error(solo ? "No hay escenas aprobadas para el vídeo." : "No hay escenas con imagen lista para el vídeo.");
    const plan: Record<string, unknown> = {
      escenas: usables.map((x) => ({ escenaId: x.id })), duracionGeneralS: Number(h.p("duracionEscena") ?? 3), transicion: String(h.p("transicion") ?? "fundido"), transicionS: 0.6,
      movimiento: String(h.p("movimiento") ?? "zoom"), intensidadMovimiento: 0.5, color: String(h.p("color") ?? "ninguno"), vistaPrevia: false, resolucion: String(h.p("resolucion") ?? "1080p"),
      aspecto: String(h.p("aspectoVideo") ?? "16:9"), fps: Number(h.p("fps") ?? 30), motor: String(h.p("motor") ?? "auto"),
    };
    const a = e.audio as { subidaId?: string; volumen?: number; inicioS?: number; finS?: number } | undefined;
    const avisos: string[] = [];
    if (a?.subidaId) {
      await cx.subida(a.subidaId, "audio");
      plan.audio = { subidaId: a.subidaId, inicioS: a.inicioS ?? 0, ...(a.finS ? { finS: a.finS } : {}), volumen: a.volumen ?? Number(h.p("volumenAudio") ?? 30) / 100, fundidoEntradaS: 0, fundidoSalidaS: 0, cortesAlRitmo: h.p("cortesAlRitmo") === true };
    } else avisos.push("Montaje sin audio (no hay nodo de música o audio conectado, o está vacío).");
    const validado = aplicarValidacion(puenteMontaje.validarPlan, plan);
    const t = await lanzar(h, "secuencia-video", `${s.titulo}: vídeo (flujo)`, { secuenciaId: id, plan: validado });
    let medida = "";
    const informe = await cx.leerSalida?.(t.id, "informe-montaje.json").catch(() => null);
    let duracionS: number | null = null;
    if (informe) {
      try {
        const j = JSON.parse(Buffer.from(informe).toString("utf8")) as { salida?: { duracionS?: number; ancho?: number; alto?: number; fps?: number }; motor?: { usado?: string } };
        duracionS = typeof j.salida?.duracionS === "number" ? j.salida.duracionS : null;
        medida = duracionS !== null ? ` Medido: ${duracionS} s, ${j.salida?.ancho}×${j.salida?.alto}, ${j.salida?.fps} fps, motor ${j.motor?.usado ?? "?"}.` : "";
      } catch { /* informe ilegible: no se inventa la medida */ }
    }
    return { salida: { secuencia: sec(id), video: { trabajoId: t.id, elementoId: t.elementoId, duracionS } }, detalle: `Vídeo con ${usables.length} escena(s) (trabajo ${corto(t.id)}).${medida}`, avisos };
  },
  "sq-exportar": async (h, e) => exportar(h, e, false),
};

/** Tras un trabajo de generación: las escenas objetivo deben tener imagen; si no, el motivo real de cada una (nunca «éxito» sin imágenes). */
async function comprobarEscenas(cx: ContextoNodos, id: string, ids: string[], verbo: string): Promise<void> {
  const s = await cargar(cx, id);
  const mal = s.escenas.filter((x) => ids.includes(x.id) && (!versionDeEscena(x) || !["lista", "aprobada"].includes(x.estado)));
  if (mal.length) throw new Error(`No se pudo ${verbo} ${mal.length} escena(s): ${mal.slice(0, 3).map((x) => `escena ${x.orden} (${x.estado}${x.motivo ? `: ${x.motivo}` : ""})`).join("; ")}.`);
}

async function exportar(h: Ayudas, e: Salida, soloVideo: boolean): Promise<Resultado> {
  const { cx } = h;
  const video = e.video as { trabajoId?: string; duracionS?: number | null } | undefined;
  if (soloVideo) {
    if (!video?.trabajoId) throw new Error("Conecta el vídeo del nodo «Montaje de vídeo».");
    return { detalle: `Vídeo ${corto(video.trabajoId)} listo en «Mis generaciones»${typeof video.duracionS === "number" ? ` (${video.duracionS} s medidos)` : ""}. Todo queda en este equipo.` };
  }
  const id = idDe(e), s = await cargar(cx, id);
  const imagenes = s.escenas.filter((x) => versionDeEscena(x)).map((x) => { const v = versionDeEscena(x)!; return { orden: x.orden, escenaId: x.id, version: v.n, calidad: v.calidad, estado: x.estado, sha256: v.sha256.slice(0, 16) }; });
  const partes = [`${imagenes.length} imagen(es)${h.p("imagenes") === false ? "" : " listadas"}`];
  if (video?.trabajoId) partes.push(`vídeo ${corto(video.trabajoId)}${typeof video.duracionS === "number" ? ` (${video.duracionS} s medidos)` : ""}`);
  let proyecto: string | null = null;
  if (h.p("proyecto") === true) {
    if (!cx.proyecto) throw new Error("Esta ejecución no puede crear Proyectos.");
    const ids = [...new Set((await cx.trabajosDe(id)).filter((t) => t.estado === "completado" && t.elementoId).map((t) => t.elementoId!))];
    if (!ids.length) throw new Error("Aún no hay generaciones completadas de esta secuencia que vincular a un Proyecto.");
    proyecto = (await cx.proyecto(s.titulo.slice(0, 120), `Secuencia cinematográfica: ${s.promptGeneral.slice(0, 3000)}`, ids.slice(0, 200))).id;
    partes.push(`Proyecto ${corto(proyecto)}`);
  }
  return { salida: { exportacion: { secuenciaId: id, imagenes: h.p("imagenes") === false ? [] : imagenes, video: video ?? null, proyecto } }, detalle: `Exportado en este equipo: ${partes.join(", ")}. Las imágenes y el vídeo están en «Mis generaciones» y en la página de la secuencia; nada se envía fuera.` };
}

// ------------------------------------------------------------------ comprobación previa y ejecución
/** Tipos de Motion Graphics que SÍ puede ejecutar un flujo de secuencia (los demás se rechazan antes de ejecutar nada). */
export const TIPOS_COMPARTIDOS = ["idea", "tema", "guion", "musica", "entrada-imagen", "entrada-audio", "exportacion"] as const;
/** ¿Es un flujo de secuencia? (tiene al menos un nodo de la categoría «Secuencia»). */
export const esFlujoSecuencia = (f: Pick<Flujo, "nodos">): boolean => f.nodos.some((n) => esTipoSecuencia(n.tipo));

/** Problemas que impiden ejecutar (se comprueban ANTES de tocar nada). Lista vacía = se puede ejecutar. */
export function problemasFlujoSecuencia(flujo: Flujo, entradas: EjecucionSecuencia["entradas"] = {}): string[] {
  const out: string[] = [];
  const plan = planificarFlujo(flujo);
  for (const n of plan.nodos) {
    const def = tipoNodo(n.tipo)!;
    if (!esTipoSecuencia(n.tipo) && !(TIPOS_COMPARTIDOS as readonly string[]).includes(n.tipo)) { out.push(`El nodo «${def.etiqueta}» (${n.id}) no se ejecuta en un flujo de secuencia: quítalo o usa uno de Secuencia, Idea, Tema, Guion, Música, Archivo de entrada (imagen/audio) o Exportación.`); continue; }
    if (n.estado === "bloqueado") out.push(`«${def.etiqueta}» (${n.id}): ${n.motivos[0] ?? "bloqueado"}`);
  }
  if (!flujo.nodos.some((n) => esTipoSecuencia(n.tipo))) out.push("El flujo no tiene ningún nodo de la categoría «Secuencia».");
  if (flujo.nodos.some((n) => n.tipo === "entrada-imagen") && !entradas.imagen) out.push("El flujo tiene un nodo «Archivo de entrada: imagen»: indica la imagen (una de tus subidas) al ejecutar.");
  if (flujo.nodos.some((n) => n.tipo === "entrada-audio") && !entradas.audio) out.push("El flujo tiene un nodo «Archivo de entrada: audio»: indica el audio (una de tus subidas) al ejecutar.");
  return out;
}

/**
 * Ejecuta (o reanuda) el flujo. Los pasos «hecho»/«omitido» se saltan. Se detiene en el primer paso que falla o queda pendiente de motor.
 * `guardar` persiste la ejecución tras cada cambio (la pantalla la escribe en la fila del flujo). Nunca lanza por un nodo malo: lo anota.
 */
export async function ejecutarFlujoSecuencia(flujo: Flujo, ej: EjecucionSecuencia, cx: ContextoNodos, guardar: (e: EjecucionSecuencia) => Promise<void>): Promise<EjecucionSecuencia> {
  const persistir = async () => { ej.actualizada = new Date().toISOString(); await guardar(ej); };
  const problemas = problemasFlujoSecuencia(flujo, ej.entradas);
  if (problemas.length) { ej.estado = "fallida"; ej.mensaje = problemas.join(" "); await persistir(); return ej; }
  ej.estado = "en-curso"; ej.mensaje = null;
  await persistir();
  const orden = ordenTopologico(flujo);
  for (const id of orden) {
    const nodo = flujo.nodos.find((n) => n.id === id)!;
    const paso = (ej.pasos[id] ??= { estado: "pendiente", detalle: "" });
    if (paso.estado === "hecho" || paso.estado === "omitido") continue;
    if (cx.senal?.aborted) { ej.estado = "detenida"; ej.mensaje = "Ejecución detenida; «Reanudar» continúa donde se quedó."; await persistir(); return ej; }
    const entradas: Salida = {};
    for (const c of flujo.conexiones) if (c.hasta === id) { const v = ej.pasos[c.desde]?.salida?.[c.puertoSalida]; if (v !== undefined) entradas[c.puertoEntrada] = v; }
    const def = tipoNodo(nodo.tipo)!;
    const h: Ayudas = {
      nodo, cx, paso, ej, guardar: persistir,
      p: <T extends string | number | boolean>(pid: string) => (nodo.parametros[pid] ?? def.parametros.find((x) => x.id === pid)?.porDefecto) as T | undefined,
    };
    paso.estado = "en-curso"; paso.detalle = "Ejecutándose…"; delete paso.avisos;
    await persistir();
    try {
      const r = await GESTORES[nodo.tipo](h, entradas);
      paso.estado = r.omitido ? "omitido" : "hecho"; paso.detalle = r.detalle; if (r.salida) paso.salida = r.salida; if (r.avisos?.length) paso.avisos = r.avisos;
      await persistir();
    } catch (x) {
      if (x instanceof Detenido) { paso.estado = "pendiente"; paso.detalle = "Detenido."; ej.estado = "detenida"; ej.mensaje = "Ejecución detenida; «Reanudar» continúa donde se quedó."; }
      else if (x instanceof PendienteMotor) { paso.estado = "pendiente-motor"; paso.detalle = x.message.slice(0, 600); ej.estado = "pausada"; ej.mensaje = `Pausada en «${def.etiqueta}»: ${x.message.slice(0, 400)} Cuando el motor esté disponible, pulsa «Reanudar».`; }
      else { paso.estado = "error"; paso.detalle = (x as Error).message.slice(0, 800); ej.estado = "fallida"; ej.mensaje = `Falló «${def.etiqueta}» (${nodo.id}): ${(x as Error).message.slice(0, 500)}`; }
      await persistir();
      return ej;
    }
  }
  ej.estado = "completada"; ej.mensaje = "Flujo terminado."; await persistir();
  return ej;
}

/** Cuántos nodos hay en cada estado (para el resumen de la pantalla). */
export function resumenEjecucion(ej: EjecucionSecuencia): Record<EstadoPaso, number> {
  const c: Record<EstadoPaso, number> = { pendiente: 0, "en-curso": 0, hecho: 0, omitido: 0, error: 0, "pendiente-motor": 0 };
  for (const p of Object.values(ej.pasos)) c[p.estado]++;
  return c;
}

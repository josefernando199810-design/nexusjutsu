// Aplicación de laboratorio — composición de servicios con persistencia REAL en `<datos>/`.
// Une los módulos del laboratorio (workflows, bibliotecas compartidas, conversaciones, cola, motor) sobre almacenes en
// disco, y hace la recuperación al arrancar (workflows a medias, intenciones de compartir, trabajos interrumpidos,
// mensajes «generando», temporales huérfanos). Las páginas solo hablan con este objeto.
// Al integrarse en Codex: cada almacén pasa a lib/store; el resto de servicios se conservan tal cual.
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { crearBibliotecaCompartida, type AuditoriaFila, type ColeccionFila, type ElementoFila, type OperacionFila } from "../compartir/biblioteca.ts";
import { attachmentDir, createConversations, type ChatRecord } from "../prompts/conversaciones.ts";
import { crearBiblioteca, crearDirectorioArchivos, type VersionFila, type WorkflowFila } from "../workflows/biblioteca.ts";
import { crearAlmacenArchivo, limpiarTemporales, olvidarAlmacenesAbiertos, type Almacen, type Fila } from "./nucleo/almacen.ts";
import { crearMotor, URL_LOCAL, type Ajustes } from "./nucleo/motor.ts";
import { crearSesiones, type SesionFila, type Usuario, type UsuarioFila } from "./nucleo/sesion.ts";
import { crearTrabajos, type Ejecutor, type TrabajoFila } from "./nucleo/trabajos.ts";
import { clasificarTipo, crearGuardianRecursos, type GuardianRecursos } from "./nucleo/recursos.ts";
import { Arbitro } from "../recursos/arbitro.ts";
import { registrarPuntoProgreso } from "../etapas/ejecutar.ts";
import { inventarioASnapshot } from "../recursos/hardware.ts";
import { limpiarMotionDeUsuario } from "./ejecutores/motion-limpieza.ts";
import { crearSubidas, type SubidaFila } from "./nucleo/subidas.ts";
import type { ContextoEjecutores } from "./ejecutores/index.ts";
import { crearBuscarPlantilla } from "./ejecutores/plantillas.ts";
import { fijarClasificadorErrorDisco, liberarComfy } from "./ejecutores/comfy.ts";
import { crearServicioModelos, type RegistroCatalogo, type ServicioModelos } from "../modelos/servicio.ts";
import { crearServicioCarpetas } from "../automatizacion/servicio.ts";
import type { OpcionesVigilante } from "../automatizacion/vigilante.ts";
import { crearBuscador, crearConfigArchivo, type Buscador, type PedidoDescarga as PedidoBuscador, type ContextoSolicitud } from "../buscador/index.ts";
import { crearGestorUbicaciones, type DepsGestor, type DepsVigilante, type UbicacionFila } from "../modelos/ubicaciones.ts";

/** Clase del buscador (TipoRecurso) → clase del gestor de descargas (CARPETA_POR_TIPO). Lo no listado (nodos, audio, flujos) no se descarga desde aquí. */
const CLASE_GESTOR: Readonly<Record<string, string>> = {
  checkpoint: "modelo-base", "diffusion-image": "modelo-base", "diffusion-video": "modelo-base", lora: "lora", vae: "vae", "text-encoder": "codificador-texto",
  controlnet: "controlnet", upscaler: "upscaler", "clip-vision": "clip-vision",
};
/**
 * Adaptador buscador → gestor de descargas. El buscador entrega la carpeta lógica en `destino` («loras»), pero el gestor espera el id de una
 * ubicación multidisco: se descarta (elige la suya). Las dependencias del buscador son nombres, no ids del catálogo: no se pasan (sin validar).
 * Un rechazo del gestor (`ok: false`) se convierte en excepción para que el buscador no marque la solicitud como usada.
 */
export async function adaptarPedidoBuscador(
  gestor: { solicitarDescarga(p: import("../modelos/descargas.ts").PedidoDescarga): Promise<import("../modelos/descargas.ts").ResultadoSolicitud> },
  p: PedidoBuscador, ctx?: ContextoSolicitud,
) {
  const tipo = CLASE_GESTOR[p.tipo];
  if (!tipo) throw new Error(`Los recursos de tipo «${p.tipo}» no se descargan desde el gestor de modelos.`);
  if (!ctx?.solicitante) throw new Error("Falta quién solicita la descarga.");
  const r = await gestor.solicitarDescarga({ url: p.url, sha256: p.sha256 ?? null, nombre: p.nombre, tipo, licencia: p.licencia ?? null, origen: p.origen, solicitante: ctx.solicitante });
  if (!r.ok) throw new Error(r.mensaje);
  return r;
}

export type AjustesFila = Ajustes & { id: string; perfil: "automatico" | "economico" | "equilibrado" | "maxima-calidad-segura"; carpetaModelos: string | null; actualizadoEn: string };
export const AJUSTES_POR_DEFECTO: Omit<AjustesFila, "id" | "actualizadoEn"> = {
  comfyUrl: "http://127.0.0.1:8188", llmUrl: "http://127.0.0.1:8080", llmModelo: null, perfil: "automatico", carpetaModelos: null,
};

/** Actores en el formato que espera cada módulo (cada uno nació con su propio tipo). */
export function actores(u: Usuario) {
  return {
    trabajos: { id: u.id, rol: u.rol } as const,
    compartir: { id: u.id, role: u.rol, disabled: !u.activo } as const,
    workflows: { id: u.id, role: u.rol === "admin" ? "admin" : "user" } as const,
    chat: { id: u.id, role: u.rol } as const,
  };
}

// Un árbitro por proceso (Symbol.for + globalThis, mismo patrón que lib/queue/scheduler.ts) para que lo compartan los bundles.
// El gancho de la PRIMERA instancia es el que vale; si lib/queue/ lo crea antes, se reutiliza esa instancia tal cual.
const CLAVE_ARBITRO = Symbol.for("nexusjutsu.arbitro");
// Libera ComfyUI cuando el pesado anterior fue de ComfyUI y el siguiente es de OTRO motor (si repite ComfyUI se reutilizan sus
// modelos; tras un OOM la recuperación ya libera por su cuenta).
// Antes de CUALQUIER pesado se descarga además el asistente local (Ollama, keep_alive 0) si hay gancho; su fallo nunca tumba la cola.
/**
 * Motor que usa cada tipo de trabajo PESADO (para el árbitro y el gancho «antes de pesado»). Hoy todos los ejecutores pesados
 * (crear-imagen, editar-imagen-ia, crear-video, editar-video-ia, genjutsu) van por ComfyUI. Al añadir un ejecutor de otro motor
 * (p. ej. LightX2V) basta con añadir aquí su tipo → «lightx2v»; lo no listado cae a «comfyui» si es pesado y a «local» si es ligero.
 */
export const MOTOR_POR_TIPO: Readonly<Record<string, string>> = {
  "crear-imagen": "comfyui", "editar-imagen-ia": "comfyui", "crear-video": "comfyui", "editar-video-ia": "comfyui", genjutsu: "comfyui",
};
export const motorPorDefecto = (tipo: string): string => MOTOR_POR_TIPO[tipo] ?? (clasificarTipo(tipo).clase === "pesado" ? "comfyui" : "local");
/** Cuántos avisos de recursos se conservan (los más recientes). */
export const MAX_AVISOS_RECURSOS = 50;
const crearArbitro = (liberar: () => Promise<void>, liberarAsistente?: () => Promise<unknown>) => new Arbitro({ ahora: Date.now, antesDeConcederPesado: async (ctx) => {
  if (liberarAsistente) { try { await liberarAsistente(); } catch { /* el asistente no es imprescindible */ } }
  if (ctx.motorAnterior === "comfyui" && ctx.solicitud.motor !== "comfyui") await liberar();
} });
function arbitroDelProceso(liberar: () => Promise<void>, liberarAsistente?: () => Promise<unknown>): Arbitro {
  const g = globalThis as unknown as Record<symbol, Arbitro | undefined>;
  return (g[CLAVE_ARBITRO] ??= crearArbitro(liberar, liberarAsistente));
}

export type Servicios = Awaited<ReturnType<typeof crearServicios>>;
export type InformeArranque = { temporales: number; workflows: unknown; compartir: unknown; trabajos: unknown; chats: number };

export async function crearServicios(opciones: { datos: string; ejecutores?: (c: ContextoEjecutores) => Record<string, Ejecutor>; motor?: Partial<Parameters<typeof crearMotor>[0]>;
  /** Guardián de recursos de la cola (por defecto el real de nucleo/recursos.ts); `false` lo desactiva (solo pruebas). */
  recursos?: GuardianRecursos | false;
  /** Árbitro entre motores. Por defecto uno propio de estos servicios; «global» usa/crea el único del proceso (globalThis, para
   *  compartirlo con lib/queue/scheduler.ts, INTEGRACION_CODEX §2.3); una instancia se inyecta tal cual; `false` lo desactiva. */
  arbitro?: Arbitro | "global" | false;
  /** Gancho «antes de pesado»: libera la memoria del motor anterior. Por defecto, POST /free de ComfyUI con `liberarComfy` (ejecutores/comfy.ts: solo local y sin seguir redirecciones). */
  liberarMotor?: (comfyUrl: string) => Promise<unknown>;
  /** Motor de cada tipo de trabajo (por defecto `motorPorDefecto`, tabla `MOTOR_POR_TIPO`); alimenta al árbitro de la cola. */
  motorDe?: (tipo: string) => string;
  /** Gancho «antes de pesado» del asistente local: por defecto descarga Ollama (keep_alive 0) si el chat local es Ollama. */
  liberarAsistente?: () => Promise<unknown>;
  /** Medición de memoria para la recuperación tras OOM (por defecto la del guardián de recursos). */
  medirMemoria?: () => Promise<import("../recursos/snapshot.ts").MemorySnapshot>;
  /** Reloj de espera para la recuperación (pruebas). */
  esperar?: (ms: number, senal?: AbortSignal) => Promise<void>;
  /** Multidisco (modelos/ubicaciones.ts): E/S, plataforma, volumen y ids inyectables para simular Windows (D:\, E:\) en pruebas. */
  ubicaciones?: Partial<Omit<DepsGestor, "almacen">>;
  /** Vigilancia periódica de las ubicaciones (reloj/programador falsos en pruebas). `false` = no vigilar. */
  vigilarUbicaciones?: false | Pick<DepsVigilante, "intervaloMs" | "programar" | "ahora">;
  /** Carpetas vigiladas (lib/lab/automatizacion): opciones del vigilante (pruebas: sondeo corto) o `false` = no vigilar nunca. */
  carpetasVigiladas?: false | Partial<OpcionesVigilante>;
  /** Buscador de recursos: `fetch` y proveedores inyectables (pruebas); por defecto el fetch global y los proveedores integrados. */
  buscador?: { fetch?: typeof fetch; proveedores?: import("../buscador/index.ts").Proveedor[] } }) {
  const datos = resolve(opciones.datos);
  const dirTablas = join(datos, "tablas");
  await mkdir(dirTablas, { recursive: true });
  olvidarAlmacenesAbiertos(datos); // unos servicios nuevos leen el disco de cero (como tras un reinicio real)
  const tabla = <T extends Fila>(n: string) => crearAlmacenArchivo<T>(dirTablas, n);

  const almacenes = {
    usuarios: tabla<UsuarioFila>("usuarios"),
    sesiones: tabla<SesionFila>("sesiones"),
    ajustes: tabla<AjustesFila>("ajustes"),
    trabajos: tabla<TrabajoFila>("trabajos"),
    elementos: tabla<ElementoFila>("elementos"),
    colecciones: tabla<ColeccionFila>("colecciones"),
    auditorias: tabla<AuditoriaFila>("auditorias"),
    operaciones: tabla<OperacionFila>("operaciones"),
    workflows: tabla<WorkflowFila>("workflows"),
    versiones: tabla<VersionFila>("versiones"),
    chats: tabla<ChatRecord & Fila>("chats"),
    subidas: tabla<SubidaFila>("subidas"),
    ubicaciones: tabla<UbicacionFila>("ubicaciones-modelos"),
  };

  async function ajustes(): Promise<AjustesFila> {
    const a = await almacenes.ajustes.get("general");
    return { ...AJUSTES_POR_DEFECTO, id: "general", actualizadoEn: "", ...(a ?? {}) };
  }
  async function guardarAjustes(cambios: Partial<Omit<AjustesFila, "id">>): Promise<AjustesFila> {
    for (const k of ["comfyUrl", "llmUrl"] as const) {
      if (cambios[k] !== undefined && !URL_LOCAL.test(String(cambios[k]))) throw new Error(`La dirección de ${k === "comfyUrl" ? "ComfyUI" : "chat local"} debe ser local, p. ej. http://127.0.0.1:8188.`);
    }
    if (cambios.perfil !== undefined && !["automatico", "economico", "equilibrado", "maxima-calidad-segura"].includes(cambios.perfil)) throw new Error("Perfil no válido.");
    if (cambios.llmModelo !== undefined && cambios.llmModelo !== null && !/^[\w.:\/-]{1,200}$/.test(cambios.llmModelo)) throw new Error("Nombre de modelo no válido.");
    const nuevo = { ...(await ajustes()), ...cambios, id: "general", actualizadoEn: new Date().toISOString() };
    if (await almacenes.ajustes.get("general")) await almacenes.ajustes.update("general", nuevo); else await almacenes.ajustes.insert(nuevo);
    return nuevo;
  }

  const sesiones = crearSesiones({ usuarios: almacenes.usuarios, sesiones: almacenes.sesiones });
  const compartir = crearBibliotecaCompartida({
    elementos: almacenes.elementos as never, colecciones: almacenes.colecciones as never, auditorias: almacenes.auditorias as never, operaciones: almacenes.operaciones as never,
    usuariosActivos: () => sesiones.activos(),
  });
  // El esquema de nodos sale del último /object_info real de ComfyUI (el motor lo guarda al comprobarlo); sin ComfyUI, la
  // validación guardada con cada versión es parcial (solo estructura).
  let motorRef: { esquema(): Record<string, unknown> | undefined } | null = null;
  const workflows = crearBiblioteca({ workflows: almacenes.workflows as never, versiones: almacenes.versiones as never, archivos: crearDirectorioArchivos(join(datos, "workflows")), esquema: () => motorRef?.esquema() as never });
  const dirAdjuntos = join(datos, "adjuntos");
  const conversaciones = createConversations({
    store: almacenes.chats as unknown as Parameters<typeof createConversations>[0]["store"],
    files: {
      async write(rel, data) { const r = join(dirAdjuntos, rel); await mkdir(resolve(r, ".."), { recursive: true }); await writeFile(r, data); },
      async removeDir(rel) { await rm(join(dirAdjuntos, rel), { recursive: true, force: true }); },
    },
  });
  const motor = crearMotor({ ajustes, ...(opciones.motor ?? {}) });
  motorRef = motor;
  // Multidisco: ubicaciones de modelos + disponibilidad por disco (la tabla «recursos» es la de la pantalla Modelos, que es su escritora).
  const tablaRecursos = tabla<RegistroCatalogo>("recursos");
  const modelosMultidisco: ServicioModelos = crearServicioModelos({
    gestor: crearGestorUbicaciones({ almacen: almacenes.ubicaciones, ...(opciones.ubicaciones ?? {}) }),
    recursos: tablaRecursos,
    ...(opciones.vigilarUbicaciones ? { vigilante: opciones.vigilarUbicaciones } : {}),
  });
  // ComfyUI lee los archivos: un error de disco en su respuesta se reclasifica como «ubicación desconectada» (ver ejecutores/comfy.ts).
  fijarClasificadorErrorDisco((e) => modelosMultidisco.clasificarFallo(e, []));
  /** Plantilla para un ejecutor (política en ejecutores/plantillas.ts: compartidas, o propias de administración). */
  const buscarPlantilla = crearBuscarPlantilla(workflows as never, async (id) => (await sesiones.obtener(id))?.rol === "admin");
  const subidas = crearSubidas({ almacen: almacenes.subidas, dir: join(datos, "subidas") });
  const guardian = opciones.recursos === false ? null : (opciones.recursos ?? crearGuardianRecursos({ dirTemporal: datos, dirSalida: join(datos, "salidas") }));
  // Liberación entre motores pesados: por defecto `liberarComfy` (POST /free, solo loopback y sin seguir redirecciones; NO lib/engine/free.ts,
  // que sí las sigue). Si falla o ComfyUI no confirma, no hace nada más y lo deja en `avisosRecursos` (últimos MAX_AVISOS_RECURSOS; el
  // árbitro además captura cualquier excepción del gancho).
  const avisosRecursos: string[] = [];
  const avisarRecursos = (m: string) => { avisosRecursos.push(m); if (avisosRecursos.length > MAX_AVISOS_RECURSOS) avisosRecursos.splice(0, avisosRecursos.length - MAX_AVISOS_RECURSOS); };
  const liberarMotor = async () => {
    const url = (await ajustes()).comfyUrl;
    try {
      const f = opciones.liberarMotor ?? ((u: string) => liberarComfy(u));
      const ok = await f(url);
      if (ok === false) avisarRecursos("ComfyUI no confirmó la liberación de memoria (no responde o no hay motor); se continúa.");
    } catch (e) { avisarRecursos(`No se pudo liberar la memoria del motor (${(e as Error)?.message ?? e}); se continúa.`); }
  };
  const liberarAsistente = opciones.liberarAsistente ?? (async () => {
    const a = await ajustes();
    return (await import("../asistente/ollama.ts")).crearLiberadorOllama({ baseUrl: a.llmUrl, modelo: a.llmModelo })();
  });
  const arbitro = opciones.arbitro === false ? null : opciones.arbitro === "global" ? arbitroDelProceso(liberarMotor, liberarAsistente) : (opciones.arbitro ?? crearArbitro(liberarMotor, liberarAsistente));
  const medir = opciones.medirMemoria ?? (guardian ? async () => inventarioASnapshot(await guardian.medir()) : null);
  const ejecutoresCrudos = opciones.ejecutores?.({ datos, ajustes, motor: () => motor, rutaSubida: (o, id) => subidas.rutaDeDueno(o, id), plantilla: buscarPlantilla }) ?? {};
  const trabajos = crearTrabajos({
    almacen: almacenes.trabajos,
    ...(guardian ? { recursos: guardian } : {}),
    ...(arbitro ? {
      arbitro, clasificar: (tipo: string) => clasificarTipo(tipo), motorDe: opciones.motorDe ?? motorPorDefecto,
      ...(medir ? { recuperacion: { perfil: async () => (await ajustes()).perfil, medir, liberarMotor, ...(opciones.esperar ? { esperar: opciones.esperar } : {}),
        // Punto de progreso antes de liberar/reintentar tras un OOM: junto al manifiesto de etapas del trabajo (etapas/ejecutar.ts).
        guardarProgreso: async (p: import("../recursos/recuperacion.ts").PuntoProgreso) => {
          const t = await almacenes.trabajos.get(p.trabajoId);
          if (t) await registrarPuntoProgreso(join(datos, "salidas", t.ownerId, t.id), t.id, t.ownerId, p);
        } } } : {}),
    } : {}),
    dirSalidas: join(datos, "salidas"),
    ejecutores: Object.fromEntries(Object.entries(ejecutoresCrudos)
      .map(([tipo, ej]) => [tipo, modelosMultidisco.envolver(ej, tipo)])),
    // Al completarse, el resultado aparece en «Mis generaciones» (privado del dueño).
    alCompletar: async (t) => {
      const el = await compartir.crear({ id: t.ownerId, role: (await sesiones.obtener(t.ownerId))?.rol ?? "guest" }, {
        tipo: "generacion", nombre: t.titulo, etiquetas: [t.tipo], contenido: { trabajoId: t.id, tipo: t.tipo, salidas: t.salidas, parametros: t.parametros },
      });
      return el.id;
    },
  });

  // Carpetas vigiladas (automatizaciones locales): reglas por dueño + vigilante de disco. Arranca en `arrancar()` y se apaga con `detener()`.
  const carpetas = crearServicioCarpetas({
    datos, tabla, sesiones, subidas, trabajos, tiposTrabajo: () => Object.keys(ejecutoresCrudos),
    ...(opciones.carpetasVigiladas ? { opciones: opciones.carpetasVigiladas } : {}),
  });

  // Buscador de recursos en internet (solo administración; apagado hasta que se activa cada proveedor). `fetch` y la config son inyectables.
  // El gestor de descargas se pide de forma perezosa (paginas/modelos.ts importa este archivo: evita el ciclo) y solo tras confirmar.
  let yo: unknown = null;
  const buscador: Buscador = crearBuscador({
    fetch: opciones.buscador?.fetch ?? globalThis.fetch,
    config: crearConfigArchivo(join(datos, "buscador.json")),
    biblioteca: async () => (await tablaRecursos.list()).map((r) => ({ id: r.id, nombre: r.name ?? r.nombreArchivo ?? r.id, nombreArchivo: r.nombreArchivo ?? null, sha256: r.sha256Calculado ?? r.sha256 ?? null, clase: r.clase ?? null, familiaId: r.familiaId ?? null })),
    solicitarDescarga: async (pedido, ctx) => adaptarPedidoBuscador((await import("./paginas/modelos.ts")).gestorDescargas(yo as never), pedido, ctx),
    licencias: async () => null,
    ...(opciones.buscador?.proveedores ? { proveedores: opciones.buscador.proveedores } : {}),
  });

  /**
   * Baja completa de un usuario (solo administración): biblioteca compartida (borrar|reasignar lo privado), y además sus
   * trabajos y salidas, sus archivos subidos y sus conversaciones. «reasignar» pasa trabajos y subidas al admin que ejecuta
   * (moviendo sus carpetas); las conversaciones son personales y siempre se borran. Por último, la cuenta y sus sesiones.
   */
  async function eliminarUsuario(admin: Usuario, id: string, privados: "borrar" | "reasignar") {
    if (admin.rol !== "admin") throw Object.assign(new Error("Solo la administración puede eliminar usuarios."), { codigo: "prohibido" });
    if (admin.id === id) throw Object.assign(new Error("No puedes eliminar tu propia cuenta."), { codigo: "invalido" });
    if (!(await sesiones.obtener(id))) throw Object.assign(new Error("Usuario no encontrado."), { codigo: "no_encontrado" });
    const informe = await compartir.eliminarUsuario(actores(admin).compartir, id, { privados });
    const suyos = (await almacenes.trabajos.list()).filter((t) => t.ownerId === id);
    for (const t of suyos) if (t.estado === "en-cola" || t.estado === "ejecutando") await trabajos.cancelar({ id, rol: "guest" }, t.id).catch(() => {});
    if (privados === "borrar") {
      for (const t of suyos) await almacenes.trabajos.remove(t.id);
      await rm(join(datos, "salidas", id), { recursive: true, force: true });
      for (const f of await almacenes.subidas.list()) if (f.ownerId === id) await almacenes.subidas.remove(f.id);
      await rm(join(datos, "subidas", id), { recursive: true, force: true });
    } else {
      for (const [sub, tabla] of [["salidas", almacenes.trabajos], ["subidas", almacenes.subidas]] as const) {
        const de = join(datos, sub, id), a = join(datos, sub, admin.id);
        await mkdir(a, { recursive: true });
        for (const f of await (tabla as Almacen<{ id: string; ownerId: string }>).list()) {
          if (f.ownerId !== id) continue;
          // Salidas: una carpeta por trabajo; subidas: un archivo por id (con extensión).
          const nombre = sub === "salidas" ? f.id : `${f.id}.${(f as unknown as { ext: string }).ext}`;
          await rename(join(de, nombre), join(a, nombre)).catch(() => {});
          await (tabla as Almacen<{ id: string; ownerId: string }>).update(f.id, { ownerId: admin.id });
        }
        await rm(de, { recursive: true, force: true });
      }
    }
    let chats = 0;
    for (const c of await almacenes.chats.list()) if (c.ownerId === id) { await conversaciones.remove(actores(admin).chat, c.id).catch(() => {}); chats++; }
    // Flujos y biblioteca de Motion Graphics: personales, se borran siempre (también con «reasignar»).
    const motion = await limpiarMotionDeUsuario(datos, id);
    await carpetas.eliminarDeUsuario(id); // sus reglas de carpetas vigiladas (los archivos de sus carpetas no se tocan)
    await sesiones.eliminarUsuario(id);
    return { ...informe, trabajos: suyos.length, chats, flujosMotion: motion.flujos };
  }

  let ultimoArranque: { en: string; informe: InformeArranque } | null = null;
  /** Recuperación al arrancar. Idempotente: se puede llamar tras cada reinicio. */
  async function arrancar(): Promise<InformeArranque> {
    const temporales = (await limpiarTemporales(dirTablas)) + (await limpiarTemporales(join(datos, "workflows")));
    const informe: InformeArranque = {
      temporales,
      workflows: await workflows.recuperar(),
      compartir: await compartir.recuperar(),
      trabajos: await trabajos.recuperar(),
      chats: await conversaciones.recoverInterrupted(),
    };
    await sesiones.purgarCaducadas();
    void trabajos.iniciar();
    if (opciones.vigilarUbicaciones !== false) { modelosMultidisco.vigilante.iniciar(); void modelosMultidisco.vigilante.tick(); }
    if (opciones.carpetasVigiladas !== false) void carpetas.vigilante.iniciar(); // también procesa lo que llegó con la app cerrada
    ultimoArranque = { en: new Date().toISOString(), informe };
    return informe;
  }

  // `trabajos.detener()` (lo que ya llaman el arranque y las pruebas) apaga también el vigilante de carpetas: nada queda vivo.
  const trabajosConVigilante = { ...trabajos, async detener() { await carpetas.vigilante.detener(); await trabajos.detener(); } };
  const servicios = { buscador, datos, almacenes, ajustes, guardarAjustes, sesiones, compartir, workflows, conversaciones, dirAdjuntos, attachmentDir, motor, trabajos: trabajosConVigilante, carpetas, detener: () => trabajosConVigilante.detener(), subidas, eliminarUsuario, arrancar, buscarPlantilla, guardian, arbitro, avisosRecursos, modelosMultidisco, ubicaciones: modelosMultidisco.gestor, ultimoArranque: () => ultimoArranque };
  yo = servicios;
  return servicios;
}
export type { Almacen, Usuario };

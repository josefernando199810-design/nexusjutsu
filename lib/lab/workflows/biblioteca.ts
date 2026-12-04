// Biblioteca de workflows (Fase 6.8): almacenamiento versionado, deduplicación por hash canónico, búsqueda, clasificación y permisos.
// Qué hace: importa workflows (esta capa NUNCA los ejecuta ni instala nodos; la aplicación de laboratorio ejecuta como plantilla
// solo los activos compartidos por la administración o de administración: lib/lab/app/ejecutores/plantillas.ts), los valida con validar.ts, guarda cada versión como
// inmutable (archivo direccionado por hash + fila de versión) y aplica permisos por actor en cada operación.
// Al integrarse: `workflows` y `versiones` se respaldan con lib/store (list/get/insert/update/remove, ver crearAlmacenMemoria
// como doble) y `archivos` con una carpeta bajo la carpeta de datos (crearDirectorioArchivos). Esta capa es reutilizable por
// el inspector por lote de Codex (HTTP); aquí no hay interfaz ni rutas.
// Permisos: dueño y administración ven/modifican lo privado; lo compartido (ownerId null) lo ven todos y solo lo gestiona la
// administración; lo ajeno responde "no encontrado". Persistencia: ver "Persistencia a prueba de interrupciones" más abajo (intenciones + recuperar()).
// Sin verificar: varios procesos escribiendo a la vez (los cerrojos son de este proceso) ni Windows.
import { createHash, randomUUID } from "node:crypto";
import { link, mkdir, open, readdir, readFile, rm } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { analizarWorkflow, esObjeto, type Formato, type Limites, LIMITES_POR_DEFECTO } from "./formato.ts";
import { validarWorkflow, type EsquemaNodos, type Informe } from "./validar.ts";

export type Actor = { id: string; role: "admin" | "user" };
export type Fila = { id: string; [clave: string]: unknown };
export type Almacen<T extends Fila> = {
  list(): Promise<T[]>;
  get(id: string): Promise<T | null>;
  insert(item: Omit<T, "id">): Promise<T>;
  update(id: string, patch: Partial<Omit<T, "id">>): Promise<T | null>;
  remove(id: string): Promise<boolean>;
};
export type Archivos = {
  escribir(nombre: string, texto: string): Promise<void>;
  leer(nombre: string): Promise<string | null>;
  borrar(nombre: string): Promise<void>;
  listar?(): Promise<string[]>; // opcional: permite a recuperar() borrar archivos huérfanos
};

export type TipoWorkflow = "imagen" | "video" | "edicion" | "utilidad";
export type Origen = "privado" | "externo";
export type Visibilidad = "privado" | "compartido";
export type ResumenValidacion = { valido: boolean; requiereConversion: boolean; errores: number; advertencias: number; nodosFaltantes: string[]; validadoConEsquema: boolean };

export type WorkflowFila = {
  id: string;
  nombre: string;
  descripcion: string;
  etiquetas: string[];
  origen: Origen;
  procedencia: string | null; // obligatoria si origen = externo (URL, autor, archivo…); texto informativo, nunca se descarga
  ownerId: string | null; // null = compartido gestionado por la administración
  visibilidad: Visibilidad;
  activo: boolean;
  herramienta: string | null;
  tipo: TipoWorkflow;
  formato: Formato;
  versionActual: number;
  hashActual: string;
  nodos: string[];
  modelos: string[];
  validacion: ResumenValidacion;
  createdAt: string;
  updatedAt: string;
  estado?: EstadoWorkflow; // ausente = "listo" (filas guardadas antes de la persistencia a prueba de interrupciones)
  intencion?: Intencion | null; // operación de varias escrituras en curso; ver recuperar()
};
export type VersionFila = { id: string; workflowId: string; numero: number; hash: string; archivo: string; nota: string; creadaPor: string; restauradaDe: number | null; validacion: ResumenValidacion; createdAt: string };

export type Dependencias = {
  workflows: Almacen<WorkflowFila>;
  versiones: Almacen<VersionFila>;
  archivos: Archivos;
  esquema?: () => EsquemaNodos | undefined;
  limites?: Limites;
  ahora?: () => Date;
};

export class ErrorBiblioteca extends Error {
  codigo: "no_encontrado" | "prohibido" | "invalido" | "sin_cambios";
  constructor(codigo: ErrorBiblioteca["codigo"], mensaje: string) {
    super(mensaje);
    this.name = "ErrorBiblioteca";
    this.codigo = codigo;
  }
}
const NO_ENCONTRADO = () => new ErrorBiblioteca("no_encontrado", "Workflow no encontrado.");
const TIPOS: TipoWorkflow[] = ["imagen", "video", "edicion", "utilidad"];

// --- Hash canónico ---------------------------------------------------------------------------------------------
const CAMPOS_DE_INTERFAZ_NODO = new Set(["pos", "size", "flags", "order"]);
const CAMPOS_DE_INTERFAZ_RAIZ = new Set(["extra", "version", "groups"]);

function canonico(valor: unknown): unknown {
  if (Array.isArray(valor)) return valor.map(canonico);
  if (esObjeto(valor)) return Object.fromEntries(Object.keys(valor).sort().map((k) => [k, canonico(valor[k])]));
  return valor;
}

// JSON con claves ordenadas. En formato visual se ignoran posiciones/tamaños/orden de la interfaz y metadatos de lienzo.
export function canonicalHash(json: unknown, formato: Formato): string {
  let base = json;
  if (formato === "visual" && esObjeto(json)) {
    const raiz: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(json)) if (!CAMPOS_DE_INTERFAZ_RAIZ.has(k)) raiz[k] = v;
    if (Array.isArray(raiz.nodes)) {
      raiz.nodes = raiz.nodes.map((n) => (esObjeto(n) ? Object.fromEntries(Object.entries(n).filter(([k]) => !CAMPOS_DE_INTERFAZ_NODO.has(k))) : n));
    }
    base = raiz;
  }
  return createHash("sha256").update(JSON.stringify(canonico(base))).digest("hex");
}

// --- Dobles/ayudas de almacenamiento ---------------------------------------------------------------------------
export function crearAlmacenMemoria<T extends Fila>(): Almacen<T> {
  const filas: T[] = [];
  let contador = 0;
  return {
    async list() { return filas.map((f) => structuredClone(f)); },
    async get(id) { const f = filas.find((x) => x.id === id); return f ? structuredClone(f) : null; },
    async insert(item) { const fila = { ...structuredClone(item), id: `m${++contador}` } as T; filas.push(fila); return structuredClone(fila); },
    async update(id, patch) {
      const i = filas.findIndex((x) => x.id === id);
      if (i === -1) return null;
      filas[i] = { ...filas[i], ...structuredClone(patch), id } as T;
      return structuredClone(filas[i]);
    },
    async remove(id) { const i = filas.findIndex((x) => x.id === id); if (i === -1) return false; filas.splice(i, 1); return true; },
  };
}

const NOMBRE_ARCHIVO = /^[a-f0-9]{64}\.json$/;
// Archivos direccionados por hash dentro de una raíz; cualquier otro nombre se rechaza (sin rutas ni "..").
export function crearDirectorioArchivos(raiz: string): Archivos {
  const base = resolve(raiz);
  const ruta = (nombre: string) => {
    if (!NOMBRE_ARCHIVO.test(nombre)) throw new Error("Nombre de archivo de workflow no válido.");
    const completa = resolve(join(base, nombre));
    if (!completa.startsWith(base + sep)) throw new Error("Ruta fuera del directorio permitido.");
    return completa;
  };
  return {
    async escribir(nombre, texto) {
      const destino = ruta(nombre);
      await mkdir(base, { recursive: true });
      const temporal = `${destino}.${randomUUID()}.tmp`;
      try {
        const f = await open(temporal, "wx");
        try { await f.writeFile(texto); await f.sync(); } finally { await f.close(); }
        // link falla si el destino existe: nunca se sobrescribe un archivo ya guardado (está direccionado por contenido).
        try { await link(temporal, destino); } catch (e) { if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e; }
      } finally { await rm(temporal, { force: true }).catch(() => {}); }
    },
    async leer(nombre) {
      try { return await readFile(ruta(nombre), "utf8"); } catch (e) { if ((e as NodeJS.ErrnoException).code === "ENOENT") return null; throw e; }
    },
    async borrar(nombre) { await rm(ruta(nombre), { force: true }); },
    async listar() {
      try { return (await readdir(base)).filter((n) => NOMBRE_ARCHIVO.test(n)); } catch (e) { if ((e as NodeJS.ErrnoException).code === "ENOENT") return []; throw e; }
    },
  };
}

// --- Biblioteca ------------------------------------------------------------------------------------------------
export type EntradaImportar = {
  contenido: string | unknown;
  nombre: string;
  descripcion?: string;
  etiquetas?: string[];
  origen?: Origen;
  procedencia?: string;
  herramienta?: string | null;
  tipo?: TipoWorkflow;
  visibilidad?: Visibilidad; // "compartido" solo lo puede pedir la administración
};
export type Filtro = { texto?: string; etiquetas?: string[]; nodo?: string; modelo?: string; tipo?: TipoWorkflow; herramienta?: string; origen?: Origen; activo?: boolean };
export type ResultadoImportar = { workflow: WorkflowFila; duplicado: boolean; informe: Informe };

function limpiarEtiquetas(etiquetas: unknown): string[] {
  if (!Array.isArray(etiquetas)) return [];
  return [...new Set(etiquetas.filter((e): e is string => typeof e === "string").map((e) => e.trim().toLowerCase()).filter((e) => e && e.length <= 40))].slice(0, 30);
}
function resumen(informe: Informe, conEsquema: boolean): ResumenValidacion {
  return {
    valido: informe.valido,
    requiereConversion: informe.requiereConversion,
    errores: informe.incidencias.filter((i) => i.nivel === "error").length,
    advertencias: informe.incidencias.filter((i) => i.nivel === "advertencia").length,
    nodosFaltantes: informe.dependencias.nodosFaltantes,
    validadoConEsquema: conEsquema,
  };
}

// --- Persistencia a prueba de interrupciones ---------------------------------------------------------------------
// Los dos almacenes (workflows y versiones) y la carpeta de archivos no comparten transacción: cada escritura es atómica
// por sí sola (lib/store escribe temporal + rename), pero una interrupción ENTRE dos escrituras podía dejar un workflow
// sin versión (hallazgo de Codex). Ahora toda operación de varias escrituras sigue un orden fijo y deja en la fila del
// workflow una INTENCIÓN escrita de una sola vez, de modo que `recuperar()` (al arrancar) o el primer acceso a ese
// workflow pueden terminarla (rodar hacia delante) o descartarla sin que nunca se vea un estado intermedio:
//   importar:   1 archivo (por contenido, idempotente) -> 2 fila con estado "pendiente" + intención -> 3 fila de versión 1
//               -> 4 estado "listo". Un "pendiente" nunca se lista ni se lee.
//   versionar:  1 archivo -> 2 intención en la fila (número, hash, archivo, derivados) -> 3 fila de versión -> 4 aplicar.
//   eliminar:   1 estado "eliminando" (oculto) -> 2 borrar versiones -> 3 borrar fila -> 4 archivos sin referencia.
// Filas antiguas sin `estado` se tratan como "listo"; si no tienen ninguna versión se marcan "danado" (no se borran
// datos del usuario: el dueño o la administración deciden). Las operaciones sobre un mismo workflow se serializan en
// el proceso (cerrojo por id) para que dos guardados simultáneos no obtengan el mismo número de versión.
export type EstadoWorkflow = "pendiente" | "listo" | "eliminando" | "danado";
export type Intencion = {
  tipo: "importar" | "version";
  numero: number;
  hash: string;
  archivo: string;
  nota: string;
  creadaPor: string;
  restauradaDe: number | null;
  validacion: ResumenValidacion;
  derivados: Pick<WorkflowFila, "formato" | "hashActual" | "nodos" | "modelos" | "validacion">;
  activo: boolean;
  createdAt: string;
};
export type InformeRecuperacion = {
  completados: string[]; // intenciones terminadas hacia delante (id de workflow)
  descartados: string[]; // importaciones pendientes cuyo archivo no llegó a escribirse (nunca fueron visibles)
  eliminados: string[]; // eliminaciones a medias terminadas
  danados: string[]; // filas sin ninguna versión que no se pueden reconstruir
  versionesHuerfanas: number;
  versionesDuplicadas: number;
  archivosHuerfanos: number;
};

function crearCerrojos() {
  const colas = new Map<string, Promise<unknown>>();
  return async function conCerrojo<T>(clave: string, tarea: () => Promise<T>): Promise<T> {
    const previa = colas.get(clave) ?? Promise.resolve();
    const actual = previa.then(tarea, tarea);
    const cola = actual.catch(() => {});
    colas.set(clave, cola);
    try { return await actual; } finally { if (colas.get(clave) === cola) colas.delete(clave); }
  };
}

export function crearBiblioteca(deps: Dependencias) {
  const limites = deps.limites ?? LIMITES_POR_DEFECTO;
  const ahora = () => (deps.ahora ?? (() => new Date()))().toISOString();
  const conCerrojo = crearCerrojos();
  const GLOBAL = "\u0000importar"; // las importaciones comparten cerrojo para que la deduplicación no tenga carreras

  const estadoDe = (w: WorkflowFila): EstadoWorkflow => w.estado ?? "listo";
  const visible = (w: WorkflowFila) => estadoDe(w) === "listo" || estadoDe(w) === "danado";
  const puedeVer = (actor: Actor, w: WorkflowFila) => visible(w) && (actor.role === "admin" || w.ownerId === actor.id || (w.ownerId === null && w.visibilidad === "compartido"));
  const puedeGestionar = (actor: Actor, w: WorkflowFila) => actor.role === "admin" || (w.ownerId !== null && w.ownerId === actor.id);
  const versionesDe = async (id: string) => (await deps.versiones.list()).filter((v) => v.workflowId === id);

  // Termina o descarta lo que una interrupción dejó a medias en UN workflow. Idempotente: puede volver a interrumpirse.
  async function sanear(id: string, informe?: InformeRecuperacion): Promise<WorkflowFila | null> {
    const w = await deps.workflows.get(id);
    if (!w) {
      for (const v of await versionesDe(id)) { await deps.versiones.remove(v.id); if (informe) informe.versionesHuerfanas++; }
      return null;
    }
    if (estadoDe(w) === "eliminando") {
      for (const v of await versionesDe(id)) await deps.versiones.remove(v.id);
      await deps.workflows.remove(id);
      informe?.eliminados.push(id);
      return null;
    }
    let versiones = await versionesDe(id);
    // Duplicados exactos de número (solo posibles con datos antiguos o escrituras externas): se conserva el más antiguo.
    const vistos = new Map<number, VersionFila>();
    for (const v of [...versiones].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))) {
      if (vistos.has(v.numero)) { await deps.versiones.remove(v.id); if (informe) informe.versionesDuplicadas++; } else vistos.set(v.numero, v);
    }
    versiones = [...vistos.values()];
    const intento = w.intencion ?? null;
    if (intento) {
      let fila = versiones.find((v) => v.numero === intento.numero);
      if (!fila) {
        const texto = await deps.archivos.leer(intento.archivo);
        if (texto === null) {
          // El archivo no llegó al disco: no hay nada que completar.
          if (intento.tipo === "importar") { await deps.workflows.remove(id); informe?.descartados.push(id); return null; }
          const limpia = (await deps.workflows.update(id, { intencion: null }))!;
          informe?.descartados.push(id);
          return limpia;
        }
        fila = await deps.versiones.insert({ workflowId: id, numero: intento.numero, hash: intento.hash, archivo: intento.archivo, nota: intento.nota, creadaPor: intento.creadaPor, restauradaDe: intento.restauradaDe, validacion: intento.validacion, createdAt: intento.createdAt });
      }
      const hecho = (await deps.workflows.update(id, { ...intento.derivados, versionActual: intento.numero, activo: intento.activo, updatedAt: intento.createdAt, estado: "listo", intencion: null }))!;
      informe?.completados.push(id);
      return hecho;
    }
    if (estadoDe(w) === "pendiente") { await deps.workflows.remove(id); informe?.descartados.push(id); return null; }
    if (!versiones.some((v) => v.numero === w.versionActual)) {
      if (estadoDe(w) !== "danado") { await deps.workflows.update(id, { estado: "danado", activo: false }); informe?.danados.push(id); }
      return (await deps.workflows.get(id))!;
    }
    return w;
  }

  async function cargar(actor: Actor, id: string, gestionar: boolean): Promise<WorkflowFila> {
    let w = await deps.workflows.get(id);
    if (w && (w.intencion || estadoDe(w) !== "listo")) w = await sanear(id);
    if (!w || !puedeVer(actor, w)) throw NO_ENCONTRADO();
    if (gestionar && !puedeGestionar(actor, w)) throw new ErrorBiblioteca("prohibido", "Este workflow compartido solo lo puede modificar la administración.");
    return w;
  }
  const exigirListo = (w: WorkflowFila) => {
    if (estadoDe(w) === "danado") throw new ErrorBiblioteca("invalido", "Este workflow quedó incompleto por una interrupción y no tiene versiones; solo se puede eliminar o volver a importar.");
  };

  function preparar(contenido: unknown) {
    const analisis = analizarWorkflow(contenido, limites);
    if (!analisis.ok) throw new ErrorBiblioteca("invalido", analisis.error);
    const esquema = deps.esquema?.();
    const informe = validarWorkflow(analisis.valor, esquema);
    return { valor: analisis.valor, formato: analisis.formato, informe, hash: canonicalHash(analisis.valor, analisis.formato), conEsquema: !!esquema };
  }

  // Paso 1 común: el archivo se nombra por el sha256 de los bytes exactos (no por el hash canónico, que ignora
  // extra/groups/etc.), así dos usuarios con el mismo hash canónico y contenido distinto nunca comparten ni pisan archivo.
  async function guardarArchivo(p: ReturnType<typeof preparar>): Promise<string> {
    const texto = JSON.stringify(p.valor);
    const archivo = `${createHash("sha256").update(texto, "utf8").digest("hex")}.json`;
    const previo = await deps.archivos.leer(archivo);
    if (previo === null) await deps.archivos.escribir(archivo, texto);
    else if (previo !== texto) throw new ErrorBiblioteca("invalido", "Conflicto al guardar el archivo de la versión.");
    return archivo;
  }

  const datosDerivados = (p: ReturnType<typeof preparar>) => ({
    formato: p.formato,
    hashActual: p.hash,
    nodos: p.informe.dependencias.clases,
    modelos: [...p.informe.dependencias.modelos, ...p.informe.dependencias.loras].map((d) => d.nombre),
    validacion: resumen(p.informe, p.conEsquema),
  });

  function intencion(tipo: Intencion["tipo"], numero: number, p: ReturnType<typeof preparar>, archivo: string, actor: Actor, nota: string, restauradaDe: number | null, activo: boolean): Intencion {
    return { tipo, numero, hash: p.hash, archivo, nota, creadaPor: actor.id, restauradaDe, validacion: resumen(p.informe, p.conEsquema), derivados: datosDerivados(p), activo, createdAt: ahora() };
  }

  // Pasos 2-4 de una versión nueva sobre un workflow "listo" (bajo su cerrojo).
  async function nuevaVersion(w: WorkflowFila, p: ReturnType<typeof preparar>, actor: Actor, nota: string, restauradaDe: number | null) {
    const archivo = await guardarArchivo(p);
    const numero = (await versionesDe(w.id)).reduce((m, v) => Math.max(m, v.numero), 0) + 1;
    const activo = p.informe.valido && !p.informe.requiereConversion ? w.activo : false;
    const i = intencion("version", numero, p, archivo, actor, nota, restauradaDe, activo);
    await deps.workflows.update(w.id, { intencion: i });
    const version = await deps.versiones.insert({ workflowId: w.id, numero, hash: i.hash, archivo, nota, creadaPor: actor.id, restauradaDe, validacion: i.validacion, createdAt: i.createdAt });
    const workflow = (await deps.workflows.update(w.id, { ...i.derivados, versionActual: numero, activo, updatedAt: i.createdAt, intencion: null }))!;
    return { workflow, version };
  }

  return {
    // Recorre todo y termina o descarta lo que dejó una interrupción. Llamar al arrancar (antes de servir peticiones).
    async recuperar(): Promise<InformeRecuperacion> {
      const informe: InformeRecuperacion = { completados: [], descartados: [], eliminados: [], danados: [], versionesHuerfanas: 0, versionesDuplicadas: 0, archivosHuerfanos: 0 };
      const ids = new Set([...(await deps.workflows.list()).map((w) => w.id), ...(await deps.versiones.list()).map((v) => v.workflowId)]);
      for (const id of ids) await conCerrojo(id, () => sanear(id, informe));
      if (deps.archivos.listar) {
        // Archivos sin versión que los use ni intención pendiente que los vaya a usar (p. ej. corte tras el paso 1).
        const usados = new Set((await deps.versiones.list()).map((v) => v.archivo));
        for (const w of await deps.workflows.list()) if (w.intencion) usados.add(w.intencion.archivo);
        for (const nombre of await deps.archivos.listar()) if (!usados.has(nombre)) { await deps.archivos.borrar(nombre); informe.archivosHuerfanos++; }
      }
      return informe;
    },

    // Importa y guarda como versión 1. Si el mismo dueño ya tiene un workflow con el mismo hash (en cualquier versión), devuelve ese.
    async importar(actor: Actor, entrada: EntradaImportar): Promise<ResultadoImportar> {
      const nombre = String(entrada.nombre ?? "").trim();
      if (!nombre || nombre.length > 120) throw new ErrorBiblioteca("invalido", "El nombre es obligatorio (máximo 120 caracteres).");
      const origen: Origen = entrada.origen ?? "privado";
      if (origen !== "privado" && origen !== "externo") throw new ErrorBiblioteca("invalido", "Origen no válido.");
      const procedencia = entrada.procedencia?.trim() || null;
      if (origen === "externo" && !procedencia) throw new ErrorBiblioteca("invalido", "Un workflow externo necesita indicar su procedencia.");
      if (entrada.tipo && !TIPOS.includes(entrada.tipo)) throw new ErrorBiblioteca("invalido", "Tipo de workflow no válido.");
      const visibilidad = entrada.visibilidad ?? "privado";
      if (visibilidad === "compartido" && actor.role !== "admin") throw new ErrorBiblioteca("prohibido", "Solo la administración puede crear workflows compartidos.");

      const p = preparar(entrada.contenido);
      const ownerId = visibilidad === "compartido" ? null : actor.id;
      return conCerrojo(GLOBAL, async () => {
        const filas = (await deps.workflows.list()).filter((w) => estadoDe(w) === "listo");
        const versiones = await deps.versiones.list();
        const propios = new Set(filas.filter((w) => w.ownerId === ownerId).map((w) => w.id));
        const repetida = versiones.find((v) => v.hash === p.hash && propios.has(v.workflowId));
        if (repetida) {
          const existente = filas.find((w) => w.id === repetida.workflowId)!;
          return { workflow: existente, duplicado: true, informe: p.informe };
        }
        const archivo = await guardarArchivo(p); // 1
        const ahoraIso = ahora();
        const i = intencion("importar", 1, p, archivo, actor, "Importación", null, false);
        const w = await deps.workflows.insert({ // 2
          nombre, descripcion: (entrada.descripcion ?? "").slice(0, 1000), etiquetas: limpiarEtiquetas(entrada.etiquetas), origen, procedencia, ownerId, visibilidad,
          activo: false, herramienta: entrada.herramienta ?? null, tipo: entrada.tipo ?? "utilidad", versionActual: 1, ...datosDerivados(p), createdAt: ahoraIso, updatedAt: ahoraIso,
          estado: "pendiente", intencion: i,
        });
        return conCerrojo(w.id, async () => {
          await deps.versiones.insert({ workflowId: w.id, numero: 1, hash: p.hash, archivo, nota: i.nota, creadaPor: actor.id, restauradaDe: null, validacion: i.validacion, createdAt: i.createdAt }); // 3
          const listo = (await deps.workflows.update(w.id, { estado: "listo", intencion: null }))!; // 4
          return { workflow: listo, duplicado: false, informe: p.informe };
        });
      });
    },

    async obtener(actor: Actor, id: string): Promise<WorkflowFila> {
      return conCerrojo(id, () => cargar(actor, id, false));
    },

    async listar(actor: Actor): Promise<WorkflowFila[]> {
      // Sin intenciones a medias: una fila con intención muestra el estado anterior (aún consistente) hasta sanearse.
      return (await deps.workflows.list()).filter((w) => puedeVer(actor, w));
    },

    async buscar(actor: Actor, filtro: Filtro = {}): Promise<WorkflowFila[]> {
      const texto = filtro.texto?.trim().toLowerCase();
      const etiquetas = limpiarEtiquetas(filtro.etiquetas);
      const nodo = filtro.nodo?.toLowerCase();
      const modelo = filtro.modelo?.toLowerCase();
      return (await this.listar(actor)).filter((w) =>
        (!texto || w.nombre.toLowerCase().includes(texto) || w.descripcion.toLowerCase().includes(texto)) &&
        etiquetas.every((e) => w.etiquetas.includes(e)) &&
        (!nodo || w.nodos.some((n) => n.toLowerCase().includes(nodo))) &&
        (!modelo || w.modelos.some((m) => m.toLowerCase().includes(modelo))) &&
        (!filtro.tipo || w.tipo === filtro.tipo) && (!filtro.herramienta || w.herramienta === filtro.herramienta) &&
        (!filtro.origen || w.origen === filtro.origen) && (filtro.activo === undefined || w.activo === filtro.activo));
    },

    async versiones(actor: Actor, id: string): Promise<VersionFila[]> {
      return conCerrojo(id, async () => {
        await cargar(actor, id, false);
        return (await versionesDe(id)).sort((a, b) => a.numero - b.numero);
      });
    },

    async leerContenido(actor: Actor, id: string, numero?: number): Promise<unknown> {
      return conCerrojo(id, async () => {
        const w = await cargar(actor, id, false);
        exigirListo(w);
        const version = (await versionesDe(id)).find((v) => v.numero === (numero ?? w.versionActual));
        if (!version) throw NO_ENCONTRADO();
        const texto = await deps.archivos.leer(version.archivo);
        if (texto === null) throw new ErrorBiblioteca("no_encontrado", "No se encuentra el archivo de esa versión.");
        const analisis = analizarWorkflow(texto, limites);
        if (!analisis.ok) throw new ErrorBiblioteca("invalido", analisis.error);
        return analisis.valor;
      });
    },

    // Cada cambio crea una versión nueva; las anteriores no se tocan. Si el contenido canónico no cambia, no crea nada.
    async guardarVersion(actor: Actor, id: string, contenido: string | unknown, nota = ""): Promise<{ workflow: WorkflowFila; version: VersionFila; informe: Informe }> {
      return conCerrojo(id, async () => {
        const w = await cargar(actor, id, true);
        exigirListo(w);
        const p = preparar(contenido);
        if (p.hash === w.hashActual) throw new ErrorBiblioteca("sin_cambios", "El contenido es idéntico a la versión actual.");
        const r = await nuevaVersion(w, p, actor, nota.slice(0, 500), null);
        return { ...r, informe: p.informe };
      });
    },

    // Restaurar crea una versión NUEVA con el contenido de la antigua (el historial no se reescribe).
    async restaurar(actor: Actor, id: string, numero: number): Promise<{ workflow: WorkflowFila; version: VersionFila }> {
      return conCerrojo(id, async () => {
        const w = await cargar(actor, id, true);
        exigirListo(w);
        const origen = (await versionesDe(id)).find((v) => v.numero === numero);
        if (!origen) throw new ErrorBiblioteca("no_encontrado", "Esa versión no existe.");
        if (origen.hash === w.hashActual) throw new ErrorBiblioteca("sin_cambios", "Esa versión ya es la actual.");
        const texto = await deps.archivos.leer(origen.archivo);
        if (texto === null) throw new ErrorBiblioteca("no_encontrado", "No se encuentra el archivo de esa versión.");
        return nuevaVersion(w, preparar(texto), actor, `Restaurada la versión ${numero}`, numero);
      });
    },

    async clasificar(actor: Actor, id: string, datos: { herramienta?: string | null; tipo?: TipoWorkflow; etiquetas?: string[]; nombre?: string; descripcion?: string }): Promise<WorkflowFila> {
      return conCerrojo(id, async () => {
        await cargar(actor, id, true);
        if (datos.tipo !== undefined && !TIPOS.includes(datos.tipo)) throw new ErrorBiblioteca("invalido", "Tipo de workflow no válido.");
        const parche: Partial<Omit<WorkflowFila, "id">> = { updatedAt: ahora() };
        if (datos.herramienta !== undefined) parche.herramienta = datos.herramienta;
        if (datos.tipo !== undefined) parche.tipo = datos.tipo;
        if (datos.etiquetas !== undefined) parche.etiquetas = limpiarEtiquetas(datos.etiquetas);
        if (datos.descripcion !== undefined) parche.descripcion = datos.descripcion.slice(0, 1000);
        if (datos.nombre !== undefined) {
          const n = datos.nombre.trim();
          if (!n || n.length > 120) throw new ErrorBiblioteca("invalido", "El nombre es obligatorio (máximo 120 caracteres).");
          parche.nombre = n;
        }
        return (await deps.workflows.update(id, parche))!;
      });
    },

    // Solo se puede activar un workflow API sin errores de validación (el visual primero debe convertirse).
    async activar(actor: Actor, id: string, activo: boolean): Promise<WorkflowFila> {
      return conCerrojo(id, async () => {
        const w = await cargar(actor, id, true);
        if (activo) exigirListo(w);
        if (activo && (w.validacion.requiereConversion || !w.validacion.valido)) {
          throw new ErrorBiblioteca("invalido", w.validacion.requiereConversion ? "Requiere conversión a formato API antes de activarse." : "No se puede activar: la validación tiene errores.");
        }
        return (await deps.workflows.update(id, { activo, updatedAt: ahora() }))!;
      });
    },

    // Solo la administración cambia la visibilidad; compartir lo deja sin dueño (gestionado por la administración).
    async cambiarVisibilidad(actor: Actor, id: string, visibilidad: Visibilidad): Promise<WorkflowFila> {
      return conCerrojo(id, async () => {
        const w = await cargar(actor, id, true);
        if (actor.role !== "admin") throw new ErrorBiblioteca("prohibido", "Solo la administración gestiona los workflows compartidos.");
        return (await deps.workflows.update(id, { visibilidad, ownerId: visibilidad === "compartido" ? null : w.ownerId ?? actor.id, updatedAt: ahora() }))!;
      });
    },

    async eliminar(actor: Actor, id: string): Promise<void> {
      await conCerrojo(id, async () => {
        await cargar(actor, id, true);
        const archivos = new Set((await versionesDe(id)).map((v) => v.archivo));
        await deps.workflows.update(id, { estado: "eliminando" }); // 1: deja de verse desde ya
        for (const v of await versionesDe(id)) await deps.versiones.remove(v.id); // 2
        await deps.workflows.remove(id); // 3
        const restantes = new Set((await deps.versiones.list()).map((v) => v.archivo));
        for (const w of await deps.workflows.list()) if (w.intencion) restantes.add(w.intencion.archivo);
        for (const archivo of archivos) if (!restantes.has(archivo)) await deps.archivos.borrar(archivo); // 4
      });
    },
  };
}
export type Biblioteca = ReturnType<typeof crearBiblioteca>;

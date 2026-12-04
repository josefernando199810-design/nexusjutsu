// Carpetas vigiladas — el vigilante. Una sola instancia por servicios; todo inyectado (almacenes, permisos, importar, encolar).
// Cómo trabaja:
//  - Sondeo periódico (`sondeoMs`) de cada regla activa + `fs.watch` como acelerador con anti-rebote (en discos de red o extraíbles de
//    Windows fs.watch puede no avisar: el sondeo es la garantía). Un `tick()` también se puede pedir a mano (pruebas, pantalla).
//  - Solo archivos regulares del PRIMER nivel de la carpeta (no recursivo); enlaces simbólicos, directorios, temporales (.part, ~$…),
//    ocultos y extensiones no elegidas se ignoran. «Estable» = mismo tamaño y fecha en N comprobaciones seguidas, durante `antiReboteMs`, y
//    legible (un archivo bloqueado por otro programa no se toca todavía), sin compañeros temporales (`.part`, `.crdownload`, `~$...`) y, en vídeo/audio, con un contenedor que ffprobe lea (si falla varias veces: «error» con motivo).
//  - Sin duplicados: registro persistente por ruta+tamaño+fecha y por sha256 (el mismo contenido en otra ruta no se vuelve a procesar).
//  - Al arrancar procesa lo que llegó con la app cerrada (la primera pasada ve esos archivos como cualquier otro).
//  - Carpeta que desaparece (disco desconectado) → estado «desconectada» con UN aviso (no bucle de errores); al volver, se retoma sola.
//  - Si la regla lo pide, al TERMINAR el trabajo mueve el archivo a «procesados» o «errores» (nunca sobrescribe ni borra).
//  - `detener()` cierra watchers, temporizadores y espera las pasadas en curso: no deja nada vivo.
import { watch, type FSWatcher } from "node:fs";
import { lstat, readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { Almacen } from "../app/nucleo/almacen.ts";
import { comprobarAperturaExclusiva, ErrorArchivoInestable, extensionDe, motivoIgnorado, moverSinSobrescribir, tieneCompaneroTemporal } from "./ficheros.ts";
import type { ResultadoCarpeta } from "./permisos.ts";
import type { EstadoProcesado, EstadoRegla, EventoCarpeta, ProcesadoCarpeta, ReglaCarpeta, TipoEvento } from "./reglas.ts";

export type OpcionesVigilante = {
  sondeoMs: number; antiReboteMs: number; comprobacionesEstable: number; usarFsWatch: boolean; ahora: () => number; maxEventosPorRegla: number;
  /** Veces que ffprobe (o la validación inyectada) puede fallar -«aún no estable»- antes de dar el archivo por erróneo. */
  intentosValidacion: number;
};
export const OPCIONES_POR_DEFECTO: OpcionesVigilante = { sondeoMs: 3000, antiReboteMs: 1000, comprobacionesEstable: 2, usarFsWatch: true, ahora: Date.now, maxEventosPorRegla: 100, intentosValidacion: 3 };

export type EntradaImportada = { sha256: string; entrada: Record<string, unknown> };
export type EstadoTrabajoCarpeta = { estado: "en-curso" | "completado" | "fallido"; mensaje?: string };
export type DepsVigilante = {
  reglas: Almacen<ReglaCarpeta>; eventos: Almacen<EventoCarpeta>; procesados: Almacen<ProcesadoCarpeta>;
  /** Comprueba que el dueño sigue pudiendo vigilar esa carpeta y devuelve su ruta real. */
  permitir(regla: ReglaCarpeta): Promise<ResultadoCarpeta>;
  /** Validación previa al encolado (vídeo/audio: ffprobe lee el contenedor). Sin ella solo cuentan la estabilidad y los temporales. */
  validarArchivo?(regla: ReglaCarpeta, ruta: string, nombre: string): Promise<{ ok: true } | { ok: false; motivo: string }>;
  /** Copia (o registra como subida) el archivo detectado como entrada del trabajo; lanza ErrorArchivoInestable si aún no se puede leer. */
  importar(regla: ReglaCarpeta, ruta: string, nombre: string): Promise<EntradaImportada>;
  descartar(regla: ReglaCarpeta, entrada: Record<string, unknown>): Promise<void>;
  encolar(regla: ReglaCarpeta, entrada: Record<string, unknown>, nombre: string): Promise<{ trabajoId: string }>;
  estadoTrabajo(regla: ReglaCarpeta, trabajoId: string): Promise<EstadoTrabajoCarpeta>;
};

type Obs = { bytes: number; mtimeMs: number; desde: number; iguales: number; fallos: number };
type Rt = {
  estado: EstadoRegla; motivo: string | null; watcher: FSWatcher | null; carpetaWatch: string | null; obs: Map<string, Obs>; avisados: Set<string>;
  marcas: number[]; limiteAvisadoEn: number; debounce: ReturnType<typeof setTimeout> | null; escaneando: Promise<void> | null;
  ultimoEscaneo: string | null; nEventos: number | null; primerEstado: boolean;
};
type Indice = { claves: Map<string, ProcesadoCarpeta>; shas: Set<string> };

export function crearVigilante(deps: DepsVigilante, opciones: Partial<OpcionesVigilante> = {}) {
  const o: OpcionesVigilante = { ...OPCIONES_POR_DEFECTO, ...opciones };
  const rts = new Map<string, Rt>();
  const indices = new Map<string, Indice>();
  const bajas = new Set<string>();
  let detenido = true;
  let temporizador: ReturnType<typeof setInterval> | null = null;
  let tickEnCurso: Promise<void> | null = null;
  const iso = () => new Date(o.ahora()).toISOString();

  function rtDe(id: string): Rt {
    let rt = rts.get(id);
    if (!rt) { rt = { estado: "pausada", motivo: null, watcher: null, carpetaWatch: null, obs: new Map(), avisados: new Set(), marcas: [], limiteAvisadoEn: 0, debounce: null, escaneando: null, ultimoEscaneo: null, nEventos: null, primerEstado: true }; rts.set(id, rt); }
    return rt;
  }
  function cerrarWatch(rt: Rt) {
    if (rt.debounce) { clearTimeout(rt.debounce); rt.debounce = null; }
    if (rt.watcher) { try { rt.watcher.close(); } catch { /* ya cerrado */ } rt.watcher = null; rt.carpetaWatch = null; }
  }

  async function registrar(r: ReglaCarpeta, tipo: TipoEvento, archivo: string, mensaje: string, trabajoId: string | null = null) {
    const rt = rtDe(r.id);
    if (bajas.has(r.id)) return;
    try {
      await deps.eventos.insert({ id: `ev-${o.ahora().toString(36)}-${randomUUID().slice(0, 8)}`, reglaId: r.id, ownerId: r.ownerId, en: iso(), tipo, archivo: archivo.slice(0, 200), mensaje: mensaje.slice(0, 500), trabajoId });
      rt.nEventos = (rt.nEventos ?? (await deps.eventos.list()).filter((e) => e.reglaId === r.id).length - 1) + 1;
      if (rt.nEventos > o.maxEventosPorRegla + 25) {
        const propios = (await deps.eventos.list()).filter((e) => e.reglaId === r.id).sort((a, b) => a.en.localeCompare(b.en) || a.id.localeCompare(b.id));
        for (const e of propios.slice(0, propios.length - o.maxEventosPorRegla)) await deps.eventos.remove(e.id);
        rt.nEventos = Math.min(propios.length, o.maxEventosPorRegla);
      }
    } catch { /* el diario nunca tumba la vigilancia */ }
  }

  async function fijarEstado(r: ReglaCarpeta, estado: EstadoRegla, motivo: string | null) {
    const rt = rtDe(r.id);
    const cambia = rt.estado !== estado || rt.motivo !== motivo;
    const primero = rt.primerEstado;
    rt.estado = estado; rt.motivo = motivo; rt.primerEstado = false;
    if (cambia && !(primero && estado === "pausada")) await registrar(r, "estado", "", estado === "vigilando" ? "Vigilando la carpeta." : estado === "pausada" ? "Regla en pausa." : `${estado === "desconectada" ? "Carpeta desconectada" : "Error"}: ${motivo ?? ""}`.trim());
  }

  async function indiceDe(r: ReglaCarpeta): Promise<Indice> {
    let ix = indices.get(r.id);
    if (!ix) {
      ix = { claves: new Map(), shas: new Set() };
      for (const p of await deps.procesados.list()) if (p.reglaId === r.id) { ix.claves.set(claveDe(p.ruta, p.bytes, p.mtimeMs), p); if (p.sha256 && p.estado !== "error" && p.estado !== "omitido") ix.shas.add(p.sha256); }
      indices.set(r.id, ix);
    }
    return ix;
  }
  const claveDe = (ruta: string, bytes: number, mtimeMs: number) => `${ruta}|${bytes}|${Math.trunc(mtimeMs)}`;

  async function anotar(r: ReglaCarpeta, ix: Indice, ruta: string, bytes: number, mtimeMs: number, estado: EstadoProcesado, sha256: string | null, trabajoId: string | null) {
    if (bajas.has(r.id)) return { id: "", reglaId: r.id, ownerId: r.ownerId, ruta, bytes, mtimeMs, sha256, estado, trabajoId, en: "" } as ProcesadoCarpeta;
    const fila = await deps.procesados.insert({ id: `p-${randomUUID()}`, reglaId: r.id, ownerId: r.ownerId, ruta, bytes, mtimeMs: Math.trunc(mtimeMs), sha256, estado, trabajoId, en: iso() });
    ix.claves.set(claveDe(ruta, bytes, mtimeMs), fila);
    if (sha256 && estado !== "error" && estado !== "omitido") ix.shas.add(sha256);
    return fila;
  }
  async function cambiarEstadoFila(ix: Indice, fila: ProcesadoCarpeta, estado: EstadoProcesado) {
    const nueva = await deps.procesados.update(fila.id, { estado });
    if (nueva) ix.claves.set(claveDe(nueva.ruta, nueva.bytes, nueva.mtimeMs), nueva);
  }

  /** Mueve el archivo ya terminado a «procesados»/«errores» (solo si sigue siendo el mismo: ruta, tamaño y fecha). */
  async function moverSiProcede(r: ReglaCarpeta, real: string, fila: ProcesadoCarpeta, sub: "procesados" | "errores") {
    const st = await lstat(fila.ruta).catch(() => null);
    if (!st || !st.isFile() || st.size !== fila.bytes || Math.trunc(st.mtimeMs) !== fila.mtimeMs) return;
    try {
      const final = await moverSinSobrescribir(fila.ruta, real, sub);
      await registrar(r, "movido", fila.ruta.slice(real.length + 1), `Movido a «${sub}/${final}».`, fila.trabajoId);
    } catch (e) { await registrar(r, "error", fila.ruta.slice(real.length + 1), `No se pudo mover el archivo: ${(e as Error).message}`, fila.trabajoId); }
  }

  async function revisarTerminados(r: ReglaCarpeta, real: string, ix: Indice) {
    for (const fila of [...ix.claves.values()]) {
      if (fila.estado !== "encolado" || !fila.trabajoId || detenido) continue;
      let t: EstadoTrabajoCarpeta;
      try { t = await deps.estadoTrabajo(r, fila.trabajoId); } catch { t = { estado: "fallido", mensaje: "El trabajo ya no existe." }; }
      if (t.estado === "en-curso") continue;
      const nombre = fila.ruta.slice(real.length + 1);
      if (t.estado === "completado") {
        await cambiarEstadoFila(ix, fila, "completado");
        await registrar(r, "completado", nombre, "Trabajo terminado.", fila.trabajoId);
        if (r.moverProcesados) await moverSiProcede(r, real, fila, "procesados");
      } else {
        await cambiarEstadoFila(ix, fila, "fallido");
        await registrar(r, "fallido", nombre, `El trabajo no terminó: ${t.mensaje ?? "fallido o cancelado"}`, fila.trabajoId);
        if (r.moverErrores) await moverSiProcede(r, real, fila, "errores");
      }
    }
  }

  async function escanearUna(r: ReglaCarpeta, rt: Rt): Promise<void> {
    if (!r.activa) { cerrarWatch(rt); rt.obs.clear(); await fijarEstado(r, "pausada", null); return; }
    let st;
    try { st = await stat(r.carpeta); } catch (e) {
      cerrarWatch(rt); rt.obs.clear();
      await fijarEstado(r, "desconectada", `La carpeta no está disponible (${(e as NodeJS.ErrnoException).code ?? "sin acceso"}). Se retomará sola al volver.`);
      return;
    }
    if (!st.isDirectory()) { cerrarWatch(rt); await fijarEstado(r, "error", "La ruta ya no es una carpeta."); return; }
    const perm = await deps.permitir(r);
    if (!perm.ok) { cerrarWatch(rt); rt.obs.clear(); await fijarEstado(r, "error", perm.motivo); return; }
    const real = perm.real;
    if (real !== r.carpeta && real.toLowerCase() !== r.carpeta.toLowerCase()) { cerrarWatch(rt); rt.obs.clear(); await fijarEstado(r, "error", "La carpeta ahora apunta a otro sitio (enlace o unión): edita la regla para confirmarla."); return; }
    let nombres;
    try { nombres = await readdir(real, { withFileTypes: true }); } catch (e) {
      cerrarWatch(rt); rt.obs.clear();
      await fijarEstado(r, "desconectada", `No se puede leer la carpeta (${(e as NodeJS.ErrnoException).code ?? "error"}). Se retomará sola al volver.`);
      return;
    }
    await fijarEstado(r, "vigilando", null);
    if (o.usarFsWatch && !rt.watcher && !detenido) {
      try {
        const w = watch(real, { persistent: false }, () => disparar(r.id));
        w.on("error", () => { if (rt.watcher === w) { try { w.close(); } catch { /* ya cerrado */ } rt.watcher = null; rt.carpetaWatch = null; } });
        rt.watcher = w; rt.carpetaWatch = real;
      } catch { /* sin fs.watch (disco de red…): queda el sondeo */ }
    }
    const ix = await indiceDe(r);
    const ahora = o.ahora();
    const vistos = new Set<string>();
    const ext = new Set(r.extensiones);
    const existentes = new Set(nombres.map((x) => x.name.toLowerCase())); // para detectar compañeros temporales (.part, .crdownload, ~$...)
    for (const e of nombres) {
      if (detenido) return;
      if (e.isSymbolicLink() || !e.isFile() || motivoIgnorado(e.name) || !ext.has(extensionDe(e.name))) continue;
      const ruta = join(real, e.name);
      const s = await lstat(ruta).catch(() => null);
      if (!s || !s.isFile()) continue; // desapareció, o es un enlace puesto entre readdir y lstat
      vistos.add(e.name);
      const clave = claveDe(ruta, s.size, s.mtimeMs);
      if (ix.claves.has(clave)) continue;
      if (s.size > r.maxBytes) {
        await anotar(r, ix, ruta, s.size, s.mtimeMs, "omitido", null, null);
        await registrar(r, "omitido", e.name, `Supera el tamaño máximo de la regla (${Math.round(r.maxBytes / 1048576)} MB).`);
        continue;
      }
      const prev = rt.obs.get(e.name);
      if (tieneCompaneroTemporal(e.name, existentes)) { // se sigue copiando/descargando: la espera empieza de cero cuando desaparezca el temporal
        rt.obs.set(e.name, { bytes: s.size, mtimeMs: s.mtimeMs, desde: ahora, iguales: 0, fallos: prev?.fallos ?? 0 });
        const k = `temp|${clave}`;
        if (!rt.avisados.has(k)) { rt.avisados.add(k); await registrar(r, "estado", e.name, "Se está copiando o descargando (hay un archivo temporal a su lado): se espera."); }
        continue;
      }
      if (!prev || prev.bytes !== s.size || prev.mtimeMs !== s.mtimeMs) { rt.obs.set(e.name, { bytes: s.size, mtimeMs: s.mtimeMs, desde: ahora, iguales: 0, fallos: 0 }); continue; }
      prev.iguales++;
      if (prev.iguales < o.comprobacionesEstable || ahora - prev.desde < o.antiReboteMs) continue;
      // Estable. Límite por minuto: lo que no cabe espera (sigue estable) hasta que se libere hueco.
      rt.marcas = rt.marcas.filter((m) => ahora - m < 60_000);
      if (rt.marcas.length >= r.maxPorMinuto) {
        if (ahora - rt.limiteAvisadoEn >= 60_000) { rt.limiteAvisadoEn = ahora; await registrar(r, "estado", "", `Límite de ${r.maxPorMinuto} trabajos por minuto alcanzado: el resto espera.`); }
        continue;
      }
      try { await comprobarAperturaExclusiva(ruta); } catch (err) {
        if (err instanceof ErrorArchivoInestable) { prev.iguales = 0; prev.desde = ahora; continue; }
        throw err;
      }
      if (deps.validarArchivo) {
        const v = await deps.validarArchivo(r, ruta, e.name).catch((er: unknown) => ({ ok: false as const, motivo: (er as Error)?.message ?? String(er) }));
        if (!v.ok) {
          prev.fallos++;
          if (prev.fallos < o.intentosValidacion) { prev.iguales = 0; prev.desde = ahora; continue; } // «aún no estable»: se vuelve a mirar más tarde
          const fila = await anotar(r, ix, ruta, s.size, s.mtimeMs, "error", null, null);
          await registrar(r, "error", e.name, `El archivo no se puede leer como ${extensionDe(e.name).slice(1)} tras ${prev.fallos} intentos: ${v.motivo}`);
          if (r.moverErrores) await moverSiProcede(r, real, fila, "errores");
          continue;
        }
      }
      let imp: EntradaImportada;
      try { imp = await deps.importar(r, ruta, e.name); } catch (err) {
        if (err instanceof ErrorArchivoInestable) { prev.iguales = 0; prev.desde = ahora; continue; }
        const k = `imp|${clave}`;
        if (!rt.avisados.has(k)) { rt.avisados.add(k); await registrar(r, "error", e.name, `No se pudo leer el archivo: ${(err as Error).message}`); }
        continue;
      }
      if (ix.shas.has(imp.sha256)) {
        await deps.descartar(r, imp.entrada).catch(() => undefined);
        await anotar(r, ix, ruta, s.size, s.mtimeMs, "duplicado", imp.sha256, null);
        await registrar(r, "duplicado", e.name, "Mismo contenido que un archivo ya procesado: no se repite.");
        continue;
      }
      try {
        const { trabajoId } = await deps.encolar(r, imp.entrada, e.name);
        rt.marcas.push(ahora);
        await anotar(r, ix, ruta, s.size, s.mtimeMs, "encolado", imp.sha256, trabajoId);
        await registrar(r, "encolado", e.name, "Trabajo encolado.", trabajoId);
      } catch (err) {
        await deps.descartar(r, imp.entrada).catch(() => undefined);
        const fila = await anotar(r, ix, ruta, s.size, s.mtimeMs, "error", null, null);
        await registrar(r, "error", e.name, `No se pudo encolar: ${(err as Error).message}`);
        if (r.moverErrores) await moverSiProcede(r, real, fila, "errores");
      }
    }
    for (const n of [...rt.obs.keys()]) if (!vistos.has(n)) rt.obs.delete(n);
    await revisarTerminados(r, real, ix);
    rt.ultimoEscaneo = iso();
  }

  async function escanear(r: ReglaCarpeta): Promise<void> {
    if (bajas.has(r.id)) return;
    const rt = rtDe(r.id);
    while (rt.escaneando) await rt.escaneando.catch(() => undefined);
    if (detenido) return;
    const p = escanearUna(r, rt).catch(async (e) => { await fijarEstado(r, "error", `Fallo inesperado: ${(e as Error)?.message ?? e}`.slice(0, 300)).catch(() => undefined); });
    rt.escaneando = p;
    try { await p; } finally { if (rt.escaneando === p) rt.escaneando = null; }
  }

  /** Aviso de fs.watch: anti-rebote y una pasada de ESA regla. */
  function disparar(id: string) {
    const rt = rts.get(id);
    if (!rt || detenido) return;
    if (rt.debounce) clearTimeout(rt.debounce);
    rt.debounce = setTimeout(() => {
      rt.debounce = null;
      if (detenido) return;
      void deps.reglas.get(id).then((r) => (r ? escanear(r) : undefined)).catch(() => undefined);
    }, o.antiReboteMs);
    rt.debounce.unref?.();
  }

  /** Una pasada de todas las reglas (sincroniza altas, pausas y bajas). */
  function tick(): Promise<void> {
    if (detenido) return Promise.resolve();
    const hacer = async () => {
      const reglas = await deps.reglas.list();
      const ids = new Set(reglas.map((r) => r.id));
      for (const [id, rt] of [...rts]) if (!ids.has(id)) { cerrarWatch(rt); rts.delete(id); indices.delete(id); }
      await Promise.all(reglas.map((r) => escanear(r)));
    };
    const previo = tickEnCurso;
    const este: Promise<void> = (previo ? previo.catch(() => undefined).then(hacer) : hacer()).catch(() => undefined).finally(() => { if (tickEnCurso === este) tickEnCurso = null; });
    tickEnCurso = este;
    return este;
  }

  return {
    /** Arranca el sondeo y hace la primera pasada (lo que llegó con la app cerrada). Idempotente. */
    iniciar(): Promise<void> {
      if (!detenido && temporizador) return tickEnCurso ?? Promise.resolve();
      detenido = false;
      temporizador = setInterval(() => { void tick(); }, o.sondeoMs);
      temporizador.unref?.();
      return tick();
    },
    tick,
    /** Apagado limpio: sin watchers, sin temporizadores y sin pasadas a medias. */
    async detener(): Promise<void> {
      detenido = true;
      if (temporizador) { clearInterval(temporizador); temporizador = null; }
      for (const rt of rts.values()) cerrarWatch(rt);
      for (;;) {
        const vuelo = [...rts.values()].map((rt) => rt.escaneando).filter((p): p is Promise<void> => !!p);
        if (tickEnCurso) vuelo.push(tickEnCurso);
        if (!vuelo.length) break;
        await Promise.allSettled(vuelo);
      }
      for (const rt of rts.values()) cerrarWatch(rt); // una pasada tardía pudo abrir otro
    },
    /** Estado de una regla (null si aún no se ha comprobado). */
    estadoDe(id: string): { estado: EstadoRegla; motivo: string | null; ultimoEscaneo: string | null } | null {
      const rt = rts.get(id);
      return rt && !rt.primerEstado ? { estado: rt.estado, motivo: rt.motivo, ultimoEscaneo: rt.ultimoEscaneo } : null;
    },
    /** Olvida lo aprendido de una regla (al editarla o borrarla): vuelve a comprobar desde cero. */
    async olvidar(id: string, baja = false): Promise<void> {
      if (baja) bajas.add(id); // una pasada que ya tuviera la regla en la mano no vuelve a anotar nada
      const rt = rts.get(id);
      if (rt) { cerrarWatch(rt); await rt.escaneando?.catch(() => undefined); cerrarWatch(rt); rts.delete(id); }
      indices.delete(id);
    },
    /** Recursos vivos (pruebas de «detener() no deja nada»). */
    vivos(): { watchers: number; temporizadores: number } {
      return { watchers: [...rts.values()].filter((rt) => rt.watcher).length, temporizadores: (temporizador ? 1 : 0) + [...rts.values()].filter((rt) => rt.debounce).length };
    },
  };
}
export type Vigilante = ReturnType<typeof crearVigilante>;

// Servicio del buscador de recursos y modelos en internet. Factoría `crearBuscador(deps)`; todo lo externo se inyecta (fetch,
// configuración, biblioteca local, gestor de descargas, país de licencias). Garantías:
//  - PRIVACIDAD: al proveedor solo llegan la consulta y los filtros (+ token si la administración lo puso); nada del usuario,
//    rutas ni inventario. Cada proveedor está APAGADO por defecto y exige aceptar «esta búsqueda se envía a <proveedor>».
//  - NUNCA DESCARGA: `confirmarSolicitud` solo llama a la función inyectada `solicitarDescarga`, tras confirmación de un admin.
//  - Pickle (.ckpt/.pt/.pth/.bin/.pkl) nunca se solicita. Licencia restringida/desconocida (y nodos con código) exigen casilla.
//  - Una licencia que excluye el país de ejecución (acceso/licencias.ts) sin autorización especial se rechaza.
import { randomBytes } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { compatibilidadFamilia } from "../modelos/lora-base.ts";
import { baseLocalPara, interpretarBase } from "./base.ts";
import { PROVEEDORES_INTEGRADOS } from "./analizadores.ts";
import { crearCache, crearLimitador, pedirJson } from "./cliente.ts";
import { clasificarLicencia, exigeCasillaLicencia } from "./licencia.ts";
import {
  ErrorBuscador, LIMITES_POR_DEFECTO,
  type AlmacenConfig, type ArchivoRemoto, type ConfigBuscador, type ConfigProveedor, type DepsBuscador, type EntradaLocal, type ExisteLocal, type Filtros, type FormatoArchivo,
  type PedidoDescarga, type Proveedor, type RespuestaBusqueda, type ResultadoBusqueda, type ResultadoCrudo, type EstadoProveedor, type TipoRecurso,
} from "./tipos.ts";

export const TIPOS_FILTRO: readonly TipoRecurso[] = ["checkpoint", "diffusion-image", "diffusion-video", "lora", "vae", "text-encoder", "controlnet", "upscaler", "clip-vision", "custom-node"];
export const ETIQUETA_TIPO: Readonly<Record<string, string>> = {
  checkpoint: "Checkpoint", "diffusion-image": "Difusión (imagen)", "diffusion-video": "Difusión (vídeo)", lora: "LoRA", vae: "VAE", "text-encoder": "Codificador de texto",
  controlnet: "ControlNet", upscaler: "Ampliador", "clip-vision": "CLIP visión", "custom-node": "Nodo personalizado", workflow: "Workflow", audio: "Audio", otro: "Otro",
};
const DESTINO: Partial<Record<TipoRecurso, string>> = {
  checkpoint: "checkpoints", lora: "loras", vae: "vae", "text-encoder": "text_encoders", "diffusion-image": "diffusion_models", "diffusion-video": "diffusion_models",
  controlnet: "controlnet", upscaler: "upscale_models", "clip-vision": "clip_vision", "custom-node": "custom_nodes",
};
const ORDEN_FORMATO: readonly FormatoArchivo[] = ["safetensors", "gguf", "onnx", "zip"];

// ---------- Almacenes de configuración ----------
const vacia = (): ConfigBuscador => ({ proveedores: {} });
export function crearConfigMemoria(inicial: ConfigBuscador = vacia()): AlmacenConfig {
  let c = structuredClone(inicial);
  return { leer: async () => structuredClone(c), guardar: async (n) => { c = structuredClone(n); } };
}
/** Configuración en un JSON propio (<datos>/buscador.json). Los tokens quedan en ese archivo: protégelo como el resto de <datos>. */
export function crearConfigArchivo(ruta: string): AlmacenConfig {
  return {
    async leer() {
      try {
        const j = JSON.parse(await readFile(ruta, "utf8")) as ConfigBuscador;
        return j && typeof j === "object" && j.proveedores && typeof j.proveedores === "object" ? j : vacia();
      } catch { return vacia(); }
    },
    async guardar(c) {
      await mkdir(dirname(ruta), { recursive: true });
      const tmp = `${ruta}.${process.pid}.tmp`;
      await writeFile(tmp, JSON.stringify(c, null, 2), { mode: 0o600 });
      await rename(tmp, ruta);
    },
  };
}

// ---------- Normalización ----------
const nombreBase = (n: string) => n.toLowerCase().replace(/^.*[\\/]/, "").replace(/\.(safetensors|gguf|onnx|zip|ckpt|pt|pth|bin)$/, "").trim();

export function buscarEnBiblioteca(archivos: readonly ArchivoRemoto[], nombre: string, local: readonly EntradaLocal[]): ExisteLocal {
  const hashes = new Set(archivos.map((a) => a.sha256?.toLowerCase()).filter((x): x is string => Boolean(x)));
  if (hashes.size) {
    const h = local.find((l) => l.sha256 && hashes.has(l.sha256.toLowerCase()));
    if (h) return { existe: true, por: "hash", idLocal: h.id };
  }
  const nombres = new Set([...archivos.map((a) => nombreBase(a.nombre)), nombreBase(nombre)].filter((x) => x.length >= 3));
  const n = local.find((l) => nombres.has(nombreBase(l.nombre)) || (l.nombreArchivo ? nombres.has(nombreBase(l.nombreArchivo)) : false));
  return n ? { existe: true, por: "nombre", idLocal: n.id } : { existe: false, por: null, idLocal: null };
}

export function normalizar(c: ResultadoCrudo, local: readonly EntradaLocal[], licCtx: { config?: import("../acceso/licencias.ts").ConfigLicencias | null; autorizaciones?: readonly import("../acceso/licencias.ts").Autorizacion[] }): ResultadoBusqueda {
  const base = interpretarBase(c.baseTexto);
  const licencia = clasificarLicencia(c.licenciaTexto, c.licenciaExtra, { ...licCtx, recursoId: `${c.proveedor}:${c.idProveedor}` });
  const formatos = [...new Set(c.archivos.map((a) => a.formato))];
  const candidatos = c.archivos.map((a, i) => ({ a, i })).filter((x) => x.a.descargable);
  candidatos.sort((x, y) => ORDEN_FORMATO.indexOf(x.a.formato) - ORDEN_FORMATO.indexOf(y.a.formato) || x.i - y.i);
  const preferido = candidatos[0]?.i ?? null;
  const avisos = [...c.avisos];
  const pickles = c.archivos.filter((a) => a.formato === "pickle");
  if (pickles.length) avisos.push(preferido === null ? "Solo hay archivos en formato pickle: no se descargará ninguno." : `${pickles.length} archivo(s) en formato pickle: no se descargarán.`);
  if (c.archivos.length && preferido === null && !pickles.length) avisos.push("Ningún archivo es descargable desde aquí.");
  const p = preferido === null ? null : c.archivos[preferido];
  return {
    ref: `${c.proveedor}:${c.idProveedor}`, proveedor: c.proveedor, nombre: c.nombre, autor: c.autor, urlPagina: c.urlPagina, descripcion: c.descripcion, tipo: c.tipo,
    base, baseLocal: baseLocalPara(c.tipo, base.id, local), licencia, tamano: p?.tamano ?? c.archivos[0]?.tamano ?? null, formatos, archivos: c.archivos,
    archivoPreferido: preferido, sha256: p?.sha256 ?? null, existeLocal: buscarEnBiblioteca(c.archivos, c.nombre, local), dependencias: c.dependencias, avisos,
    puedeSolicitarse: preferido !== null && !licencia.bloqueadaPorPais,
  };
}

function pasaFiltros(r: ResultadoBusqueda, f: Filtros): boolean {
  if (f.tipo && r.tipo !== f.tipo) return false;
  if (f.base) {
    if (!r.base.id) return false;
    if (compatibilidadFamilia(f.base, r.base.id) === 0) return false;
  }
  if (f.licencia && r.licencia.clase !== f.licencia) return false;
  if (f.formato && !r.formatos.includes(f.formato)) return false;
  return true;
}

/** Texto buscado: solo se envía esto. Se rechazan rutas del equipo, caracteres de control y esquemas file:. */
export function validarConsulta(c: string, max: number): string {
  const q = c.normalize("NFC").replace(/\s+/g, " ").trim();
  if (q.length < 2) throw new ErrorBuscador("consulta", "Escribe al menos 2 caracteres para buscar.");
  if (q.length > max) throw new ErrorBuscador("consulta", `La búsqueda admite como máximo ${max} caracteres.`);
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(q)) throw new ErrorBuscador("consulta", "La búsqueda contiene caracteres no válidos.");
  if (/\\|^[a-zA-Z]:|^file:|^\/(home|users|mnt|etc|var|tmp|root)\b|\.\.\//i.test(q)) throw new ErrorBuscador("consulta", "La búsqueda parece una ruta del equipo: por privacidad solo se envían palabras para buscar.");
  return q;
}

export type Solicitud = {
  id: string; ref: string; resultado: ResultadoBusqueda; indiceArchivo: number; archivo: ArchivoRemoto; destino: string | null;
  requiereCasilla: boolean; razonCasilla: string | null; creada: number; expira: number; usada: boolean;
};

export type InfoProveedor = { id: string; nombre: string; host: string; activo: boolean; avisoAceptado: boolean; tokenConfigurado: boolean; aviso: string };

export function crearBuscador(deps: DepsBuscador) {
  const lim = { ...LIMITES_POR_DEFECTO, ...deps.limites };
  const ahora = deps.ahora ?? Date.now;
  const proveedores = new Map<string, Proveedor>();
  for (const p of [...PROVEEDORES_INTEGRADOS, ...(deps.proveedores ?? [])]) proveedores.set(p.id, p);
  const cache = crearCache<{ crudos: ResultadoCrudo[]; avisos: string[] }>(lim.cacheMs, lim.cacheMaxEntradas, ahora);
  const limitador = crearLimitador(lim.peticionesPorVentana, lim.ventanaMs, ahora);
  const recientes = new Map<string, { r: ResultadoBusqueda; hasta: number }>();
  const solicitudes = new Map<string, Solicitud>();

  const cfgDe = (c: ConfigBuscador, id: string): ConfigProveedor => { const x = c.proveedores[id]; return { activo: x?.activo === true, avisoAceptado: x?.avisoAceptado === true, token: typeof x?.token === "string" && x.token ? x.token : null }; };
  const aviso = (p: Proveedor) => `Esta búsqueda se envía a ${p.nombre} (${p.hosts[0]}). Solo se enviará el texto buscado y los filtros; nada de tus archivos, rutas ni inventario.`;

  function recordar(rs: ResultadoBusqueda[]) {
    const t = ahora();
    for (const [k, v] of recientes) if (v.hasta <= t) recientes.delete(k);
    for (const r of rs) recientes.set(r.ref, { r, hasta: t + lim.vigenciaSolicitudMs });
    while (recientes.size > 500) recientes.delete(recientes.keys().next().value as string);
  }

  return {
    limites: lim,
    aviso: (id: string) => { const p = proveedores.get(id); return p ? aviso(p) : ""; },

    async listarProveedores(): Promise<InfoProveedor[]> {
      const c = await deps.config.leer();
      return [...proveedores.values()].map((p) => {
        const x = cfgDe(c, p.id);
        return { id: p.id, nombre: p.nombre, host: p.hosts[0], activo: x.activo && x.avisoAceptado, avisoAceptado: x.avisoAceptado, tokenConfigurado: Boolean(x.token), aviso: aviso(p) };
      });
    },

    /** Activar exige haber aceptado el aviso (en la misma llamada o antes). El token no se devuelve nunca. */
    async configurarProveedor(id: string, cambios: { activo?: boolean; aceptarAviso?: boolean; token?: string | null }): Promise<void> {
      if (!proveedores.has(id)) throw new ErrorBuscador("solicitud", "Proveedor desconocido.");
      const c = await deps.config.leer();
      const x = cfgDe(c, id);
      if (cambios.aceptarAviso !== undefined) { x.avisoAceptado = cambios.aceptarAviso; if (!cambios.aceptarAviso && cambios.activo !== true) x.activo = false; }
      if (cambios.activo !== undefined) x.activo = cambios.activo;
      if (x.activo && !x.avisoAceptado) throw new ErrorBuscador("sin-aviso", `Para activar ${proveedores.get(id)!.nombre} marca primero que entiendes que tus búsquedas se envían a ese servicio.`);
      if (!x.avisoAceptado) x.activo = false;
      if (cambios.token !== undefined) {
        const t = cambios.token?.trim() ?? "";
        if (t.length > 300 || /\s/.test(t) || /[\u0000-\u001f]/.test(t)) throw new ErrorBuscador("solicitud", "El token tiene un formato no válido.");
        x.token = t || null;
      }
      c.proveedores[id] = x;
      await deps.config.guardar(c);
    },

    async buscar(entrada: { proveedores?: readonly string[]; consulta: string; filtros?: Filtros }): Promise<RespuestaBusqueda> {
      const consulta = validarConsulta(entrada.consulta, lim.maxConsulta);
      const filtros = entrada.filtros ?? {};
      const cfg = await deps.config.leer();
      const ids = entrada.proveedores?.length ? [...new Set(entrada.proveedores)] : [...proveedores.keys()];
      const [local, lic] = await Promise.all([deps.biblioteca().catch(() => [] as readonly EntradaLocal[]), deps.licencias ? deps.licencias().catch(() => null) : Promise.resolve(null)]);
      const estados: EstadoProveedor[] = [];
      const todos: ResultadoBusqueda[] = [];
      await Promise.all(ids.map(async (id) => {
        const p = proveedores.get(id);
        if (!p) { estados.push({ id, estado: "error", mensaje: "Proveedor desconocido.", n: 0 }); return; }
        const x = cfgDe(cfg, id);
        if (!x.activo) { estados.push({ id, estado: "apagado", mensaje: `${p.nombre} está apagado: no se hizo ninguna petición.`, n: 0 }); return; }
        if (!x.avisoAceptado) { estados.push({ id, estado: "sin-aviso", mensaje: `Acepta primero el aviso de privacidad de ${p.nombre}.`, n: 0 }); return; }
        const clave = `${id}\n${consulta.toLowerCase()}\n${filtros.tipo ?? ""}`;
        let datos = cache.leer(clave);
        let desdeCache = true;
        try {
          if (!datos) {
            desdeCache = false;
            if (!limitador.intentar(id)) throw new ErrorBuscador("limite-frecuencia", `Demasiadas búsquedas a ${p.nombre}: espera un minuto.`);
            const pet = p.construir(consulta, filtros, lim.maxResultados, x.token);
            const json = await pedirJson(deps.fetch, pet, { tiempoMaxMs: lim.tiempoMaxMs, maxBytes: lim.maxBytes, hosts: p.hosts });
            const a = p.analizar(json, lim.maxResultados);
            datos = { crudos: a.resultados.slice(0, lim.maxResultados), avisos: a.avisos };
            cache.guardar(clave, datos);
          }
          const normalizados = datos.crudos.map((c) => normalizar(c, local, { config: lic?.config ?? null, autorizaciones: lic?.autorizaciones ?? [] })).filter((r) => pasaFiltros(r, filtros));
          todos.push(...normalizados);
          estados.push({ id, estado: desdeCache ? "cache" : "ok", mensaje: datos.avisos[0] ?? (desdeCache ? "Resultado guardado hace poco (sin petición nueva)." : ""), n: normalizados.length });
        } catch (e) {
          estados.push({ id, estado: "error", mensaje: e instanceof ErrorBuscador ? e.message : "Error inesperado al buscar.", n: 0 });
        }
      }));
      // Orden estable por proveedor (el orden de llegada de las promesas no).
      todos.sort((a, b) => ids.indexOf(a.proveedor) - ids.indexOf(b.proveedor));
      estados.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
      recordar(todos);
      return { resultados: todos, proveedores: estados };
    },

    resultadoReciente(ref: string): ResultadoBusqueda | null {
      const e = recientes.get(ref);
      return e && e.hasta > ahora() ? e.r : null;
    },

    /** Paso 1: prepara la confirmación. No contacta con nadie ni descarga. */
    prepararSolicitud(ref: string, indice?: number): Solicitud {
      const r = this.resultadoReciente(ref);
      if (!r) throw new ErrorBuscador("solicitud", "Ese resultado ya no está disponible: repite la búsqueda.");
      const i = indice ?? r.archivoPreferido;
      if (i === null || i === undefined || !Number.isInteger(i) || i < 0 || i >= r.archivos.length) throw new ErrorBuscador("solicitud", "No hay un archivo descargable que elegir en este resultado.");
      const a = r.archivos[i];
      validarArchivo(r, a);
      const razon = exigeCasillaLicencia(r.licencia) ? `La licencia es ${r.licencia.etiqueta.toLowerCase()}: debes confirmar que revisaste sus condiciones.` : r.tipo === "custom-node" ? "Un nodo personalizado es código que se ejecutará en tu equipo: confirma que confías en su autor." : null;
      const t = ahora();
      const s: Solicitud = { id: randomBytes(12).toString("hex"), ref, resultado: r, indiceArchivo: i, archivo: a, destino: DESTINO[r.tipo] ?? null, requiereCasilla: razon !== null, razonCasilla: razon, creada: t, expira: t + lim.vigenciaSolicitudMs, usada: false };
      for (const [k, v] of solicitudes) if (v.expira <= t) solicitudes.delete(k);
      solicitudes.set(s.id, s);
      return s;
    },

    solicitud(id: string): Solicitud | null {
      const s = solicitudes.get(id);
      return s && !s.usada && s.expira > ahora() ? s : null;
    },

    /** Paso 2: solo administración y con la casilla cuando corresponda. Entrega el pedido al gestor de descargas inyectado. */
    async confirmarSolicitud(id: string, o: { admin: boolean; aceptaLicencia: boolean; solicitante?: { id: string; rol: string } }): Promise<PedidoDescarga> {
      if (!o.admin) throw new ErrorBuscador("permiso", "Solo la administración puede confirmar descargas.");
      const s = this.solicitud(id);
      if (!s) throw new ErrorBuscador("solicitud", "La solicitud caducó o ya se usó. Vuelve a buscar y solicítala de nuevo.");
      validarArchivo(s.resultado, s.archivo);
      if (s.requiereCasilla && !o.aceptaLicencia) throw new ErrorBuscador("licencia", s.razonCasilla ?? "Marca la casilla de confirmación.");
      const r = s.resultado;
      const pedido: PedidoDescarga = {
        url: s.archivo.url!, ...(s.archivo.sha256 ? { sha256: s.archivo.sha256 } : {}), nombre: s.archivo.nombre.replace(/^.*[\\/]/, ""), tipo: r.tipo,
        ...(s.destino ? { destino: s.destino } : {}), ...(r.dependencias.length ? { dependencias: [...r.dependencias] } : {}),
        licencia: r.licencia.original ?? r.licencia.etiqueta, origen: `${proveedores.get(r.proveedor)?.nombre ?? r.proveedor}: ${r.urlPagina ?? r.ref}`,
      };
      s.usada = true;
      try { await deps.solicitarDescarga(pedido, o.solicitante ? { solicitante: o.solicitante } : undefined); }
      catch (e) { s.usada = false; throw new ErrorBuscador("solicitud", `El gestor de descargas rechazó la solicitud: ${(e as Error).message?.slice(0, 200) ?? "error"}`); }
      return pedido;
    },
  };
}

function validarArchivo(r: ResultadoBusqueda, a: ArchivoRemoto): void {
  if (a.formato === "pickle") throw new ErrorBuscador("formato-inseguro", "Formato pickle (puede ejecutar código al cargarse): no se descargará.");
  if (!a.descargable || !a.url) throw new ErrorBuscador("solicitud", a.motivoNoDescarga ?? "Ese archivo no se puede descargar desde aquí.");
  if (!/^https:\/\//.test(a.url)) throw new ErrorBuscador("solicitud", "Solo se admiten enlaces https.");
  if (r.licencia.bloqueadaPorPais) throw new ErrorBuscador("pais", r.licencia.decision?.motivo ?? "La licencia no permite usarlo en el país de ejecución configurado.");
}

export type Buscador = ReturnType<typeof crearBuscador>;

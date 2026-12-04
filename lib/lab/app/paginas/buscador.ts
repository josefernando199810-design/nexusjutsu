// Pantalla «Buscar recursos» (/buscar-recursos, solo administración): búsqueda de modelos y recursos en Hugging Face, Civitai y el
// Registro de ComfyUI, con interruptor y aviso de privacidad por proveedor, filtros y confirmación de la descarga.
// El servicio (lib/lab/buscador) llega como `c.s.buscador` (lo conecta el coordinador en servicios.ts). Esta pantalla NUNCA descarga:
// «Solicitar descarga» abre una confirmación (origen, licencia, tamaño, destino, dependencias; casilla obligatoria si la licencia es
// restringida o desconocida) y solo entonces el servicio llama al gestor de descargas inyectado.
// Búsqueda real en internet: SIN VALIDACIÓN REAL (probada con un `fetch` simulado). Dueño único de este archivo.
import { ETIQUETA_FAMILIA } from "../../modelos/universal.ts";
import { ETIQUETA_TIPO, TIPOS_FILTRO, type Buscador } from "../../buscador/index.ts";
import { ErrorBuscador, type Filtros, type ResultadoBusqueda, type Solicitud } from "../../buscador/index.ts";
import { esc, json, type Peticion, type Respuesta } from "../nucleo/http.ts";
import { botonAccion, formulario, insignia, pagina, pendiente, tarjeta } from "../nucleo/plantilla.ts";
import { volver, type Ctx, type Rutas } from "../servidor.ts";

const esAdmin = (c: Ctx) => c.v.usuario?.rol === "admin";
const buscadorDe = (c: Ctx): Buscador | null => (c.s as unknown as { buscador?: Buscador }).buscador ?? null;
function noEncontrado(c: Ctx, p: Peticion): Respuesta {
  if (p.ruta.startsWith("/api/")) return json({ error: "No encontrado." }, 404);
  return pagina(c.v, { titulo: "No encontrado", activa: "", cuerpo: `<p>Esta página no existe. <a href="/">Volver al inicio</a>.</p>`, estado: 404 });
}
const tam = (b: number | null) => (b === null ? "tamaño desconocido" : b >= 2 ** 30 ? `${(b / 2 ** 30).toFixed(2)} GB` : b >= 2 ** 20 ? `${(b / 2 ** 20).toFixed(1)} MB` : b >= 1024 ? `${(b / 1024).toFixed(1)} KB` : `${b} B`);
const opcion = (v: string, actual: string, etiqueta: string) => `<option value="${esc(v)}"${v === actual ? " selected" : ""}>${esc(etiqueta)}</option>`;
const enlace = (u: string | null, texto: string) => (u && /^https:\/\//.test(u) ? `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(texto)}</a>` : esc(texto));
const TIPO_LIC: Record<string, "ok" | "aviso" | "error" | "info"> = { permisiva: "ok", "no-comercial": "aviso", restringida: "error", desconocida: "aviso" };
const FORMATOS = ["safetensors", "gguf", "onnx", "pickle"] as const;

function filtrosDe(f: URLSearchParams): Filtros {
  const tipo = TIPOS_FILTRO.find((t) => t === f.get("tipo")) ?? "";
  const base = Object.keys(ETIQUETA_FAMILIA).find((k) => k === f.get("base")) ?? "";
  const lic = (["permisiva", "no-comercial", "restringida", "desconocida"] as const).find((k) => k === f.get("licencia")) ?? "";
  const formato = FORMATOS.find((k) => k === f.get("formato")) ?? "";
  return { tipo, base, licencia: lic, formato };
}

async function tarjetaProveedores(c: Ctx, b: Buscador): Promise<string> {
  const lista = await b.listarProveedores();
  const filas = lista.map((p) => formulario(c.v, "/buscar-recursos/proveedor", `<input type="hidden" name="id" value="${esc(p.id)}">
<fieldset class="nx-bus-proveedor"><legend>${esc(p.nombre)} ${p.activo ? insignia("Activado", "ok") : insignia("Apagado", "info")}</legend>
<p class="nx-pequeno">${esc(p.aviso)}</p>
<label class="nx-casilla"><input type="checkbox" name="aviso" value="1"${p.avisoAceptado ? " checked" : ""}> Entiendo que mis búsquedas se envían a ${esc(p.nombre)}</label>
<label class="nx-casilla"><input type="checkbox" name="activo" value="1"${p.activo ? " checked" : ""}> Permitir buscar en ${esc(p.nombre)}</label>
<label>Token (opcional) <input type="password" name="token" autocomplete="off" maxlength="300" placeholder="${p.tokenConfigurado ? "Configurado (no se muestra)" : "Sin token"}"></label>
${p.tokenConfigurado ? `<label class="nx-casilla"><input type="checkbox" name="borrar_token" value="1"> Borrar el token guardado</label>` : ""}
<div class="nx-acciones"><button class="nx-boton" type="submit">Guardar ${esc(p.nombre)}</button></div></fieldset>`)).join("");
  return tarjeta("Proveedores y privacidad", `<p class="nx-pequeno">Todos los proveedores están apagados hasta que la administración los active. Solo se envía el texto buscado y los filtros; nunca tus archivos, rutas ni inventario. Un token solo se usa si lo configuras aquí y nunca se muestra.</p>${filas}`);
}

function celdaResultado(c: Ctx, r: ResultadoBusqueda): string {
  const baseLocal = { si: insignia("Tienes base compatible", "ok"), parcial: insignia("Base parcial en tu biblioteca", "aviso"), no: insignia("Sin base compatible en tu biblioteca", "aviso"), "no-aplica": "", desconocida: "" }[r.baseLocal];
  const descargables = r.archivos.map((a, i) => ({ a, i })).filter((x) => x.a.descargable);
  const noDesc = r.archivos.filter((a) => !a.descargable);
  const accion = r.puedeSolicitarse
    ? formulario(c.v, "/buscar-recursos/solicitar", `<input type="hidden" name="ref" value="${esc(r.ref)}">${descargables.length > 1 ? `<label>Archivo <select name="archivo">${descargables.map((x) => opcion(String(x.i), String(r.archivoPreferido), `${x.a.nombre} (${x.a.formato}, ${tam(x.a.tamano)})`)).join("")}</select></label>` : `<input type="hidden" name="archivo" value="${r.archivoPreferido}">`}<button class="nx-boton nx-boton--primario" type="submit">Solicitar descarga</button>`)
    : `<span class="nx-pequeno">${esc(r.licencia.bloqueadaPorPais ? "Su licencia no permite usarlo en el país configurado." : "No hay un archivo que se pueda descargar.")}</span>`;
  const regiones = r.licencia.regionesExcluidas.length ? `<div class="nx-pequeno">Excluye: ${esc(r.licencia.regionesExcluidas.join(", "))}${r.licencia.decision ? ` · ${esc(r.licencia.decision.motivo)}` : ""}</div>` : "";
  return `<tr>
<td>${enlace(r.urlPagina, r.nombre)}<div class="nx-pequeno">${esc(r.autor ?? "autor desconocido")} · ${esc(r.proveedor)}</div>${r.existeLocal.existe ? `<div>${insignia(r.existeLocal.por === "hash" ? "Ya está en tu biblioteca (mismo hash)" : "Parece estar ya en tu biblioteca (mismo nombre, sin verificar)", "info")}</div>` : ""}</td>
<td>${esc(ETIQUETA_TIPO[r.tipo] ?? r.tipo)}</td>
<td>${esc(r.base.etiqueta)}${r.base.textoOriginal && !r.base.id ? `<div class="nx-pequeno">«${esc(r.base.textoOriginal)}»</div>` : ""}<div>${baseLocal}</div></td>
<td>${insignia(r.licencia.etiqueta, TIPO_LIC[r.licencia.clase])}${r.licencia.original ? `<div class="nx-pequeno">${esc(r.licencia.original)}</div>` : ""}${regiones}</td>
<td>${esc(tam(r.tamano))}${r.sha256 ? `<div class="nx-pequeno nx-hash">SHA-256 ${esc(r.sha256.slice(0, 16))}…</div>` : `<div class="nx-pequeno">sin hash del proveedor</div>`}</td>
<td>${r.formatos.length ? r.formatos.map((f) => esc(f)).join(", ") : "—"}${noDesc.some((a) => a.formato === "pickle") ? `<div>${insignia("pickle: no se descargará", "error")}</div>` : ""}</td>
<td>${r.dependencias.length ? `<ul class="nx-pequeno">${r.dependencias.map((d) => `<li>${esc(d)}</li>`).join("")}</ul>` : "—"}${r.avisos.length ? `<ul class="nx-pequeno">${r.avisos.map((d) => `<li>${esc(d)}</li>`).join("")}</ul>` : ""}</td>
<td>${accion}</td></tr>`;
}

async function paginaBuscar(c: Ctx, b: Buscador, estado: { q: string; filtros: Filtros; ids: string[]; respuesta?: { resultados: ResultadoBusqueda[]; proveedores: { id: string; estado: string; mensaje: string; n: number }[] } }): Promise<Respuesta> {
  const provs = await b.listarProveedores();
  const f = estado.filtros;
  const formBusqueda = formulario(c.v, "/buscar-recursos/buscar", `<div class="nx-fila"><label>Buscar <input name="q" value="${esc(estado.q)}" maxlength="${b.limites.maxConsulta}" required minlength="2" autocomplete="off"></label>
<label>Tipo <select name="tipo"><option value="">Todos</option>${TIPOS_FILTRO.map((t) => opcion(t, f.tipo ?? "", ETIQUETA_TIPO[t])).join("")}</select></label>
<label>Base <select name="base"><option value="">Cualquiera</option>${Object.entries(ETIQUETA_FAMILIA).filter(([k]) => /^(sd15|sdxl|sdxl-pony|sdxl-illustrious|flux1|flux2|qwen-image|z-image|hidream|wan2\.1|wan2\.2|wan|hunyuanvideo)$/.test(k)).map(([k, v]) => opcion(k, f.base ?? "", v)).join("")}</select></label>
<label>Licencia <select name="licencia"><option value="">Cualquiera</option>${opcion("permisiva", f.licencia ?? "", "Permisiva")}${opcion("no-comercial", f.licencia ?? "", "No comercial")}${opcion("restringida", f.licencia ?? "", "Restringida")}${opcion("desconocida", f.licencia ?? "", "Desconocida")}</select></label>
<label>Formato <select name="formato"><option value="">Cualquiera</option>${FORMATOS.map((x) => opcion(x, f.formato ?? "", x)).join("")}</select></label></div>
<fieldset><legend>Dónde buscar</legend>${provs.map((p) => `<label class="nx-casilla"><input type="checkbox" name="proveedor" value="${esc(p.id)}"${p.activo ? "" : " disabled"}${p.activo && (estado.ids.length === 0 || estado.ids.includes(p.id)) ? " checked" : ""}> ${esc(p.nombre)}${p.activo ? "" : " (apagado)"}</label>`).join(" ")}</fieldset>
<p class="nx-pequeno" data-aviso-busqueda>${provs.some((p) => p.activo) ? provs.filter((p) => p.activo).map((p) => `Esta búsqueda se envía a ${esc(p.nombre)}.`).join(" ") : "Ningún proveedor está activado: actívalo abajo para poder buscar."}</p>
<div class="nx-acciones"><button class="nx-boton nx-boton--primario" type="submit"${provs.some((p) => p.activo) ? "" : " disabled"}>Buscar</button></div>`);
  let resultados = "";
  if (estado.respuesta) {
    const r = estado.respuesta;
    const estados = `<ul class="nx-pequeno">${r.proveedores.map((e) => `<li>${esc(e.id)}: ${esc({ ok: "ok", cache: "desde caché", apagado: "apagado", "sin-aviso": "falta aceptar el aviso", error: "error" }[e.estado] ?? e.estado)}${e.mensaje ? ` — ${esc(e.mensaje)}` : ""} (${e.n})</li>`).join("")}</ul>`;
    resultados = tarjeta(`Resultados (${r.resultados.length})`, `${estados}${r.resultados.length ? `<div class="nx-tabla-envoltura"><table class="nx-tabla"><thead><tr><th>Nombre</th><th>Tipo</th><th>Base compatible</th><th>Licencia</th><th>Tamaño y hash</th><th>Formatos</th><th>Dependencias y avisos</th><th>Acción</th></tr></thead><tbody>${r.resultados.map((x) => celdaResultado(c, x)).join("")}</tbody></table></div>` : `<div class="nx-vacio-grande">Sin resultados.</div>`}
<p class="nx-pequeno">El buscador nunca descarga nada por sí solo. «Solicitar descarga» abre una pantalla de confirmación.</p>`);
  }
  const cuerpo = `<link rel="stylesheet" href="/estatico/buscador.css"><script src="/estatico/buscador.js" defer></script>
${pendiente("La búsqueda real en internet no está validada.", "Los analizadores se probaron con respuestas de ejemplo con formato supuesto; falta contrastarlos con respuestas reales de cada proveedor.")}
${tarjeta("Buscar recursos y modelos", formBusqueda)}${resultados}${await tarjetaProveedores(c, b)}`;
  return pagina(c.v, { titulo: "Buscar recursos", activa: "buscar-recursos", cuerpo });
}

function paginaConfirmar(c: Ctx, s: Solicitud): Respuesta {
  const r = s.resultado; const a = s.archivo;
  let host = "";
  try { const u = new URL(a.url ?? ""); host = `${u.hostname}${u.pathname}`; } catch { host = "(enlace no válido)"; }
  const dato = (k: string, v: string) => `<dt>${esc(k)}</dt><dd>${v}</dd>`;
  const lic = r.licencia;
  const avisos = [...r.avisos, ...lic.avisos];
  const casilla = s.requiereCasilla ? `<label class="nx-casilla"><input type="checkbox" name="acepto" value="1" data-requiere-casilla required> ${esc(s.razonCasilla ?? "Confirmo que revisé la licencia.")}</label>` : "";
  const cuerpo = `<link rel="stylesheet" href="/estatico/buscador.css"><script src="/estatico/buscador.js" defer></script>
${tarjeta("Confirmar la solicitud de descarga", `<p>Revisa los datos. <strong>Aún no se ha descargado nada</strong>: al confirmar, la solicitud pasa al gestor de descargas.</p>
<dl class="nx-datos">
${dato("Recurso", esc(r.nombre))}
${dato("Origen", `${esc(r.proveedor)} · ${enlace(r.urlPagina, r.urlPagina ?? r.ref)}`)}
${dato("Archivo", `${esc(a.nombre)} (${esc(a.formato)})`)}
${dato("Enlace de descarga", `<code>${esc(host)}</code>`)}
${dato("Tipo", esc(ETIQUETA_TIPO[r.tipo] ?? r.tipo))}
${dato("Base compatible", esc(r.base.etiqueta))}
${dato("Licencia", `${insignia(lic.etiqueta, TIPO_LIC[lic.clase])} ${esc(lic.original ?? "sin dato del proveedor")}${lic.regionesExcluidas.length ? `<div class="nx-pequeno">Excluye: ${esc(lic.regionesExcluidas.join(", "))}</div>` : ""}`)}
${dato("Tamaño", esc(tam(a.tamano)))}
${dato("SHA-256", a.sha256 ? `<code class="nx-hash">${esc(a.sha256)}</code>` : "El proveedor no lo da: se calculará al descargar y no podrá compararse con uno publicado.")}
${dato("Destino", s.destino ? `carpeta lógica «${esc(s.destino)}» (el gestor de descargas decide la ruta final)` : "lo decide el gestor de descargas")}
${dato("Dependencias", r.dependencias.length ? `<ul>${r.dependencias.map((d) => `<li>${esc(d)}</li>`).join("")}</ul>` : "ninguna declarada por el proveedor")}
</dl>
${avisos.length ? `<ul class="nx-pequeno">${avisos.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
${formulario(c.v, `/buscar-recursos/confirmar/${esc(s.id)}`, `${casilla}<div class="nx-acciones"><button class="nx-boton nx-boton--primario" type="submit" name="confirmar" value="1">Confirmar y enviar al gestor de descargas</button> <a class="nx-boton" href="/buscar-recursos">Cancelar</a></div>`)}`)}`;
  return pagina(c.v, { titulo: "Confirmar descarga", activa: "buscar-recursos", cuerpo });
}

const msg = (e: unknown): string => (e instanceof ErrorBuscador ? e.message : "Error inesperado en el buscador.");

export function registrar(r: Rutas) {
  const ruta = (metodo: "get" | "post", patron: string, f: (c: Ctx, b: Buscador, p: Peticion) => Promise<Respuesta> | Respuesta) => {
    r[metodo](patron, async (p, c) => {
      if (!esAdmin(c)) return noEncontrado(c, p);
      const b = buscadorDe(c);
      if (!b) return pagina(c.v, { titulo: "Buscar recursos", activa: "buscar-recursos", cuerpo: pendiente("El buscador no está conectado a los servicios todavía.", "El coordinador debe añadir `buscador` en servicios.ts."), estado: 503 });
      return f(c, b, p);
    });
  };

  ruta("get", "/buscar-recursos", (c, b) => paginaBuscar(c, b, { q: "", filtros: {}, ids: [] }));

  ruta("post", "/buscar-recursos/buscar", async (c, b, p) => {
    const f = await p.formulario();
    const q = (f.get("q") ?? "").slice(0, 300);
    const filtros = filtrosDe(f);
    const ids = f.getAll("proveedor").slice(0, 20);
    try {
      const respuesta = await b.buscar({ proveedores: ids.length ? ids : undefined, consulta: q, filtros });
      return paginaBuscar(c, b, { q, filtros, ids, respuesta });
    } catch (e) { return volver("/buscar-recursos", "error", msg(e)); }
  });

  ruta("post", "/buscar-recursos/proveedor", async (c, b, p) => {
    const f = await p.formulario();
    const id = f.get("id") ?? "";
    try {
      const token = f.get("borrar_token") === "1" ? null : (f.get("token") ?? "").trim() ? f.get("token")! : undefined;
      await b.configurarProveedor(id, { aceptarAviso: f.get("aviso") === "1", activo: f.get("activo") === "1", ...(token !== undefined ? { token } : {}) });
      return volver("/buscar-recursos", "ok", "Configuración del proveedor guardada.");
    } catch (e) { return volver("/buscar-recursos", "error", msg(e)); }
  });

  ruta("post", "/buscar-recursos/solicitar", async (c, b, p) => {
    const f = await p.formulario();
    try {
      const idx = f.get("archivo");
      const s = b.prepararSolicitud(f.get("ref") ?? "", idx !== null && /^\d{1,4}$/.test(idx) ? Number(idx) : undefined);
      return volver(`/buscar-recursos/confirmar/${s.id}`, "aviso", "Revisa los datos antes de confirmar: todavía no se ha descargado nada.");
    } catch (e) { return volver("/buscar-recursos", "error", msg(e)); }
  });

  ruta("get", "/buscar-recursos/confirmar/:id", (c, b, p) => {
    const s = b.solicitud(p.params.id);
    return s ? paginaConfirmar(c, s) : volver("/buscar-recursos", "error", "La solicitud caducó o ya se usó. Vuelve a buscar.");
  });

  ruta("post", "/buscar-recursos/confirmar/:id", async (c, b, p) => {
    const f = await p.formulario();
    if (f.get("confirmar") !== "1") return volver(`/buscar-recursos/confirmar/${encodeURIComponent(p.params.id)}`, "error", "Falta la confirmación explícita.");
    try {
      const pedido = await b.confirmarSolicitud(p.params.id, { admin: esAdmin(c), aceptaLicencia: f.get("acepto") === "1", ...(c.v.usuario ? { solicitante: { id: c.v.usuario.id, rol: c.v.usuario.rol } } : {}) });
      return volver("/buscar-recursos", "ok", `Descarga solicitada al gestor de descargas: ${pedido.nombre}.`);
    } catch (e) {
      if (e instanceof ErrorBuscador && e.codigo === "licencia") return volver(`/buscar-recursos/confirmar/${encodeURIComponent(p.params.id)}`, "error", e.message);
      return volver("/buscar-recursos", "error", msg(e));
    }
  });
}

// Aplicación de laboratorio — pantallas de sistema: Configuración, Usuarios y Recursos de procesamiento.
// Configuración: ajustes del motor (solo administración; invitados en lectura), «Comprobar ahora» y cambio de la propia contraseña.
// Usuarios (solo admin; invitado → 404 también en POST): alta, activar/desactivar, restablecer contraseña, baja con destino de
//   lo privado (borrar|reasignar), migración de datos antiguos y auditoría general.
// Recursos: estado real del motor, RAM/CPU del proceso (node:os), perfil activo, cola y disponibilidad por tipo; además
//   (SOLO administración) reservas y última decisión del guardián de recursos (nucleo/recursos.ts), procesos externos en la GPU; y el catálogo de
//   motores del Nexus AI Engine (lib/lab/motores/catalogo.ts) con su nivel de validación honesto.
// La contraseña actual se comprueba con sesiones.verificarContrasena (sin crear sesión).
import { cpus, freemem, loadavg, platform, totalmem } from "node:os";
import { isAbsolute } from "node:path";
import { buildSnapshot, type MemorySnapshot } from "../../recursos/snapshot.ts";
import { estimatedProfileFor, profileLabel, profileLevelRange, type ProfileName, type ResolvedProfile } from "../../recursos/perfiles.ts";
import { ErrorHttp, esc, html, json, redirigir, type Respuesta } from "../nucleo/http.ts";
import { botonAccion, cookieFlash, fecha, formulario, insignia, pagina, pendiente, tarjeta } from "../nucleo/plantilla.ts";
import { actores, cookieSesionBorrada, volver, type Ctx, type Rutas } from "../servidor.ts";
import { tablaMotor } from "./inicio.ts";
import { catalogoDeSerie } from "../../motores/catalogo.ts";
import { guardarRaicesAdicionales, raicesAdicionales } from "./modelos.ts";
import { ejecutarPlanLimpieza, estadoPanel, guardarConfigRecursos, htmlBloqueVivo, htmlConfigRecursos, htmlPerfilHardware, htmlPlanLimpieza, htmlResumenLimpieza, jsonEstado, liberarInactivos, liberarMotor, planLimpieza } from "./recursos-panel.ts";
import { crearClienteOllama, esUrlOllama, MODELO_OLLAMA_POR_DEFECTO, URL_OLLAMA_POR_DEFECTO } from "../../asistente/ollama.ts";

const PERFILES: ProfileName[] = ["automatico", "maxima-calidad-segura", "equilibrado", "economico"];
function describirPerfil(p: ProfileName): { nombre: string; texto: string } {
  if (p === "automatico") return { nombre: "Automático", texto: "Elige el perfil más exigente que quepa con la memoria libre medida en ese momento (máxima calidad segura, luego equilibrado, luego económico)." };
  const { minLevel, maxLevel } = profileLevelRange(p as ResolvedProfile);
  const extra: Record<ResolvedProfile, string> = {
    "maxima-calidad-segura": "No baja la precisión de los pesos y deja un margen de memoria 1,5 veces mayor. Si no cabe, avisa en lugar de degradar.",
    equilibrado: "Usa hasta todas las palancas de memoria (teselas del VAE, descarga entre etapas, pesos a RAM) con el margen normal.",
    economico: "Parte ya de descargar entre etapas y usar teselas del VAE, con margen 1,5 veces mayor: pensado para equipos justos de VRAM.",
  };
  return { nombre: profileLabel(p as ResolvedProfile), texto: `${extra[p as ResolvedProfile]} Niveles de estrategia ${minLevel}–${maxLevel}. Nunca cambia resolución, duración, pasos ni modelo. Las cifras son estimadas y falta calibrarlas en la GPU real.` };
}

const noEncontrado = (c: Ctx): Respuesta => pagina(c.v, { titulo: "No encontrado", activa: "", cuerpo: `<p>Esta página no existe. <a href="/">Volver al inicio</a>.</p>`, estado: 404 });
const esAdmin = (c: Ctx) => c.v.usuario?.rol === "admin";
const campo = (f: URLSearchParams, k: string, max = 500) => String(f.get(k) ?? "").slice(0, max);

// ---------------------------------------------------------------- Servidor del asistente (solo administración)
const URL_OPENAI_LOCAL = "http://127.0.0.1:8080";
type ServidorAsistente = "ollama" | "openai" | "personalizado";
const servidorDe = (url: string): ServidorAsistente => { const u = url.replace(/\/$/, ""); return u === URL_OLLAMA_POR_DEFECTO ? "ollama" : u === URL_OPENAI_LOCAL ? "openai" : "personalizado"; };
/** Tiempo corto: si Ollama no responde, la página sigue (muestra «no disponible»); nunca bloquea la configuración. */
const TIEMPO_COMPROBAR_MS = 1500;

/** Disponibilidad del asistente SOLO si el chat apunta al puerto de Ollama (11434); nunca lanza ni espera más de ~2 s. */
async function estadoAsistente(llmUrl: string, modelo: string | null): Promise<string> {
  if (!esUrlOllama(llmUrl)) return `<p class="nx-texto-2">El chat local no es Ollama (puerto distinto de 11434): su estado se ve arriba, en «Estado del motor» (chat local).</p>`;
  const cliente = crearClienteOllama({ baseUrl: llmUrl, modelo, tiempoMaxMs: TIEMPO_COMPROBAR_MS });
  const limite = new Promise<{ disponible: false; mensaje: string }>((r) => { const t = setTimeout(() => r({ disponible: false, mensaje: "Asistente no disponible: Ollama no respondió a tiempo." }), TIEMPO_COMPROBAR_MS + 500); t.unref?.(); });
  const d = await Promise.race([cliente.disponibilidad(), limite]).catch(() => ({ disponible: false as const, mensaje: "Asistente no disponible: no se pudo comprobar Ollama." }));
  const nombre = cliente.info().modelo;
  return d.disponible
    ? `<p>${insignia("Disponible", "ok")} Ollama responde y el modelo «${esc(d.modelo)}» está instalado.</p>`
    : `<p>${insignia("No disponible", "aviso")} ${esc(d.mensaje)}</p><p class="nx-texto-2 nx-pequeno">Modelo esperado: «${esc(nombre)}»${modelo ? "" : ` (por defecto; cámbialo en «Modelo de chat» si usas otro, p. ej. ${esc(MODELO_OLLAMA_POR_DEFECTO)})`}.</p>`;
}

async function tarjetaAsistente(c: Ctx, llmUrl: string, modelo: string | null): Promise<string> {
  if (!esAdmin(c)) return "";
  const actual = servidorDe(llmUrl);
  const op = (v: ServidorAsistente, t: string) => `<option value="${v}"${actual === v ? " selected" : ""}>${esc(t)}</option>`;
  const form = formulario(c.v, "/configuracion/asistente", `<div class="nx-form">
<label for="as-servidor">Servidor del asistente<select id="as-servidor" name="servidor">${op("ollama", "Ollama (127.0.0.1:11434)")}${op("openai", "OpenAI compatible (127.0.0.1:8080)")}${op("personalizado", "Personalizado")}</select></label>
<label for="as-url">Dirección personalizada (solo si eliges «Personalizado»; debe ser local)<input id="as-url" name="url" value="${esc(actual === "personalizado" ? llmUrl : "")}" maxlength="100" inputmode="url" placeholder="http://127.0.0.1:1234"></label>
<div class="nx-acciones"><button type="submit" class="nx-boton nx-boton--primario">Usar este servidor</button></div></div>`);
  return tarjeta("Servidor del asistente", `<p class="nx-texto-2">Elige qué programa local responde al asistente de prompts. Fija la «Dirección del chat local» (actual: <code>${esc(llmUrl)}</code>). Con Ollama, antes de un trabajo pesado se descarga el modelo de la memoria para liberar VRAM.</p>${form}${await estadoAsistente(llmUrl, modelo)}`);
}

// ---------------------------------------------------------------- Configuración
async function paginaConfiguracion(c: Ctx): Promise<Respuesta> {
  const aj = await c.s.ajustes();
  const estado = await c.s.motor.estado();
  const admin = esAdmin(c);
  const extraModelos = admin ? (await raicesAdicionales(c.s)).join("\n") : "";
  const dis = admin ? "" : " disabled";
  const opciones = PERFILES.map((p) => `<option value="${p}"${aj.perfil === p ? " selected" : ""}>${esc(describirPerfil(p).nombre)}</option>`).join("");
  const campos = `<div class="nx-form">
<label>Dirección de ComfyUI <input name="comfyUrl" value="${esc(aj.comfyUrl)}" required maxlength="100" inputmode="url"${dis}></label>
<label>Dirección del chat local <input name="llmUrl" value="${esc(aj.llmUrl)}" required maxlength="100" inputmode="url"${dis}></label>
<label>Modelo de chat (opcional) <input name="llmModelo" value="${esc(aj.llmModelo ?? "")}" maxlength="200"${dis}></label>
<label>Perfil de recursos <select name="perfil"${dis}>${opciones}</select></label>
${admin ? `<label>Carpeta de modelos (opcional) <input name="carpetaModelos" value="${esc(aj.carpetaModelos ?? "")}" maxlength="300"></label>` : ""}
${admin ? `<label>Otras carpetas de modelos (una por línea: D:\\lora, D:\\text_encoders, ComfyUI\\models…) <textarea name="carpetasModelosExtra" rows="4" maxlength="8000" placeholder="Rutas absolutas existentes; sin rutas de red (\\\\) ni «C:carpeta»">${esc(extraModelos)}</textarea></label>` : ""}
${admin ? `<p class="nx-pequeno">Para varios discos (SSD externo, carpetas en evaluación) usa mejor <a href="/modelos/ubicaciones">Modelos y LoRA → Ubicaciones</a>: reconoce el disco aunque cambie de letra y avisa si se desconecta. Estas carpetas se pueden migrar allí con un botón.</p>` : ""}
${admin ? `<div class="nx-acciones"><button type="submit" class="nx-boton nx-boton--primario">Guardar ajustes</button></div>` : `<p class="nx-texto-2">Solo la administración puede cambiar estos ajustes.</p>`}</div>`;
  const perfiles = `<ul>${PERFILES.map((p) => { const d = describirPerfil(p); return `<li><strong>${esc(d.nombre)}</strong>${aj.perfil === p ? " " + insignia("Activo", "ok") : ""}<br><span class="nx-texto-2 nx-pequeno">${esc(d.texto)}</span></li>`; }).join("")}</ul>`;
  const comprobar = admin ? botonAccion(c.v, "/configuracion/comprobar", "Comprobar ahora") : "";
  const cuerpo = `
${tarjeta("Ajustes del motor", admin ? formulario(c.v, "/configuracion", campos) : `<div>${campos}</div>`)}
${await tarjetaAsistente(c, aj.llmUrl, aj.llmModelo)}
${tarjeta("Perfiles de recursos", perfiles)}
${await htmlConfigRecursos(c, admin)}
${tarjeta("Estado del motor", `${tablaMotor(estado)}<p class="nx-texto-2 nx-pequeno">Comprobado ${esc(fecha(estado.comprobadoEn))}. Las direcciones solo pueden ser locales (127.0.0.1).</p>${comprobar}`)}
${tarjeta("Cambiar mi contraseña", formulario(c.v, "/configuracion/contrasena", `<div class="nx-form">
<label>Contraseña actual <input name="actual" type="password" required autocomplete="current-password" maxlength="200"></label>
<label>Contraseña nueva (mínimo 10 caracteres) <input name="nueva" type="password" required minlength="10" maxlength="200" autocomplete="new-password"></label>
<label>Repite la contraseña nueva <input name="repetir" type="password" required minlength="10" maxlength="200" autocomplete="new-password"></label>
<div class="nx-acciones"><button type="submit" class="nx-boton nx-boton--primario">Cambiar contraseña</button></div></div>`) + `<p class="nx-texto-2 nx-pequeno">Al cambiarla se cierran todas tus sesiones y tendrás que entrar de nuevo.</p>`)}`;
  return pagina(c.v, { titulo: "Configuración", activa: "configuracion", cuerpo });
}

// ---------------------------------------------------------------- Usuarios
async function paginaUsuarios(c: Ctx, informe = ""): Promise<Respuesta> {
  const yo = c.v.usuario!;
  const a = actores(yo).compartir;
  const [lista, auditoria] = await Promise.all([c.s.sesiones.listar(), c.s.compartir.auditoriaGeneral(a)]);
  const filas = lista.map((u) => {
    const propio = u.id === yo.id;
    const id = encodeURIComponent(u.id);
    const activar = botonAccion(c.v, `/usuarios/${id}/activo`, u.activo ? "Desactivar" : "Activar", { campos: { activo: u.activo ? "0" : "1" }, clase: "nx-boton--pequeno", desactivado: propio && u.activo ? "No puedes desactivar tu propia cuenta." : null });
    const reset = `<details><summary>Restablecer contraseña</summary>${formulario(c.v, `/usuarios/${id}/contrasena`, `<label>Nueva contraseña para ${esc(u.nombre)} <input name="nueva" type="password" required minlength="10" maxlength="200" autocomplete="new-password"></label><button type="submit" class="nx-boton nx-boton--pequeno">Restablecer</button>`)}</details>`;
    const eliminar = propio ? `<span class="nx-texto-2 nx-pequeno">Es tu cuenta.</span>` : `<details><summary>Eliminar</summary>${formulario(c.v, `/usuarios/${id}/eliminar`, `<fieldset><legend>¿Qué hacer con lo privado de ${esc(u.nombre)}?</legend>
<label><input type="radio" name="privados" value="borrar" required> Borrarlo</label>
<label><input type="radio" name="privados" value="reasignar" required> Reasignarlo a mi cuenta</label></fieldset>
<p class="nx-texto-2 nx-pequeno">Lo compartido pasa siempre a mi cuenta. No se puede deshacer.</p>
<button type="submit" class="nx-boton nx-boton--peligro nx-boton--pequeno" data-confirmar="¿Eliminar a ${esc(u.nombre)}?">Eliminar usuario</button>`)}</details>`;
    return `<tr><td>${esc(u.nombre)}</td><td>${u.rol === "admin" ? "Administración" : "Invitado"}</td><td>${u.activo ? insignia("Activo", "ok") : insignia("Desactivado", "aviso")}</td><td>${esc(fecha(u.creadoEn))}</td><td>${activar} ${reset} ${eliminar}</td></tr>`;
  }).join("");
  const aud = [...auditoria].sort((x, y) => y.en.localeCompare(x.en)).slice(0, 100);
  const filasAud = aud.map((x) => `<tr><td>${esc(fecha(x.en))}</td><td>${esc(x.accion)}</td><td>${esc(x.actorId)}</td><td>${esc(x.sobreUsuarios.join(", ") || "—")}</td><td>${esc(x.elementoId ?? "—")}</td><td>${esc(x.detalle)}</td></tr>`).join("");
  const cuerpo = `${informe}
${tarjeta("Usuarios", `<div class="nx-tabla-envoltura"><table class="nx-tabla"><caption class="nx-pequeno nx-texto-2">Cuentas del laboratorio</caption><thead><tr><th scope="col">Usuario</th><th scope="col">Rol</th><th scope="col">Estado</th><th scope="col">Creado</th><th scope="col">Acciones</th></tr></thead><tbody>${filas}</tbody></table></div>`)}
${tarjeta("Crear usuario", formulario(c.v, "/usuarios/crear", `<div class="nx-form">
<label>Nombre (3–32: minúsculas, números, «_» o «-») <input name="nombre" required minlength="3" maxlength="32" pattern="[a-z0-9_\\-]{3,32}" autocomplete="off"></label>
<label>Rol <select name="rol"><option value="guest">Invitado</option><option value="admin">Administración</option></select></label>
<label>Contraseña (mínimo 10 caracteres) <input name="contrasena" type="password" required minlength="10" maxlength="200" autocomplete="new-password"></label>
<div class="nx-acciones"><button type="submit" class="nx-boton nx-boton--primario">Crear usuario</button></div></div>`))}
${tarjeta("Migración de datos antiguos", `<p class="nx-texto-2">Los registros anteriores al modo multiusuario pasan a privados. Se puede repetir sin riesgo: lo ya migrado no cambia.</p>${botonAccion(c.v, "/usuarios/migrar", "Migrar ahora")}`)}
${tarjeta("Auditoría general", aud.length ? `<div class="nx-tabla-envoltura"><table class="nx-tabla"><caption class="nx-pequeno nx-texto-2">Últimos ${aud.length} hechos de compartir, transferir y bajas</caption><thead><tr><th scope="col">Fecha</th><th scope="col">Acción</th><th scope="col">Quién</th><th scope="col">Sobre</th><th scope="col">Elemento</th><th scope="col">Detalle</th></tr></thead><tbody>${filasAud}</tbody></table></div>` : `<p class="nx-vacio-grande">Todavía no hay hechos registrados.</p>`)}`;
  return pagina(c.v, { titulo: "Usuarios", activa: "usuarios", cuerpo });
}

// ---------------------------------------------------------------- Recursos
const mb = (n: number | null | undefined) => (n === null || n === undefined ? "—" : n >= 1024 ? `${(n / 1024).toFixed(1).replace(".", ",")} GB` : `${n} MB`);

async function paginaRecursos(c: Ctx): Promise<Respuesta> {
  const u = c.v.usuario!;
  const a = actores(u);
  const [estado, aj, disp, trabajos] = await Promise.all([c.s.motor.estado(), c.s.ajustes(), c.s.trabajos.disponibilidad(), c.s.trabajos.listar(a.trabajos, { todos: u.rol === "admin" })]);
  const gpu0 = Array.isArray(estado.gpu) ? estado.gpu[0] : null;
  const nCpu = cpus().length;
  const carga = platform() === "win32" ? null : Math.min(100, Math.round((loadavg()[0] / Math.max(1, nCpu)) * 100));
  const snap: MemorySnapshot = buildSnapshot({
    ramUsableMB: Math.round(totalmem() / 2 ** 20), ramAvailableMB: Math.round(freemem() / 2 ** 20), gpuName: gpu0?.nombre ?? null, cpuLoadPct: carga,
    nvidia: gpu0 ? { vramTotalMB: gpu0.vramTotalMB, vramFreeMB: gpu0.vramLibreMB, vramUsedMB: gpu0.vramTotalMB - gpu0.vramLibreMB, tempC: null, utilPct: null } : null,
  });
  const equipo = `<ul>
<li>RAM del equipo: ${esc(mb(snap.ramUsableMB))} en total, ${esc(mb(snap.ramAvailableMB))} libres${snap.ramInstalledNominalGB ? ` (clase de ${snap.ramInstalledNominalGB} GB)` : ""}.</li>
<li>CPU: ${nCpu} núcleos${carga === null ? "; la carga no se mide en Windows desde aquí." : `, carga reciente aproximada ${carga} %.`}</li>
<li>GPU NVIDIA (nvidia-smi): ${Array.isArray(estado.gpu) ? esc(estado.gpu.map((g) => `${g.nombre}: ${mb(g.vramLibreMB)} libres de ${mb(g.vramTotalMB)}`).join("; ")) : esc(estado.gpu.motivo)}</li>
${estado.comfy.ok ? `<li>Dispositivos de ComfyUI: ${estado.comfy.dispositivos.length ? esc(estado.comfy.dispositivos.map((d) => `${d.nombre}: ${mb(d.vramLibreMB)} libres de ${mb(d.vramTotalMB)}`).join("; ")) : "ninguno informado"}.</li>` : `<li>Dispositivos de ComfyUI: no disponibles (${esc(estado.comfy.motivo)})</li>`}
</ul><p class="nx-texto-2 nx-pequeno">Medido ahora en este equipo (${esc(platform())}).</p>`;
  const perfil = describirPerfil(aj.perfil);
  const est = estimatedProfileFor(snap);
  const perfilHtml = `<p><strong>${esc(perfil.nombre)}</strong></p><p class="nx-texto-2">${esc(perfil.texto)}</p>${est ? `<p class="nx-pequeno">Para un equipo de esta clase (${est.vramGB} GB de VRAM, ${est.ramGB} GB de RAM) la tabla orientativa sugiere «${esc(profileLabel(est.profile))}»: ${esc(est.note)} <em>(ESTIMADO, no medido)</em></p>` : ""}<p><a href="/configuracion">Cambiar perfil</a></p>`;
  const n = (e: string) => trabajos.filter((t) => t.estado === e).length;
  const nPend = n("pendiente-validacion");
  const cola = `<ul><li>En cola: ${n("en-cola")}</li><li>Ejecutando: ${n("ejecutando")}</li><li>Pendientes de validación: ${nPend}</li></ul><p class="nx-texto-2 nx-pequeno">${u.rol === "admin" ? "Cuenta todos los trabajos de todos los usuarios." : "Cuenta solo tus trabajos."} <a href="/cola">Abrir la cola</a></p>`;
  const tipos = Object.entries(disp).sort(([x], [y]) => x.localeCompare(y));
  const dispHtml = tipos.length
    ? `<div class="nx-tabla-envoltura"><table class="nx-tabla"><thead><tr><th scope="col">Tipo de trabajo</th><th scope="col">Estado</th><th scope="col">Motivo</th></tr></thead><tbody>${tipos.map(([t, m]) => `<tr><td>${esc(t)}</td><td>${m === null ? insignia("Disponible", "ok") : insignia("Pendiente de validación", "aviso")}</td><td>${esc(m ?? "—")}</td></tr>`).join("")}</tbody></table></div>`
    : `<p class="nx-vacio-grande">No hay ejecutores registrados.</p>`;
  const explicacion = pendiente("«Pendiente de validación» significa que ese tipo de trabajo necesita ComfyUI en marcha, una GPU y modelos instalados, y aquí no se ha podido comprobar que existan.", "La cola no inventa resultados: guarda el trabajo y lo deja en espera. Cuando el motor esté disponible puedes reintentarlo desde la cola. Nada de lo que depende de la GPU se ha validado todavía en el PC con la RTX 5070 Ti.");
  const admin = u.rol === "admin";
  const panel = admin ? `<link rel="stylesheet" href="/estatico/recursos.css"><script src="/estatico/recursos.js" defer></script>
<div id="rec-vivo" data-url="/recursos/vivo" data-cada-ms="5000">${await htmlBloqueVivo(c)}</div>
${await htmlPerfilHardware(c)}
${htmlResumenLimpieza(c, estadoPanel(c).ajustes.limpieza)}` : "";
  const cuerpo = `${explicacion}
${panel}
<div class="nx-rejilla nx-rejilla--2">
${tarjeta("Equipo", equipo)}
${tarjeta("Motor", `${tablaMotor(estado)}<p class="nx-texto-2 nx-pequeno">Comprobado ${esc(fecha(estado.comprobadoEn))}.</p>`)}
${tarjeta("Perfil activo", perfilHtml)}
${tarjeta("Cola", cola)}
</div>
${tarjeta("Disponibilidad por tipo de trabajo", dispHtml)}
${await tarjetaGuardian(c)}
${tarjetaMotores()}
${c.v.usuario!.rol === "admin" ? tarjeta("Recuperación al arrancar", informeArranque(c)) : ""}`;
  return pagina(c.v, { titulo: "Recursos de procesamiento", activa: "recursos", cuerpo });
}

/** Reservas, procesos externos en la GPU y última decisión de admisión (sin GPU: se dice, no se inventa). */
async function tarjetaGuardian(c: Ctx): Promise<string> {
  const g = c.s.guardian;
  if (!g) return tarjeta("Protección de recursos", `<p class="nx-texto-2">El guardián de recursos está desactivado.</p>`);
  // Solo administración: los procesos de la GPU (programas del dueño del equipo), la última decisión (trabajos de otras
  // personas) y la medición (lanza nvidia-smi en cada visita) no se muestran ni se disparan para invitados.
  if (!esAdmin(c)) return tarjeta("Protección de recursos", `<p class="nx-texto-2">Antes de cada trabajo la cola mide el equipo y espera (cancelable) si falta memoria, disco o la GPU está caliente; nunca baja la calidad en silencio.</p><p class="nx-texto-2 nx-pequeno">El detalle (procesos que usan la GPU, reservas y última decisión) solo lo ve la administración.</p>`);
  const inv = await g.medir().catch(() => null);
  const { reservas: r, ultima } = g.estado();
  const ext = inv?.procesosExternosGpu ?? [];
  const lista = `<ul>
<li>RAM reservada para Windows y otras aplicaciones: ${esc(mb(r.ramWindowsMB))}</li>
<li>VRAM reservada para el escritorio: ${esc(mb(r.vramEscritorioMB))}</li>
<li>Disco temporal mínimo libre: ${esc(mb(r.discoTemporalMinMB))}${inv?.discoTemporal ? ` (ahora libres ${esc(mb(inv.discoTemporal.freeMB))})` : ""}</li>
<li>Temperatura de GPU: se espera a partir de ${r.tempGpuMaxC} °C y se reanuda por debajo de ${r.tempGpuReanudarC} °C${inv?.gpu?.tempC != null ? ` (ahora ${inv.gpu.tempC} °C)` : ""}. No se cambian límites eléctricos ni térmicos.</li>
<li>Otros programas usando la GPU: ${ext.length ? esc(ext.map((p) => `${p.processName}${p.usedMemoryMB != null ? ` (${mb(p.usedMemoryMB)})` : ""}`).join(", ")) + " — se espera a que liberen memoria; nunca se cierran" : inv?.gpu ? "ninguno" : "no se puede saber sin nvidia-smi"}</li>
</ul>`;
  const dec = ultima ? `<p><strong>Última comprobación</strong> (${esc(ultima.tipo)}, ${esc(fecha(ultima.en))}): ${insignia(ultima.decision === "admitir" ? "Admitido" : ultima.decision === "esperar" ? "En espera" : "Rechazado", ultima.decision === "admitir" ? "ok" : "aviso")} ${esc(ultima.motivo)}</p>` : `<p class="nx-texto-2">Todavía no se ha comprobado ningún trabajo pesado en esta sesión.</p>`;
  const avisos = inv?.avisos.length ? `<p class="nx-texto-2 nx-pequeno">${esc(inv.avisos.join(" "))}</p>` : "";
  return tarjeta("Protección de recursos", `${lista}${dec}${avisos}<p class="nx-texto-2 nx-pequeno">Antes de cada trabajo la cola mide el equipo y espera (cancelable) si falta memoria, disco o la GPU está caliente; si solo cabría bajando la calidad, no lo ejecuta y explica por qué. Valores por defecto ESTIMADOS: se calibrarán con mediciones en el PC.</p>`);
}

const NIVEL_TONO: Record<string, "ok" | "aviso"> = { "Probado con hardware real": "ok", "Probado automáticamente": "ok" };
/** Catálogo del Nexus AI Engine: motores aliados (ComfyUI no se sustituye) y su nivel de validación real. */
function tarjetaMotores(): string {
  const filas = catalogoDeSerie().map((m) => `<tr><td>${esc(m.nombre)}</td><td>${esc(m.operaciones.join(", "))}</td><td>${m.pesado ? "Pesado (GPU)" : "Ligero"}</td><td>${insignia(m.validacion, NIVEL_TONO[m.validacion] ?? "aviso")}</td></tr>`).join("");
  return tarjeta("Motores (Nexus AI Engine)", `<div class="nx-tabla-envoltura"><table class="nx-tabla"><thead><tr><th scope="col">Motor</th><th scope="col">Operaciones</th><th scope="col">Clase</th><th scope="col">Validación</th></tr></thead><tbody>${filas}</tbody></table></div><p class="nx-texto-2 nx-pequeno">Los motores son aliados: la selección automática prioriza estabilidad, validación y calidad, y la velocidad solo desempata. Nunca se cargan dos motores pesados a la vez. «Pendiente de GPU» = aún no probado en la RTX 5070 Ti.</p>`);
}

export function registrar(r: Rutas) {
  r.get("/configuracion", (_p, c) => paginaConfiguracion(c));
  r.post("/configuracion", async (p, c) => {
    if (!esAdmin(c)) throw new ErrorHttp(403, "Solo la administración puede cambiar los ajustes.");
    const f = await p.formulario();
    const carpeta = campo(f, "carpetaModelos", 301).trim();
    if (carpeta && (carpeta.length > 300 || carpeta.includes("\0") || !isAbsolute(carpeta))) return volver("/configuracion", "error", "La carpeta de modelos debe ser una ruta absoluta válida (o dejarse vacía).");
    const perfil = campo(f, "perfil", 40) as ProfileName;
    const modelo = campo(f, "llmModelo", 201).trim();
    try {
      await c.s.guardarAjustes({ comfyUrl: campo(f, "comfyUrl", 200).trim(), llmUrl: campo(f, "llmUrl", 200).trim(), llmModelo: modelo || null, perfil, carpetaModelos: carpeta || null });
    } catch (e) {
      return volver("/configuracion", "error", (e as Error).message);
    }
    await c.s.motor.estado(true);
    if (f.has("carpetasModelosExtra")) {
      const r = await guardarRaicesAdicionales(c.s, campo(f, "carpetasModelosExtra", 8200));
      if (r.errores.length) return volver("/configuracion", "aviso", `Ajustes guardados. Carpetas adicionales: ${r.guardadas} válidas; ${r.errores.slice(0, 2).join(" · ")}`.slice(0, 380));
    }
    return volver("/configuracion", "ok", "Ajustes guardados y estado del motor comprobado de nuevo.");
  });
  r.post("/configuracion/asistente", async (p, c) => {
    if (!esAdmin(c)) throw new ErrorHttp(403, "Solo la administración puede cambiar el servidor del asistente.");
    const f = await p.formulario();
    const servidor = campo(f, "servidor", 20);
    const url = servidor === "ollama" ? URL_OLLAMA_POR_DEFECTO : servidor === "openai" ? URL_OPENAI_LOCAL : servidor === "personalizado" ? campo(f, "url", 101).trim() : "";
    if (!url) return volver("/configuracion", "error", servidor === "personalizado" ? "Escribe la dirección local del servidor (p. ej. http://127.0.0.1:1234)." : "Elige un servidor del asistente.");
    try { await c.s.guardarAjustes({ llmUrl: url }); } catch (e) { return volver("/configuracion", "error", (e as Error).message); }
    await c.s.motor.estado(true);
    return volver("/configuracion", "ok", `Servidor del asistente fijado en ${url}.`);
  });
  r.post("/configuracion/comprobar", async (_p, c) => {
    if (!esAdmin(c)) throw new ErrorHttp(403, "Solo la administración puede forzar la comprobación.");
    const e = await c.s.motor.estado(true);
    const ok = (b: boolean) => (b ? "sí" : "no");
    return volver("/configuracion", "ok", `Comprobado: ComfyUI ${ok(e.comfy.ok)}, chat local ${ok(e.llm.ok)}, ffmpeg ${ok(e.ffmpeg.ok)}, GPU ${ok(Array.isArray(e.gpu))}.`);
  });
  r.post("/configuracion/contrasena", async (p, c) => {
    const u = c.v.usuario!;
    const f = await p.formulario();
    const actual = campo(f, "actual", 200), nueva = campo(f, "nueva", 201), repetir = campo(f, "repetir", 201);
    if (nueva !== repetir) return volver("/configuracion", "error", "Las contraseñas nuevas no coinciden.");
    try {
      if (!(await c.s.sesiones.verificarContrasena(u.id, actual))) return volver("/configuracion", "error", "La contraseña actual no es correcta.");
    } catch (e) { return volver("/configuracion", "error", (e as Error).message); }
    await c.s.sesiones.cambiarContrasena(u.id, nueva);
    return redirigir("/entrar", { "set-cookie": [cookieSesionBorrada(), cookieFlash({ tipo: "ok", texto: "Contraseña cambiada. Entra de nuevo." })] });
  });

  r.get("/recursos", (_p, c) => paginaRecursos(c));
  r.get("/recursos/vivo", async (_p, c) => (esAdmin(c) ? html(await htmlBloqueVivo(c)) : noEncontrado(c)));
  r.get("/api/recursos/estado", async (_p, c) => { if (!esAdmin(c)) throw new ErrorHttp(403, "Solo la administración puede ver el estado de los recursos."); return json(await jsonEstado(c)); });
  r.post("/recursos/liberar", async (p, c) => {
    if (!esAdmin(c)) throw new ErrorHttp(403, "Solo la administración puede liberar motores.");
    const r = await liberarMotor(c, campo(await p.formulario(), "motor", 120));
    return volver("/recursos", r.ok ? "ok" : "aviso", r.texto);
  });
  r.post("/recursos/liberar-inactivos", async (_p, c) => {
    if (!esAdmin(c)) throw new ErrorHttp(403, "Solo la administración puede liberar motores.");
    const r = await liberarInactivos(c);
    return volver("/recursos", r.ok ? "ok" : "aviso", r.texto);
  });
  r.get("/recursos/limpieza", async (_p, c) => {
    if (!esAdmin(c)) return noEncontrado(c);
    const plan = await planLimpieza(c);
    return pagina(c.v, { titulo: "Limpieza de temporales", activa: "recursos", cuerpo: `<link rel="stylesheet" href="/estatico/recursos.css">${htmlPlanLimpieza(c, plan, estadoPanel(c).ajustes.limpieza)}` });
  });
  r.post("/recursos/limpieza/ejecutar", async (p, c) => {
    if (!esAdmin(c)) throw new ErrorHttp(403, "Solo la administración puede limpiar.");
    const f = await p.formulario();
    if (f.get("confirmo") !== "1") return volver("/recursos/limpieza", "error", "Marca la confirmación para borrar.");
    const res = await ejecutarPlanLimpieza(c, campo(f, "huella", 70));
    if (!res.ok) return volver("/recursos/limpieza", "error", res.motivo);
    return volver("/recursos/limpieza", res.omitidos.length ? "aviso" : "ok", `Limpieza hecha: ${res.borrados} elemento(s), ${mb(res.bytesLiberados / 1048576)} liberados.${res.omitidos.length ? ` Omitidos: ${res.omitidos.length}.` : ""}`);
  });
  r.post("/configuracion/recursos", async (p, c) => {
    if (!esAdmin(c)) throw new ErrorHttp(403, "Solo la administración puede cambiar estos ajustes.");
    const res = await guardarConfigRecursos(c, await p.formulario());
    return volver("/configuracion", res.ok ? "ok" : "aviso", res.mensajes.join(" ").slice(0, 380));
  });

  r.get("/usuarios", (_p, c) => (esAdmin(c) ? paginaUsuarios(c) : noEncontrado(c)));
  r.post("/usuarios/crear", async (p, c) => {
    if (!esAdmin(c)) return noEncontrado(c);
    const f = await p.formulario();
    const rol = campo(f, "rol", 10);
    const nuevo = await c.s.sesiones.crearUsuario({ nombre: campo(f, "nombre", 100), rol: rol as "admin" | "guest", contrasena: campo(f, "contrasena", 201) });
    return volver("/usuarios", "ok", `Usuario «${nuevo.nombre}» creado.`);
  });
  r.post("/usuarios/migrar", async (_p, c) => {
    if (!esAdmin(c)) return noEncontrado(c);
    const i = await c.s.compartir.migrar(actores(c.v.usuario!).compartir);
    const informe = tarjeta("Informe de migración", `<ul><li>Revisados: ${i.revisados}</li><li>Migrados: ${i.migrados}</li><li>Ya actualizados: ${i.yaActualizados}</li><li>Sin dueño (solo administración): ${i.sinDueno.length}</li><li>Autorizaciones limpiadas: ${i.autorizacionesLimpiadas}</li></ul>`);
    return paginaUsuarios(c, informe);
  });
  r.post("/usuarios/:id/activo", async (p, c) => {
    if (!esAdmin(c)) return noEncontrado(c);
    const activo = campo(await p.formulario(), "activo", 2) === "1";
    if (!activo && p.params.id === c.v.usuario!.id) return volver("/usuarios", "error", "No puedes desactivar tu propia cuenta.");
    await c.s.sesiones.cambiarActivo(p.params.id, activo);
    return volver("/usuarios", "ok", activo ? "Usuario activado." : "Usuario desactivado y sus sesiones cerradas.");
  });
  r.post("/usuarios/:id/contrasena", async (p, c) => {
    if (!esAdmin(c)) return noEncontrado(c);
    await c.s.sesiones.cambiarContrasena(p.params.id, campo(await p.formulario(), "nueva", 201));
    if (p.params.id === c.v.usuario!.id) return redirigir("/entrar", { "set-cookie": [cookieSesionBorrada(), cookieFlash({ tipo: "ok", texto: "Contraseña cambiada. Entra de nuevo." })] });
    return volver("/usuarios", "ok", "Contraseña restablecida y sesiones de ese usuario cerradas.");
  });
  r.post("/usuarios/:id/eliminar", async (p, c) => {
    if (!esAdmin(c)) return noEncontrado(c);
    const privados = campo(await p.formulario(), "privados", 12);
    if (privados !== "borrar" && privados !== "reasignar") return volver("/usuarios", "error", "Elige qué hacer con lo privado: borrar o reasignar.");
    const id = p.params.id;
    if (id === c.v.usuario!.id) return volver("/usuarios", "error", "No puedes eliminar tu propia cuenta.");
    const objetivo = await c.s.sesiones.obtener(id);
    if (!objetivo) return volver("/usuarios", "error", "Usuario no encontrado.");
    if (objetivo.rol === "admin" && (await c.s.sesiones.listar()).filter((x) => x.rol === "admin").length <= 1) return volver("/usuarios", "error", "No se puede eliminar la última cuenta de administración.");
    const inf = await c.s.eliminarUsuario(c.v.usuario!, id, privados);
    return volver("/usuarios", "ok", `Usuario eliminado. Privados ${privados === "borrar" ? "borrados" : "reasignados"}: ${inf.privadosAfectados}; gestionados por la administración: ${inf.gestionadosPorAdmin}.`);
  });
}

/** Lo que se reparó en el último arranque (workflows a medias, intenciones, trabajos reanudados, mensajes interrumpidos). */
function informeArranque(c: Ctx): string {
  const a = c.s.ultimoArranque();
  if (!a) return `<p class="nx-texto-2">Este proceso no ha registrado un arranque (servicios creados sin arrancar).</p>`;
  const i = a.informe as { temporales: number; trabajos: { reanudados: number; fallidos: number }; chats: number; workflows: Record<string, unknown>; compartir: Record<string, unknown> };
  const n = (v: unknown) => (Array.isArray(v) ? v.length : typeof v === "number" ? v : 0);
  const filas: [string, number][] = [
    ["Archivos temporales huérfanos borrados", i.temporales],
    ["Trabajos reanudados tras el reinicio", i.trabajos.reanudados],
    ["Trabajos fallidos por demasiadas interrupciones", i.trabajos.fallidos],
    ["Mensajes del asistente marcados «incompleto»", i.chats],
    ["Workflows completados / descartados / dañados", n(i.workflows.completados) + n(i.workflows.descartados) + n(i.workflows.danados)],
    ["Operaciones de compartir completadas", n(i.compartir.elementosCompletados) + n(i.compartir.bajasCompletadas)],
  ];
  return `<p class="nx-texto-2 nx-pequeno">Arranque: ${esc(fecha(a.en))}.</p><div class="nx-tabla-envoltura"><table class="nx-tabla"><caption class="nx-pequeno nx-texto-2">Reparaciones automáticas</caption><tbody>${filas.map(([k, v]) => `<tr><th scope="row">${esc(k)}</th><td>${v}</td></tr>`).join("")}</tbody></table></div>`;
}

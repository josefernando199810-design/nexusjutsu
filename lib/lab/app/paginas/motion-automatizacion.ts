// Aplicación de laboratorio — Motion Graphics · «Automatización» (Prioridad 9): modo sencillo + guardar/duplicar flujos.
// Qué hace: formulario «descripción + herramienta» → flujo de nodos propuesto (lib/lab/motion/flujos/modo-sencillo.ts) mostrado
// como LISTA de nodos con estado (listo / bloqueado y por qué); guardar, ver, duplicar y borrar flujos propios.
// Almacenamiento: tabla `flujos-motion` (JSON atómico del almacén común) con un registro por flujo y `ownerId`: cada usuario
// solo ve y toca los suyos (lo ajeno = «no encontrado»). El flujo guardado se vuelve a validar con cargarFlujo al leerlo.
// Ejecución: «Ejecutar flujo» (solo el dueño) encola el trabajo "motion-flujo" (ejecutores/motion-flujo.ts): lanza los nodos «listo»
// con el render real de ffmpeg; los de IA/voz/3D salen bloqueados con su motivo y NO se simulan; nada se publica.
// Editor visual (arrastrar nodos): no existe en el laboratorio (sin React); ver docs/lab/investigacion/MOTION_NODOS.md.
// El borrado de usuario limpia esta tabla (ejecutores/motion-limpieza.ts, llamado desde paginas/sistema.ts).
// Sin verificar: muchos flujos a la vez.
import { join } from "node:path";
import { esc, ErrorHttp } from "../nucleo/http.ts";
import { crearAlmacenArchivo } from "../nucleo/almacen.ts";
import { botonAccion, campoCsrf, insignia, pagina, tarjeta } from "../nucleo/plantilla.ts";
import { actores, volver, type Ctx, type Rutas } from "../servidor.ts";
import { TIPO_FLUJO } from "../ejecutores/motion-flujo.ts";
import { LIMITES } from "../ejecutores/motion.ts";
import {
  cargarFlujo, duplicarFlujo, guardarFlujo, planificar, proponerFlujo, tipoNodo,
  type Flujo, type HerramientaFlujo, type PlanFlujo,
} from "../../motion/flujos/index.ts";

type FilaFlujo = { id: string; ownerId: string; nombre: string; json: string; actualizadoEn: string };
export const MAX_FLUJOS_POR_USUARIO = 50;
const HERRAMIENTAS: [HerramientaFlujo, string][] = [["historias", "Historias animadas"], ["publicidad", "Publicidad animada"], ["creativa", "Animación creativa"]];
const BASE = "/motion-graphics/automatizacion";
const tabla = (c: Ctx) => crearAlmacenArchivo<FilaFlujo>(join(c.s.datos, "tablas"), "flujos-motion");
const ahora = () => new Date().toISOString();
const idNuevo = () => `f-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

function listaNodos(f: Flujo, plan: PlanFlujo): string {
  const filas = plan.nodos.map((n, i) => {
    const nodo = f.nodos.find((x) => x.id === n.id)!;
    const def = tipoNodo(n.tipo)!;
    const entradas = f.conexiones.filter((c) => c.hasta === n.id).map((c) => c.desde).join(", ") || "—";
    const params = Object.entries(nodo.parametros).map(([k, v]) => `${k}=${String(v).slice(0, 60)}`).join("; ") || "—";
    return `<tr data-nodo="${esc(n.id)}"><th scope="row">${i + 1}. ${esc(def.etiqueta)}</th><td>${n.estado === "listo" ? insignia("Listo", "ok") : insignia("Bloqueado", "pendiente")}${n.motivos.map((m) => `<div class="nx-pequeno">${esc(m)}</div>`).join("")}</td><td class="nx-pequeno">${esc(entradas)}</td><td class="nx-pequeno">${esc(params)}</td></tr>`;
  }).join("");
  return `<div class="nx-tabla-envoltura"><table class="nx-tabla"><caption class="nx-pequeno">Nodos en orden de ejecución · ${plan.listos} listos, ${plan.bloqueados} bloqueados</caption><thead><tr><th scope="col">Nodo</th><th scope="col">Estado</th><th scope="col">Recibe de</th><th scope="col">Parámetros</th></tr></thead><tbody>${filas}</tbody></table></div>`;
}

function formProponer(c: Ctx, v: { descripcion?: string; herramienta?: string; nombre?: string } = {}): string {
  return `<form method="post" action="${BASE}/proponer" class="nx-form">${campoCsrf(c.v)}
<label for="au-descripcion">Describe el vídeo que quieres<textarea id="au-descripcion" name="descripcion" rows="4" maxlength="2000" required>${esc(v.descripcion ?? "")}</textarea><span class="nx-ayuda">Ejemplo: «Un cuento de noche sobre un zorro y la luna, vertical para TikTok, con música y subtítulos».</span></label>
<label for="au-herramienta">Herramienta<select id="au-herramienta" name="herramienta">${HERRAMIENTAS.map(([k, e]) => `<option value="${k}"${v.herramienta === k ? " selected" : ""}>${esc(e)}</option>`).join("")}</select></label>
<label for="au-nombre">Nombre del flujo (opcional)<input id="au-nombre" name="nombre" maxlength="120" value="${esc(v.nombre ?? "")}"></label>
<div class="nx-acciones"><button type="submit" class="nx-boton nx-boton--primario">Proponer flujo</button></div></form>`;
}

async function propios(c: Ctx): Promise<FilaFlujo[]> {
  return (await tabla(c).list()).filter((f) => f.ownerId === c.v.usuario!.id).sort((a, b) => b.actualizadoEn.localeCompare(a.actualizadoEn));
}
async function filaPropia(c: Ctx, id: string): Promise<FilaFlujo> {
  const f = await tabla(c).get(id);
  if (!f || f.ownerId !== c.v.usuario!.id) throw new ErrorHttp(404, "Flujo no encontrado.");
  return f;
}

async function panelGuardados(c: Ctx): Promise<string> {
  const lista = await propios(c);
  const filas = lista.map((f) => `<li><a href="${BASE}/flujo/${esc(f.id)}">${esc(f.nombre)}</a> <span class="nx-pequeno">· ${esc(f.actualizadoEn.slice(0, 16).replace("T", " "))} UTC</span>
${botonAccion(c.v, `${BASE}/flujo/${f.id}/duplicar`, "Duplicar")} ${botonAccion(c.v, `${BASE}/flujo/${f.id}/borrar`, "Borrar", { confirmar: "¿Borrar este flujo?" })}</li>`).join("");
  return tarjeta("Mis flujos guardados", lista.length ? `<ul class="nx-lista">${filas}</ul>` : `<p class="nx-pequeno">Aún no has guardado ningún flujo.</p>`);
}

const AVISO = "Aquí solo propones y guardas flujos: no ejecuta nada ni publica en redes (para ejecutar uno guardado, ábrelo y pulsa «Ejecutar flujo»). Los nodos que necesitan IA, voz o 3D salen bloqueados porque ese motor local no está disponible aquí. No hay editor visual de arrastrar nodos en el laboratorio (ver docs/lab/investigacion/MOTION_NODOS.md).";

async function vistaPrincipal(c: Ctx, extra = "", valores: Parameters<typeof formProponer>[1] = {}, estado = 200) {
  const cuerpo = `<p class="nx-texto-2">Modo sencillo: cuéntanos el vídeo y proponemos un flujo de nodos que puedes revisar, guardar y duplicar.</p>${nota(AVISO)}${extra}${tarjeta("Modo sencillo", formProponer(c, valores))}${await panelGuardados(c)}`;
  return pagina(c.v, { titulo: "Motion Graphics · Automatización", activa: "motion", cuerpo, estado });
}

function leerEntrada(f: URLSearchParams) {
  const herramienta = String(f.get("herramienta") ?? "");
  if (!HERRAMIENTAS.some(([k]) => k === herramienta)) throw new Error("Elige una herramienta válida.");
  return { descripcion: String(f.get("descripcion") ?? ""), herramienta: herramienta as HerramientaFlujo, nombre: String(f.get("nombre") ?? "").slice(0, 120) };
}

/** Nota informativa (no es un estado «pendiente de validación»: eso es solo para motores que faltan). */
const nota = (texto: string) => `<div class="nx-flash nx-flash--aviso" role="note">${esc(texto)}</div>`;
const AVISO_FLUJO = "«Ejecutar flujo» lanza solo los nodos «Listo» con el render real de ffmpeg y deja el vídeo en «Mis renders» y «Mis generaciones». Los nodos bloqueados (IA, voz, 3D) no se ejecutan ni se simulan: el informe del resultado indica el motivo de cada uno. Nada se publica en redes.";

export const TARJETA_AUTOMATIZACION = `<section class="nx-tarjeta" id="mg-automatizacion"><h2>Automatización</h2><p>Describe el vídeo y obtén un flujo de nodos inicial para revisar, guardar y duplicar. No ejecuta ni publica nada.</p><p><a class="nx-boton" href="${BASE}">Abrir automatización</a></p></section>`;

export function registrarAutomatizacion(r: Rutas) {
  r.get(BASE, (_p, c) => vistaPrincipal(c));
  r.post(`${BASE}/proponer`, async (_p, c) => {
    const f = await c.p.formulario();
    let e: ReturnType<typeof leerEntrada>;
    try { e = leerEntrada(f); } catch (x) { return vistaPrincipal(c, `<div class="nx-flash nx-flash--error" role="alert">${esc((x as Error).message)}</div>`, {}, 400); }
    try {
      const prop = proponerFlujo({ ...e, nombre: e.nombre || undefined, id: "propuesta", creadoEn: ahora() });
      const guardar = `<form method="post" action="${BASE}/guardar" class="nx-en-linea">${campoCsrf(c.v)}<input type="hidden" name="descripcion" value="${esc(e.descripcion)}"><input type="hidden" name="herramienta" value="${esc(e.herramienta)}"><input type="hidden" name="nombre" value="${esc(prop.flujo.nombre)}"><button type="submit" class="nx-boton nx-boton--primario">Guardar este flujo</button></form>`;
      const cuerpoProp = `${prop.avisos.map((a) => `<p class="nx-pequeno">${esc(a)}</p>`).join("")}<p class="nx-pequeno">Detectado: ${esc(prop.deteccion.join(", "))}</p>${listaNodos(prop.flujo, prop.plan)}${guardar}`;
      return await vistaPrincipal(c, tarjeta(`Flujo propuesto: ${prop.flujo.nombre}`, cuerpoProp), e);
    } catch (x) { return vistaPrincipal(c, `<div class="nx-flash nx-flash--error" role="alert">${esc((x as Error).message)}</div>`, e, 400); }
  });
  r.post(`${BASE}/guardar`, async (_p, c) => {
    let e: ReturnType<typeof leerEntrada>;
    try { e = leerEntrada(await c.p.formulario()); } catch (x) { return vistaPrincipal(c, `<div class="nx-flash nx-flash--error" role="alert">${esc((x as Error).message)}</div>`, {}, 400); }
    if ((await propios(c)).length >= MAX_FLUJOS_POR_USUARIO) return vistaPrincipal(c, `<div class="nx-flash nx-flash--error" role="alert">Ya tienes ${MAX_FLUJOS_POR_USUARIO} flujos guardados; borra alguno.</div>`, e, 429);
    try {
      const id = idNuevo();
      const flujo = proponerFlujo({ ...e, nombre: e.nombre || undefined, id, creadoEn: ahora() }).flujo;
      await tabla(c).insert({ id, ownerId: c.v.usuario!.id, nombre: flujo.nombre, json: guardarFlujo(flujo), actualizadoEn: ahora() });
      return volver(`${BASE}/flujo/${id}`, "ok", "Flujo guardado.");
    } catch (x) { return vistaPrincipal(c, `<div class="nx-flash nx-flash--error" role="alert">${esc((x as Error).message)}</div>`, e, 400); }
  });
  r.get(`${BASE}/flujo/:id`, async (p, c) => {
    const fila = await filaPropia(c, p.params.id);
    let cuerpo: string;
    try {
      const f = cargarFlujo(fila.json);
      const plan = planificar(f);
      const ejecutar = plan.listos > 0 ? botonAccion(c.v, `${BASE}/flujo/${fila.id}/ejecutar`, "Ejecutar flujo", { clase: "nx-boton--primario", confirmar: "¿Ejecutar los nodos listos de este flujo? Se renderizará un vídeo en tu equipo." }) : `<span class="nx-pequeno">Ningún nodo está listo: no hay nada que ejecutar.</span>`;
      cuerpo = `<p><a href="${BASE}">← Automatización</a></p>${nota(AVISO_FLUJO)}${tarjeta(f.nombre, `<p class="nx-pequeno">Herramienta: ${esc(f.herramienta ?? "—")}${f.plantilla ? " · plantilla" : ""}</p>${listaNodos(f, plan)}<div class="nx-acciones">${ejecutar} ${botonAccion(c.v, `${BASE}/flujo/${fila.id}/duplicar`, "Duplicar")}</div>`)}`;
    } catch (x) { cuerpo = `<p><a href="${BASE}">← Automatización</a></p><div class="nx-flash nx-flash--error" role="alert">El flujo guardado no es válido: ${esc((x as Error).message)}</div>`; }
    return pagina(c.v, { titulo: "Motion Graphics · Flujo", activa: "motion", cuerpo });
  });
  r.post(`${BASE}/flujo/:id/ejecutar`, async (p, c) => {
    const fila = await filaPropia(c, p.params.id); // solo el dueño: lo ajeno = «no encontrado»
    const actor = actores(c.v.usuario!).trabajos;
    const activos = (await c.s.trabajos.listar(actor)).filter((t) => t.tipo.startsWith("motion-") && (t.estado === "en-cola" || t.estado === "ejecutando")).length;
    if (activos >= LIMITES.trabajosActivos) return volver(`${BASE}/flujo/${fila.id}`, "error", `Ya tienes ${activos} renders en curso o en cola (máximo ${LIMITES.trabajosActivos}).`);
    try {
      const f = cargarFlujo(fila.json);
      if (planificar(f).listos === 0) return volver(`${BASE}/flujo/${fila.id}`, "error", "Ningún nodo del flujo está listo: no hay nada que ejecutar.");
      await c.s.trabajos.encolar(actor, { tipo: TIPO_FLUJO, titulo: `Flujo: ${f.nombre}`.slice(0, 120), parametros: { flujoId: fila.id } });
    } catch (x) { return volver(`${BASE}/flujo/${fila.id}`, "error", (x as Error).message); }
    return volver("/motion-graphics", "ok", "Flujo en cola. Sigue su progreso en «Mis renders».");
  });
  r.post(`${BASE}/flujo/:id/duplicar`, async (p, c) => {
    const fila = await filaPropia(c, p.params.id);
    if ((await propios(c)).length >= MAX_FLUJOS_POR_USUARIO) return vistaPrincipal(c, `<div class="nx-flash nx-flash--error" role="alert">Ya tienes ${MAX_FLUJOS_POR_USUARIO} flujos guardados; borra alguno.</div>`, {}, 429);
    const id = idNuevo();
    const copia = duplicarFlujo(cargarFlujo(fila.json), { id, creadoEn: ahora() });
    await tabla(c).insert({ id, ownerId: c.v.usuario!.id, nombre: copia.nombre, json: guardarFlujo(copia), actualizadoEn: ahora() });
    return volver(`${BASE}/flujo/${id}`, "ok", "Flujo duplicado.");
  });
  r.post(`${BASE}/flujo/:id/borrar`, async (p, c) => {
    const fila = await filaPropia(c, p.params.id);
    await tabla(c).remove(fila.id);
    return volver(BASE, "ok", "Flujo borrado.");
  });
}
